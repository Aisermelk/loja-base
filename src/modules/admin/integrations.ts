import { Buffer } from 'node:buffer';
import { CatalogError, priceInCents } from '../catalog/input.ts';
import { states } from '../customer/fields.ts';
import type { InfinitePayConfig } from '../checkout/infinitepay.ts';
import { shippingSettingsUpdate } from '../checkout/shipping-settings.ts';
import { value } from './settings.ts';

export type IntegrationEnv = {
  INTEGRATION_ENCRYPTION_KEY?: string;
  SHIPPING_TOKEN?: string;
  SHIPPING_CONTACT?: string;
} & InfinitePayConfig;
type Setting = { name: string; value: string };
export const carrierServices = ['PAC', 'SEDEX'] as const;

export async function integrationSettings(db: D1Database, names: string[]) {
  const rows = await db.prepare('SELECT name,value FROM integration_settings WHERE name IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(names)).all<Setting>();
  return new Map(rows.results.map(row => [row.name, row.value]));
}

function save(db: D1Database, name: string, setting: string) {
  return db.prepare(`INSERT INTO integration_settings(name,value) VALUES(?,?)
    ON CONFLICT(name) DO UPDATE SET value=excluded.value`).bind(name, setting);
}

async function encryptionKey(config: IntegrationEnv) {
  const hex = config.INTEGRATION_ENCRYPTION_KEY ?? '';
  if (!/^[a-f0-9]{64}$/i.test(hex)) throw new CatalogError('Configure o segredo de criptografia do Worker antes de salvar uma chave.');
  return crypto.subtle.importKey('raw', Buffer.from(hex, 'hex'), 'AES-GCM', false, ['encrypt','decrypt']);
}

export async function encryptSetting(config: IntegrationEnv, name: string, plain: string) {
  const key = await encryptionKey(config);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoder = new TextEncoder();
  const data = await crypto.subtle.encrypt({ name:'AES-GCM', iv, additionalData:encoder.encode(name) }, key, encoder.encode(plain));
  return Buffer.from(iv).toString('hex') + '.' + Buffer.from(data).toString('hex');
}

export async function decryptSetting(config: IntegrationEnv, name: string, stored?: string) {
  if (!stored) return undefined;
  try {
    const key = await encryptionKey(config);
    const [iv, data] = stored.split('.');
    if (!iv || !data) return undefined;
    const value = await crypto.subtle.decrypt({
      name:'AES-GCM', iv:Buffer.from(iv, 'hex'), additionalData:new TextEncoder().encode(name),
    }, key, Buffer.from(data, 'hex'));
    return new TextDecoder().decode(value);
  } catch {
    console.error('Falha ao carregar uma credencial de integração.');
    return undefined;
  }
}

export async function checkoutConfiguration(db: D1Database, config: IntegrationEnv, origin: string) {
  const fields = await integrationSettings(db, ['infinitepay_key','infinitepay_handle','infinitepay_callback','store_origin']);
  return {
    ...config,
    INFINITEPAY_HANDLE: fields.get('infinitepay_handle') ?? config.INFINITEPAY_HANDLE,
    INFINITEPAY_API_KEY: fields.has('infinitepay_key')
      ? await decryptSetting(config, 'infinitepay_key', fields.get('infinitepay_key')) : config.INFINITEPAY_API_KEY,
    INFINITEPAY_WEBHOOK_SECRET: config.INFINITEPAY_WEBHOOK_SECRET ??
      await decryptSetting(config, 'infinitepay_callback', fields.get('infinitepay_callback')),
    STORE_ORIGIN: config.STORE_ORIGIN ?? fields.get('store_origin') ?? origin,
  };
}

export async function saveCheckout(env: Env & IntegrationEnv, form: FormData, origin: string) {
  const handle = value(form, 'handle').replace(/^\$/, '');
  const apiKey = value(form, 'api_key');
  if (!/^[\w-]{1,128}$/.test(handle)) throw new CatalogError('Informe a InfiniteTag da loja.');
  if (apiKey && (apiKey.length < 8 || apiKey.length > 512 || /\s/.test(apiKey)))
    throw new CatalogError('Confira a chave da API da InfinitePay.');
  const changes = [
    save(env.DB, 'infinitepay_handle', handle),
    save(env.DB, 'store_origin', origin),
  ];
  if (apiKey) changes.push(save(env.DB, 'infinitepay_key', await encryptSetting(env, 'infinitepay_key', apiKey)));
  if ((apiKey || env.INFINITEPAY_API_KEY) && !env.INFINITEPAY_WEBHOOK_SECRET) {
    const callback = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex');
    changes.push(env.DB.prepare(`INSERT INTO integration_settings(name,value)
      VALUES('infinitepay_callback',?) ON CONFLICT(name) DO NOTHING`)
      .bind(await encryptSetting(env, 'infinitepay_callback', callback)));
  }
  await env.DB.batch(changes);
}

export async function saveDelivery(env: Env & IntegrationEnv, form: FormData) {
  const { DB: db } = env;
  const action = value(form, 'action');
  if (action === 'mode') {
    const mode = value(form, 'mode');
    if (mode !== 'carrier' && mode !== 'fixed') throw new CatalogError('Escolha uma modalidade de entrega.');
    if (mode === 'fixed' && !await db.prepare('SELECT 1 FROM state_freight LIMIT 1').first())
      throw new CatalogError('Cadastre o valor e o prazo para pelo menos um estado antes de ativar o frete manual.');
    await save(db, 'shipping_mode', mode).run();
    return;
  }
  if (action === 'carrier') {
    // The Melhor Envio account (token and contact) lives in Configurações › Integrações.
    const services = carrierServices.filter(service => form.getAll('service').includes(service));
    if (!services.length) throw new CatalogError('Selecione as modalidades dos Correios.');
    await db.batch([save(db, 'shipping_services', services.join(',')), shippingSettingsUpdate(db, form)]);
    return;
  }
  if (action !== 'fixed') throw new CatalogError('Escolha a configuração de entrega que deseja salvar.');
  const rates = states.flatMap(state => {
    const fee = value(form, 'price_' + state);
    const days = Number(value(form, 'days_' + state));
    if (!fee) return [];
    if (!Number.isInteger(days) || days < 1 || days > 90) throw new CatalogError('Informe o prazo de 1 a 90 dias úteis para ' + state + '.');
    return [[state, /^0([.,]00?)?$/.test(fee) ? 0 : priceInCents(fee), days]];
  });
  if (!rates.length) throw new CatalogError('Cadastre o valor para pelo menos um estado.');
  await db.batch([
    db.prepare('DELETE FROM state_freight'),
    db.prepare(`INSERT INTO state_freight(state,cents,days)
      SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]') FROM json_each(?)`).bind(JSON.stringify(rates)),
  ]);
}

/** Melhor Envio account: the token (encrypted) and the contact e-mail the API requires. */
export async function saveCarrierAccount(env: Env & IntegrationEnv, form: FormData) {
  const token = value(form, 'shipping_token');
  const contact = value(form, 'contact');
  if (!contact || contact.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact))
    throw new CatalogError('Informe um e-mail de contato válido para o Melhor Envio.');
  if (token && (token.length > 4096 || /\s/.test(token))) throw new CatalogError('Confira o token do Melhor Envio.');
  const changes = [save(env.DB, 'shipping_contact', contact)];
  if (token) changes.push(save(env.DB, 'shipping_token', await encryptSetting(env, 'shipping_token', token)));
  await env.DB.batch(changes);
}

/** Disconnects an account: removes only the stored key; rules and history stay. */
export async function removeIntegrationKey(db: D1Database, name: 'infinitepay' | 'carrier') {
  const keys = name === 'infinitepay' ? ['infinitepay_key'] : ['shipping_token'];
  await db.prepare('DELETE FROM integration_settings WHERE name IN (SELECT value FROM json_each(?))').bind(JSON.stringify(keys)).run();
}
