import { CatalogError, priceInCents } from '../catalog/input.ts';
import { states } from '../customer/fields.ts';
import { value } from '../admin/settings.ts';
import { integrationSettings, saveCarrierServices, type IntegrationEnv } from '../admin/integrations.ts';
import { quoteShipping, type ShippingConfig, type ShippingOption } from './shipping.ts';

// Entregas: a retirada no local e a entrega local (bairros) ligam e desligam sozinhas e combinam com tudo.
// A forma nacional é uma só: Melhor Envio, tabela por estado, ou nenhuma.
export const nationalModes = {
  carrier: 'Melhor Envio',
  fixed: 'Tabela por estado',
  none: 'Nenhuma',
} as const;
export type NationalMode = keyof typeof nationalModes;
export type Pickup = { enabled: boolean; address: string; hours: string; notes: string };
export type LocalArea = { enabled: boolean; city: string; state: string; notes: string };
export type District = { id: string; name: string; cents: number; eta: string };
export type DeliverySettings = { national: NationalMode; pickup: Pickup; area: LocalArea };
type DeliveryAddress = { postal_code: string; state: string; district: string };
type Item = { id: string; quantity: number; price_cents: number };

/** Frete grátis a partir de um valor (Entregas › Frete grátis). cents 0 = desligado. */
export const freeScopes = { all: 'Todas as entregas', local: 'Só entrega local', national: 'Só outras cidades' } as const;
export type FreeShipping = { cents: number; scope: keyof typeof freeScopes };
const noFree: FreeShipping = { cents: 0, scope: 'all' };

const emptyPickup: Pickup = { enabled: false, address: '', hours: '', notes: '' };
const emptyArea: LocalArea = { enabled: false, city: '', state: '', notes: '' };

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

export async function deliverySettings(db: D1Database): Promise<DeliverySettings> {
  const fields = await integrationSettings(db, ['shipping_mode', 'pickup', 'local_area']);
  const saved = fields.get('shipping_mode');
  const area = parseJson(fields.get('local_area'), emptyArea);
  // Lojas antigas guardavam 'local' como forma única: vira entrega local ligada, sem nacional.
  if (saved === 'local') return { national: 'none', pickup: parseJson(fields.get('pickup'), emptyPickup), area: { ...area, enabled: true } };
  const national: NationalMode = saved && Object.hasOwn(nationalModes, saved) ? saved as NationalMode : 'carrier';
  return { national, pickup: parseJson(fields.get('pickup'), emptyPickup), area };
}

/** Pelo menos uma forma precisa continuar ligada, senão ninguém consegue comprar. */
function keepsOne(next: DeliverySettings) {
  if (next.national === 'none' && !next.pickup.enabled && !next.area.enabled)
    throw new CatalogError('Deixe pelo menos uma forma de entrega ligada.');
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

export async function saveNational(db: D1Database, form: FormData) {
  const national = value(form, 'mode');
  if (!Object.hasOwn(nationalModes, national)) throw new CatalogError('Escolha a entrega nacional.');
  const current = await deliverySettings(db);
  if (national === 'fixed' && !await db.prepare('SELECT 1 FROM state_freight LIMIT 1').first())
    throw new CatalogError('Marque pelo menos um estado na tabela antes de ativá-la.');
  keepsOne({ ...current, national: national as NationalMode });
  const writes = [save(db, 'shipping_mode', national)];
  // Converte o formato antigo de uma vez: a entrega local continua ligada como estava.
  if (current.area.enabled) writes.push(save(db, 'local_area', JSON.stringify(current.area)));
  await db.batch(writes);
}

export async function savePickup(db: D1Database, form: FormData) {
  const pickup: Pickup = {
    enabled: form.get('enabled') === '1',
    address: text(form, 'address', 200, 'endereço'),
    hours: text(form, 'hours', 120, 'horário'),
    notes: text(form, 'notes', 200, 'instruções'),
  };
  if (pickup.enabled && !pickup.address) throw new CatalogError('Informe o endereço de retirada.');
  keepsOne({ ...await deliverySettings(db), pickup });
  await save(db, 'pickup', JSON.stringify(pickup)).run();
}

/** Cidade e observação da entrega local; ligar ou desligar fica em saveLocalEnabled. */
export async function saveLocalArea(db: D1Database, form: FormData) {
  const state = value(form, 'state').toUpperCase();
  const current = await deliverySettings(db);
  const area: LocalArea = {
    enabled: current.area.enabled,
    city: text(form, 'city', 80, 'cidade'),
    state: states.includes(state) ? state : '',
    notes: text(form, 'notes', 200, 'observação'),
  };
  if (!area.city || !area.state) throw new CatalogError('Informe a cidade e o estado atendidos.');
  await save(db, 'local_area', JSON.stringify(area)).run();
}

export async function saveLocalEnabled(db: D1Database, form: FormData) {
  const current = await deliverySettings(db);
  const enabled = form.get('enabled') === '1';
  if (enabled && (!current.area.city || !current.area.state))
    throw new CatalogError('Informe a cidade atendida antes de ligar a entrega local.');
  if (enabled && !await db.prepare('SELECT 1 FROM delivery_districts LIMIT 1').first())
    throw new CatalogError('Cadastre pelo menos um bairro antes de ligar a entrega local.');
  const next = { ...current, area: { ...current.area, enabled } };
  keepsOne(next);
  const writes = [save(db, 'local_area', JSON.stringify(next.area))];
  if (current.national === 'none') writes.push(save(db, 'shipping_mode', 'none'));
  await db.batch(writes);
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
  const { area } = await deliverySettings(db);
  const count = await db.prepare('SELECT COUNT(*) AS n FROM delivery_districts').first<{ n: number }>();
  if (area.enabled && (count?.n ?? 0) <= 1)
    throw new CatalogError('A entrega local precisa de pelo menos um bairro. Desligue a entrega local antes de remover o último.');
  await db.prepare('DELETE FROM delivery_districts WHERE id=?').bind(value(form, 'district_id')).run();
}

export async function freeShipping(db: D1Database): Promise<FreeShipping> {
  const saved = parseJson((await integrationSettings(db, ['free_shipping'])).get('free_shipping'), noFree);
  const cents = Number.isInteger(saved.cents) && saved.cents > 0 ? saved.cents : 0;
  return { cents, scope: Object.hasOwn(freeScopes, saved.scope) ? saved.scope : 'all' };
}

export async function saveFreeShipping(db: D1Database, form: FormData) {
  if (form.get('enabled') !== '1') return void await save(db, 'free_shipping', JSON.stringify(noFree)).run();
  const raw = value(form, 'min');
  const cents = raw ? priceInCents(raw) : 0;
  if (!cents) throw new CatalogError('Informe a partir de qual valor o frete é grátis.');
  const scope = value(form, 'scope');
  await save(db, 'free_shipping', JSON.stringify({ cents, scope: Object.hasOwn(freeScopes, scope) ? scope : 'all' })).run();
}

/** Zera o frete das opções que entram no frete grátis quando os produtos (já com cupom) chegam ao valor. */
export function applyFreeShipping(options: ShippingOption[], free: FreeShipping, subtotal: number) {
  if (!free.cents || subtotal < free.cents) return options;
  return options.map(option => option.kind !== 'pickup' && (free.scope === 'all' || free.scope === option.kind) && option.cents
    ? { ...option, cents: 0 } : option);
}

/** Liga ou desliga a retirada sem mexer no endereço salvo. */
export async function savePickupEnabled(db: D1Database, form: FormData) {
  const current = await deliverySettings(db);
  const pickup = { ...current.pickup, enabled: form.get('enabled') === '1' };
  if (pickup.enabled && !pickup.address) throw new CatalogError('Configure o endereço de retirada antes de ligar.');
  keepsOne({ ...current, pickup });
  await save(db, 'pickup', JSON.stringify(pickup)).run();
}

/**
 * Entrega local num envio só: cidade, observação e a lista inteira de bairros.
 * Bairros que saíram da lista são apagados; os que ficaram mantêm o id.
 */
export async function saveLocal(db: D1Database, form: FormData) {
  const current = await deliverySettings(db);
  const state = value(form, 'state').toUpperCase();
  const area: LocalArea = {
    enabled: current.area.enabled,
    city: text(form, 'city', 80, 'cidade'),
    state: states.includes(state) ? state : '',
    notes: text(form, 'notes', 200, 'observação'),
  };
  if (!area.city || !area.state) throw new CatalogError('Informe a cidade e o estado atendidos.');
  const ids = form.getAll('district_id').map(String);
  const names = form.getAll('name').map(String);
  const prices = form.getAll('price').map(String);
  const etas = form.getAll('eta').map(String);
  const seen = new Set<string>();
  const rows: [string, string, string, number, string][] = [];
  names.forEach((raw, i) => {
    const name = raw.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
    const fee = (prices[i] ?? '').trim();
    const eta = (etas[i] ?? '').replace(/[\u0000-\u001f]/g, ' ').trim();
    if (!name && !fee) return;
    if (!name) throw new CatalogError('Informe o nome do bairro de valor ' + fee + '.');
    if (name.length > 80 || eta.length > 40) throw new CatalogError('Use até 80 caracteres no bairro e 40 no prazo (' + name + ').');
    if (!fee) throw new CatalogError('Informe o valor da entrega em ' + name + ' (use 0 para grátis).');
    const key = districtKey(name);
    if (seen.has(key)) throw new CatalogError('O bairro ' + name + ' aparece duas vezes na lista.');
    seen.add(key);
    const id = /^[0-9a-f-]{36}$/.test(ids[i] ?? '') ? ids[i]! : crypto.randomUUID();
    rows.push([id, name, key, feeInCents(fee), eta]);
  });
  if (area.enabled && !rows.length)
    throw new CatalogError('A entrega local está ligada: deixe pelo menos um bairro ou desligue a entrega local.');
  await db.batch([
    save(db, 'local_area', JSON.stringify(area)),
    db.prepare('DELETE FROM delivery_districts'),
    db.prepare(`INSERT INTO delivery_districts(id,name,name_key,cents,eta)
      SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]'),json_extract(value,'$[4]')
      FROM json_each(?)`).bind(JSON.stringify(rows)),
  ]);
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

/** Entregas para outras cidades: salva a configuração da opção escolhida e depois a escolha. */
export async function saveNationalSettings(env: Env & IntegrationEnv, form: FormData) {
  const mode = value(form, 'mode');
  if (mode === 'carrier') await saveCarrierServices(env, form);
  if (mode === 'fixed') await saveStateTable(env.DB, form);
  await saveNational(env.DB, form);
}

export const pickupOption = (pickup: Pickup): ShippingOption =>
  ({ id: 'retirada', kind: 'pickup', label: 'Retirada no local', cents: 0, days: null, eta: pickup.address });

/** Endereço sem CEP só serve quando não há entrega nacional (ela cota pelo CEP). */
export const postalOptional = (settings: DeliverySettings) => settings.national === 'none';
export const shipsToAddress = (settings: DeliverySettings) => settings.national !== 'none' || settings.area.enabled;

/**
 * Opções de entrega para um endereço. Sem endereço (retirada), só a retirada.
 * Entrega local: o valor vem do bairro escolhido na lista. A nacional cota pelo CEP e combina com a local.
 */
export async function quoteDelivery(db: D1Database, config: ShippingConfig, address: DeliveryAddress | null, items: Item[], subtotal?: number) {
  const [{ national, pickup, area }, free] = await Promise.all([deliverySettings(db), subtotal === undefined ? noFree : freeShipping(db)]);
  const options: ShippingOption[] = [];
  if (address && area.enabled) {
    const key = districtKey(address.district);
    const match = key && await db.prepare('SELECT id,name,cents,eta FROM delivery_districts WHERE name_key=?').bind(key).first<District>();
    if (match) options.push({ id: 'local-' + match.id, kind: 'local', label: 'Entrega local · ' + match.name, cents: match.cents, days: null, eta: match.eta });
  }
  if (address && national !== 'none' && (national === 'fixed' || address.postal_code))
    options.push(...await quoteShipping(db, config, address.postal_code, items, address.state));
  if (pickup.enabled) options.push(pickupOption(pickup));
  return applyFreeShipping(options, free, subtotal ?? 0);
}
