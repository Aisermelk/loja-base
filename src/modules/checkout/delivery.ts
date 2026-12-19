import { CatalogError, priceInCents } from '../catalog/input.ts';
import { states } from '../customer/fields.ts';
import { value } from '../admin/settings.ts';
import { integrationSettings } from '../admin/integrations.ts';
import { quoteShipping, type ShippingConfig, type ShippingOption } from './shipping.ts';

// Entregas: a retirada no local combina com qualquer forma; a forma principal é uma só:
// entrega local (bairros), nacional pelo Melhor Envio, nacional por tabela de estados, ou nenhuma (só retirada).
export const deliveryModes = {
  local: 'Entrega local',
  carrier: 'Nacional · Melhor Envio',
  fixed: 'Nacional · Tabela por estado',
  none: 'Somente retirada no local',
} as const;
export type DeliveryMode = keyof typeof deliveryModes;
export type Pickup = { enabled: boolean; address: string; hours: string; notes: string };
export type LocalArea = { city: string; state: string; notes: string };
export type District = { id: string; name: string; cents: number; eta: string };
type DeliveryAddress = { postal_code: string; state: string; district: string };
type Item = { id: string; quantity: number; price_cents: number };

const emptyPickup: Pickup = { enabled: false, address: '', hours: '', notes: '' };
const emptyArea: LocalArea = { city: '', state: '', notes: '' };

/** Bairros são comparados sem acento, sem diferença de maiúsculas e com espaços normalizados. */
export function districtKey(name: string) {
  return name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function parseJson<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return { ...fallback, ...JSON.parse(raw) as T };
  } catch {
    return fallback;
  }
}

export async function deliverySettings(db: D1Database) {
  const fields = await integrationSettings(db, ['shipping_mode', 'pickup', 'local_area']);
  const saved = fields.get('shipping_mode');
  const mode: DeliveryMode = saved && Object.hasOwn(deliveryModes, saved) ? saved as DeliveryMode : 'carrier';
  return { mode, pickup: parseJson(fields.get('pickup'), emptyPickup), area: parseJson(fields.get('local_area'), emptyArea) };
}

export async function districts(db: D1Database) {
  return (await db.prepare('SELECT id,name,cents,eta FROM delivery_districts ORDER BY name_key').all<District>()).results;
}

function save(db: D1Database, name: string, setting: string) {
  return db.prepare(`INSERT INTO integration_settings(name,value) VALUES(?,?)
    ON CONFLICT(name) DO UPDATE SET value=excluded.value`).bind(name, setting);
}

/** Valor em reais que aceita zero (frete grátis). */
export function feeInCents(raw: string) {
  if (/^0+([.,]0{1,2})?$/.test(raw)) return 0;
  return priceInCents(raw);
}

function text(form: FormData, key: string, limit: number, label: string) {
  const v = value(form, key).replace(/[\u0000-\u001f]/g, ' ');
  if (v.length > limit) throw new CatalogError('Use até ' + limit + ' caracteres em ' + label + '.');
  return v;
}

export async function saveDeliveryMode(db: D1Database, form: FormData) {
  const mode = value(form, 'mode');
  if (!Object.hasOwn(deliveryModes, mode)) throw new CatalogError('Escolha a forma de entrega.');
  const current = await deliverySettings(db);
  if (mode === 'fixed' && !await db.prepare('SELECT 1 FROM state_freight LIMIT 1').first())
    throw new CatalogError('Marque pelo menos um estado na tabela antes de ativá-la.');
  if (mode === 'local' && !await db.prepare('SELECT 1 FROM delivery_districts LIMIT 1').first())
    throw new CatalogError('Cadastre pelo menos um bairro antes de ativar a entrega local.');
  if (mode === 'none' && !current.pickup.enabled)
    throw new CatalogError('Ligue a retirada no local antes de deixar a loja só com retirada.');
  await save(db, 'shipping_mode', mode).run();
}

export async function savePickup(db: D1Database, form: FormData) {
  const pickup: Pickup = {
    enabled: form.get('enabled') === '1',
    address: text(form, 'address', 200, 'endereço'),
    hours: text(form, 'hours', 120, 'horário'),
    notes: text(form, 'notes', 200, 'instruções'),
  };
  if (pickup.enabled && !pickup.address) throw new CatalogError('Informe o endereço de retirada.');
  if (!pickup.enabled && (await deliverySettings(db)).mode === 'none')
    throw new CatalogError('A loja está só com retirada. Escolha outra forma de entrega antes de desligar a retirada.');
  await save(db, 'pickup', JSON.stringify(pickup)).run();
}

export async function saveLocalArea(db: D1Database, form: FormData) {
  const state = value(form, 'state').toUpperCase();
  const area: LocalArea = {
    city: text(form, 'city', 80, 'cidade'),
    state: states.includes(state) ? state : '',
    notes: text(form, 'notes', 200, 'observação'),
  };
  if (!area.city || !area.state) throw new CatalogError('Informe a cidade e o estado atendidos.');
  await save(db, 'local_area', JSON.stringify(area)).run();
}

export async function saveDistrict(db: D1Database, form: FormData) {
  const id = value(form, 'district_id');
  const name = text(form, 'name', 80, 'bairro').replace(/\s+/g, ' ');
  const key = districtKey(name);
  const fee = value(form, 'price');
  const eta = text(form, 'eta', 40, 'prazo');
  if (!key) throw new CatalogError('Informe o nome do bairro.');
  if (!fee) throw new CatalogError('Informe o valor da entrega (use 0 para grátis).');
  const cents = feeInCents(fee);
  try {
    const result = id
      ? await db.prepare('UPDATE delivery_districts SET name=?,name_key=?,cents=?,eta=? WHERE id=?').bind(name, key, cents, eta, id).run()
      : await db.prepare('INSERT INTO delivery_districts(id,name,name_key,cents,eta) VALUES(?,?,?,?,?)')
        .bind(crypto.randomUUID(), name, key, cents, eta).run();
    if (!result.meta.changes) throw new CatalogError('Bairro indisponível. Atualize a página.');
  } catch (error) {
    if (error instanceof Error && /UNIQUE/.test(error.message)) throw new CatalogError('O bairro ' + name + ' já está na lista.');
    throw error;
  }
}

export async function removeDistrict(db: D1Database, form: FormData) {
  const mode = (await deliverySettings(db)).mode;
  const count = await db.prepare('SELECT COUNT(*) AS n FROM delivery_districts').first<{ n: number }>();
  if (mode === 'local' && (count?.n ?? 0) <= 1)
    throw new CatalogError('A entrega local precisa de pelo menos um bairro. Troque a forma de entrega antes de remover o último.');
  await db.prepare('DELETE FROM delivery_districts WHERE id=?').bind(value(form, 'district_id')).run();
}

/** Tabela por estado: só os estados marcados ficam na tabela; o prazo é opcional. */
export async function saveStateTable(db: D1Database, form: FormData) {
  const chosen = new Set(form.getAll('state').map(String));
  const rates = states.filter(state => chosen.has(state)).map(state => {
    const fee = value(form, 'price_' + state);
    const rawDays = value(form, 'days_' + state);
    const days = rawDays ? Number(rawDays) : null;
    if (!fee) throw new CatalogError('Informe o valor para ' + state + ' (use 0 para grátis) ou desmarque o estado.');
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 90))
      throw new CatalogError('Use um prazo de 1 a 90 dias úteis para ' + state + ', ou deixe vazio.');
    return [state, feeInCents(fee), days];
  });
  if (!rates.length) throw new CatalogError('Marque pelo menos um estado.');
  await db.batch([
    db.prepare('DELETE FROM state_freight'),
    db.prepare(`INSERT INTO state_freight(state,cents,days)
      SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]') FROM json_each(?)`).bind(JSON.stringify(rates)),
  ]);
}

export const pickupOption = (pickup: Pickup): ShippingOption =>
  ({ id: 'retirada', kind: 'pickup', label: 'Retirada no local', cents: 0, days: null, eta: pickup.address });

/**
 * Opções de entrega para um endereço. Sem endereço (retirada), só a retirada.
 * Entrega local: o valor vem do bairro escolhido na lista; um bairro fora da lista não tem entrega.
 */
export async function quoteDelivery(db: D1Database, config: ShippingConfig, address: DeliveryAddress | null, items: Item[]) {
  const { mode, pickup } = await deliverySettings(db);
  const options: ShippingOption[] = [];
  if (address && mode === 'local') {
    const key = districtKey(address.district);
    const match = key && await db.prepare('SELECT id,name,cents,eta FROM delivery_districts WHERE name_key=?').bind(key).first<District>();
    if (match) options.push({ id: 'local-' + match.id, kind: 'local', label: 'Entrega local · ' + match.name, cents: match.cents, days: null, eta: match.eta });
  } else if (address && (mode === 'carrier' || mode === 'fixed') && (mode === 'fixed' || address.postal_code)) {
    options.push(...await quoteShipping(db, config, address.postal_code, items, address.state));
  }
  if (pickup.enabled) options.push(pickupOption(pickup));
  return options;
}
