import { Buffer } from 'node:buffer';
import { CatalogError } from '../catalog/input.ts';
import { asaasEvents, asaasRequest, type AsaasConfig } from '../checkout/asaas.ts';
import { isProvider, providerNames, providerReady, type CheckoutConfig } from '../checkout/providers.ts';
import { shippingSettingsUpdate } from '../checkout/shipping-settings.ts';
import { value } from './settings.ts';

export type IntegrationEnv = {
  INTEGRATION_ENCRYPTION_KEY?: string;
  SHIPPING_TOKEN?: string;
  SHIPPING_CONTACT?: string;
} & CheckoutConfig;
type Setting = { name: string; value: string };
/** Serviços do Melhor Envio no checkout: PAC e SEDEX dos Correios e, juntas, as transportadoras (Jadlog, Loggi, Azul Cargo…). */
export const carrierServices = ['PAC', 'SEDEX', 'TRANSPORTADORAS'] as const;
export const carrierServiceNames: Record<(typeof carrierServices)[number], string> = { PAC: 'PAC', SEDEX: 'SEDEX', TRANSPORTADORAS: 'Transportadoras' };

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
  const fields = await integrationSettings(db, ['infinitepay_key','infinitepay_handle','infinitepay_callback','store_origin',
    'asaas_key','asaas_callback','asaas_sandbox','mercado_pago_token','mercado_pago_secret','checkout_provider']);
  const secret = (name: string) => decryptSetting(config, name, fields.get(name));
  return {
    ...config,
    INFINITEPAY_HANDLE: fields.get('infinitepay_handle') ?? config.INFINITEPAY_HANDLE,
    INFINITEPAY_API_KEY: fields.has('infinitepay_key') ? await secret('infinitepay_key') : config.INFINITEPAY_API_KEY,
    INFINITEPAY_WEBHOOK_SECRET: config.INFINITEPAY_WEBHOOK_SECRET ?? await secret('infinitepay_callback'),
    ASAAS_API_KEY: fields.has('asaas_key') ? await secret('asaas_key') : undefined,
    ASAAS_CALLBACK: fields.has('asaas_key') ? await secret('asaas_callback') : undefined,
    ASAAS_SANDBOX: fields.get('asaas_sandbox') === '1' ? '1' : undefined,
    // Mercado Pago: chaves do painel; lojas antigas seguem com os segredos do Worker.
    PAYMENT_TOKEN: fields.has('mercado_pago_token') ? await secret('mercado_pago_token') : config.PAYMENT_TOKEN,
    PAYMENT_WEBHOOK_SECRET: fields.has('mercado_pago_token') ? await secret('mercado_pago_secret') : config.PAYMENT_WEBHOOK_SECRET,
    CHECKOUT_PROVIDER: fields.get('checkout_provider'),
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

/** Entregas › Melhor Envio: serviços (PAC, SEDEX, transportadoras), origem e embalagem (a conta fica em Integrações). */
export async function saveCarrierServices(env: Env & IntegrationEnv, form: FormData) {
  const services = carrierServices.filter(service => form.getAll('service').includes(service));
  if (!services.length) throw new CatalogError('Selecione ao menos um serviço de entrega.');
  await env.DB.batch([save(env.DB, 'shipping_services', services.join(',')), shippingSettingsUpdate(env.DB, form)]);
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
export async function removeIntegrationKey(db: D1Database, name: 'infinitepay' | 'carrier' | 'asaas' | 'mercado_pago') {
  const keys = { infinitepay: ['infinitepay_key'], carrier: ['shipping_token'], asaas: ['asaas_key', 'asaas_callback', 'asaas_email'],
    mercado_pago: ['mercado_pago_token', 'mercado_pago_secret'] }[name];
  await db.prepare('DELETE FROM integration_settings WHERE name IN (SELECT value FROM json_each(?))').bind(JSON.stringify(keys)).run();
}

const secretText = (text: string, min: number, max: number) => text.length >= min && text.length <= max && !/\s/.test(text);

/**
 * Asaas: guarda a chave e registra na conta do Asaas o aviso de pagamento desta loja, com um token
 * gerado aqui. Avisos antigos para o mesmo endereço são trocados, para não acumular (o Asaas permite 10).
 */
export async function saveAsaas(env: Env & IntegrationEnv, form: FormData, origin: string, storeEmail: string) {
  const apiKey = value(form, 'api_key');
  const sandbox = form.get('sandbox') === '1';
  // E-mail dos avisos do Asaas (opcional): sem ele, vale o e-mail de atendimento de Configurações › Dados.
  const notify = value(form, 'notify_email').toLowerCase();
  if (notify && (notify.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(notify))) throw new CatalogError('Confira o e-mail para os avisos do Asaas.');
  const current = await integrationSettings(env.DB, ['asaas_key', 'asaas_sandbox', 'asaas_email']);
  const email = notify || current.get('asaas_email') || storeEmail;
  if (!apiKey && current.has('asaas_key') && notify && notify !== current.get('asaas_email'))
    throw new CatalogError('Para trocar o e-mail dos avisos, cole a chave da API de novo.');
  if (!apiKey && (!current.has('asaas_key') || (current.get('asaas_sandbox') === '1') !== sandbox))
    throw new CatalogError(current.has('asaas_key') ? 'Cole a chave do ambiente escolhido (teste ou produção).' : 'Cole a chave da API do Asaas.');
  if (!apiKey) return;
  if (!secretText(apiKey, 20, 512)) throw new CatalogError('Confira a chave da API do Asaas.');
  if (!origin.startsWith('https://')) throw new CatalogError('Informe o endereço oficial HTTPS da loja em Configurações › Dados antes de conectar o Asaas.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new CatalogError('Informe o e-mail para os avisos do Asaas (ou o e-mail de atendimento em Configurações › Dados).');
  const callback = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex');
  const account: AsaasConfig = { ASAAS_API_KEY: apiKey, ASAAS_SANDBOX: sandbox ? '1' : undefined };
  const url = origin + '/api/webhooks/asaas';
  try {
    const existing = await asaasRequest<{ data?: { id: string; url: string }[] }>(account, 'GET', '/webhooks?limit=100');
    for (const hook of existing.data ?? []) {
      if (hook.url === url) await asaasRequest(account, 'DELETE', '/webhooks/' + encodeURIComponent(hook.id));
    }
    await asaasRequest(account, 'POST', '/webhooks', {
      name: 'Loja · pagamentos', url, email, enabled: true, interrupted: false, apiVersion: 3,
      authToken: callback, sendType: 'SEQUENTIALLY', events: asaasEvents,
    });
  } catch {
    throw new CatalogError('O Asaas recusou a conexão. Confira a chave e se ela é do ambiente escolhido (teste ou produção).');
  }
  await env.DB.batch([
    save(env.DB, 'asaas_key', await encryptSetting(env, 'asaas_key', apiKey)),
    save(env.DB, 'asaas_callback', await encryptSetting(env, 'asaas_callback', callback)),
    save(env.DB, 'asaas_sandbox', sandbox ? '1' : '0'),
    save(env.DB, 'asaas_email', email),
    save(env.DB, 'store_origin', origin),
  ]);
}

/** Mercado Pago: Access Token e a assinatura secreta dos avisos (Suas integrações › Webhooks). */
export async function saveMercadoPago(env: Env & IntegrationEnv, form: FormData, origin: string) {
  const token = value(form, 'token');
  const secret = value(form, 'secret');
  const current = await integrationSettings(env.DB, ['mercado_pago_token']);
  if (!current.has('mercado_pago_token') && (!token || !secret))
    throw new CatalogError('Cole o Access Token e a assinatura secreta do Mercado Pago.');
  if (token && !secretText(token, 20, 512)) throw new CatalogError('Confira o Access Token do Mercado Pago.');
  if (secret && !secretText(secret, 16, 256)) throw new CatalogError('Confira a assinatura secreta do Mercado Pago.');
  const changes = [save(env.DB, 'store_origin', origin)];
  if (token) changes.push(save(env.DB, 'mercado_pago_token', await encryptSetting(env, 'mercado_pago_token', token)));
  if (secret) changes.push(save(env.DB, 'mercado_pago_secret', await encryptSetting(env, 'mercado_pago_secret', secret)));
  await env.DB.batch(changes);
}

/** Usar este: o banco precisa estar conectado. Pedidos abertos continuam no banco em que foram criados. */
export async function saveProvider(env: Env & IntegrationEnv, form: FormData, origin: string) {
  const provider = value(form, 'provider');
  if (!isProvider(provider)) throw new CatalogError('Escolha um banco.');
  const config = await checkoutConfiguration(env.DB, env, origin);
  if (!providerReady(config, provider, config.STORE_ORIGIN ?? origin))
    throw new CatalogError(`Conecte o ${providerNames[provider]} antes de usá-lo.`);
  await save(env.DB, 'checkout_provider', provider).run();
  return provider;
}
