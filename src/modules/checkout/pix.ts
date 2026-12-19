import { CatalogError } from '../catalog/input.ts';
import { value } from '../admin/settings.ts';
import { integrationSettings } from '../admin/integrations.ts';

// Pix estático (BR Code do Banco Central), montado na própria loja: sem banco, sem API e sem taxa.
// A loja não fica sabendo do pagamento: a cliente confere no banco e marca o pedido como pago.
// Pix manual e checkout são excludentes: a forma ativa fica em 'payment_method' (Recursos › Integrações).
export type PixSettings = { key: string; name: string; city: string };
const empty: PixSettings = { key: '', name: '', city: '' };
export type PaymentMethod = 'pix' | 'checkout';
export const paymentNames: Record<PaymentMethod, string> = { pix: 'Pix manual', checkout: 'Checkout' };
export const pixNameLimit = 25;
export const pixCityLimit = 15;

const field = (id: string, content: string) => id + String(content.length).padStart(2, '0') + content;

/** Texto sem acentos e só com caracteres aceitos pelos apps dos bancos. */
export function pixText(raw: string, limit: number) {
  return raw.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9 .,-]/g, '').replace(/\s+/g, ' ').trim().slice(0, limit).trim();
}

export function crc16(payload: string) {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Normaliza a chave: CPF/CNPJ só dígitos, telefone com +55, e-mail em minúsculas, aleatória em minúsculas. */
export function pixKey(raw: string) {
  const text = raw.trim();
  const digits = text.replace(/[^\d]/g, '');
  if (/^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(text) && text.length <= 77) return text.toLowerCase();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)) return text.toLowerCase();
  if (/^\+?55\s?\(?\d{2}\)?\s?9?\d{4}-?\d{4}$/.test(text) || (text.startsWith('+') && /^55\d{10,11}$/.test(digits)))
    return '+' + digits;
  if (/^\(?\d{2}\)?\s?9\d{4}-?\d{4}$/.test(text)) return '+55' + digits;
  if (/^\d{3}\.?\d{3}\.?\d{3}-?\d{2}$/.test(text) && digits.length === 11) return digits;
  if (/^\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}$/.test(text) && digits.length === 14) return digits;
  return '';
}

export function pixPayload({ key, name, city, cents, reference }: {
  key: string; name: string; city: string; cents: number; reference: string;
}) {
  const txid = reference.replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
  const body =
    field('00', '01') +
    field('26', field('00', 'br.gov.bcb.pix') + field('01', key)) +
    field('52', '0000') +
    field('53', '986') +
    (cents > 0 ? field('54', (cents / 100).toFixed(2)) : '') +
    field('58', 'BR') +
    field('59', pixText(name, pixNameLimit)) +
    field('60', pixText(city, pixCityLimit)) +
    field('62', field('05', txid)) +
    '6304';
  return body + crc16(body);
}

export async function pixSettings(db: D1Database): Promise<PixSettings> {
  return (await payment(db)).pix;
}

function parsePix(raw?: string): PixSettings {
  if (!raw) return empty;
  try {
    const saved = JSON.parse(raw) as Partial<PixSettings>;
    return { key: saved.key ?? '', name: saved.name ?? '', city: saved.city ?? '' };
  } catch {
    return empty;
  }
}

/** Forma de pagamento ativa e os dados do Pix, numa leitura só. */
export async function payment(db: D1Database) {
  const fields = await integrationSettings(db, ['payment_method', 'pix']);
  const raw = fields.get('pix');
  const method: PaymentMethod = fields.get('payment_method') === 'pix' ? 'pix'
    : fields.get('payment_method') === 'checkout' ? 'checkout'
    // Lojas de antes da escolha: Pix ligado na configuração antiga vale como Pix manual.
    : raw && /"enabled":true/.test(raw) ? 'pix' : 'checkout';
  return { method, pix: parsePix(raw) };
}

export const pixReady = (pix: PixSettings) => !!pix.key && !!pix.name && !!pix.city;

export async function savePaymentMethod(db: D1Database, form: FormData) {
  const method = value(form, 'method');
  if (method !== 'pix' && method !== 'checkout') throw new CatalogError('Escolha Pix manual ou Checkout.');
  if (method === 'pix' && !pixReady(await pixSettings(db)))
    throw new CatalogError('Preencha a chave, o nome do recebedor e a cidade do Pix antes de ativá-lo.');
  await db.prepare(`INSERT INTO integration_settings(name,value) VALUES('payment_method',?)
    ON CONFLICT(name) DO UPDATE SET value=excluded.value`).bind(method).run();
  return method as PaymentMethod;
}

export async function savePix(db: D1Database, form: FormData) {
  const rawKey = value(form, 'key');
  const key = rawKey ? pixKey(rawKey) : '';
  if (rawKey && !key) throw new CatalogError('Confira a chave Pix: CPF, CNPJ, e-mail, celular com DDD ou chave aleatória.');
  const name = pixText(value(form, 'name'), 200);
  const city = pixText(value(form, 'city'), 200);
  if (name.length > pixNameLimit) throw new CatalogError('O nome do recebedor pode ter até ' + pixNameLimit + ' caracteres (regra do Pix).');
  if (city.length > pixCityLimit) throw new CatalogError('A cidade pode ter até ' + pixCityLimit + ' caracteres (regra do Pix).');
  if ((await payment(db)).method === 'pix' && (!key || !name || !city))
    throw new CatalogError('O Pix está ativo: a chave, o nome do recebedor e a cidade são obrigatórios.');
  await db.prepare(`INSERT INTO integration_settings(name,value) VALUES('pix',?)
    ON CONFLICT(name) DO UPDATE SET value=excluded.value`).bind(JSON.stringify({ key, name, city })).run();
}
