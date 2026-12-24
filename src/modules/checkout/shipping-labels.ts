import { store } from '../../config/store.ts';
import { CatalogError } from '../catalog/input.ts';
import { states } from '../customer/fields.ts';
import { carrierConfiguration, type ShippingConfig } from './shipping.ts';
import { shippingSettings } from './shipping-settings.ts';

const services: Record<string, number> = { 'Correios · PAC': 1, 'Correios · SEDEX': 2 };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const trackingCode = /^[a-z0-9 -]{3,80}$/i;
const fulfilled = ['paid', 'released', 'generated', 'posted', 'delivered'];
type Label = { provider_id: string | null; price_cents: number | null; state: string };
type Item = { name: string; quantity: number; price_cents: number };
type Order = { number: string; checkout: string; shipping_label: string; shipping_service: number | null; delivery_address: string; email: string };
/** Agência de postagem de uma transportadora (Jadlog, Azul Cargo…), escolhida na etiqueta. */
export type Agency = { id: number; name: string; address: string };
type RemoteOrder = { id?: string; price?: number | string; status?: string; tracking?: string | null; generated_at?: string };
type Rate = { id: number; error?: string };
type Carrier = Awaited<ReturnType<typeof carrierConfiguration>>;

/** PAC e SEDEX pelo nome; transportadoras pelo serviço guardado no pedido. */
export function canIssueLabel(shippingLabel: string, shippingService?: number | null) {
  return Object.hasOwn(services, shippingLabel) || (Number.isSafeInteger(shippingService) && shippingService! > 0);
}

/** Correios não pedem agência; as transportadoras podem pedir. */
export function isCarrierCompany(shippingLabel: string) {
  return !Object.hasOwn(services, shippingLabel);
}

class ProviderError extends CatalogError {
  readonly status: number;

  constructor(status: number) {
    super(status === 401 || status === 403
      ? 'O Melhor Envio recusou a autorização. Confira as permissões do token para etiquetas.'
      : 'O Melhor Envio não confirmou a operação (HTTP ' + status + '). Confira o envio no portal.');
    this.status = status;
  }
}

async function request<T>(carrier: Carrier, path: string, body?: unknown): Promise<T> {
  if (!carrier.token || !carrier.contact) throw new CatalogError('Conecte o Melhor Envio em Recursos › Integrações.');
  const response = await fetch('https://' + carrier.host + '/api/v2/me/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: 'Bearer ' + carrier.token,
      'User-Agent': store.name + ' (' + carrier.contact + ')',
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new ProviderError(response.status);
  return response.json<T>();
}

function field(form: FormData, name: string, max: number, pattern?: RegExp) {
  const value = String(form.get(name) ?? '').trim();
  if (!value || value.length > max || (pattern && !pattern.test(value)))
    throw new CatalogError('Confira os dados do remetente, destinatário, nota fiscal e pacote.');
  return value;
}

function cents(price?: string | number) {
  if (price === undefined || !/^\d{1,7}(?:\.\d{1,2})?$/.test(String(price)))
    throw new CatalogError('O Melhor Envio não informou um valor válido para a etiqueta.');
  return Math.round(Number(price) * 100);
}

async function eligibleOrder(db: D1Database, id: string) {
  const order = await db.prepare(`SELECT o.number,o.checkout,o.shipping_label,o.shipping_service,o.delivery_address,
    COALESCE(c.guest_email,c.email) email FROM orders o JOIN customers c ON c.id=o.customer_id
    WHERE o.id=? AND o.status IN ('paid','preparing') AND o.needs_review=0 AND o.checkout IS NOT NULL
      AND COALESCE(o.tracking,'')=''`).bind(id).first<Order>();
  if (!order || !canIssueLabel(order.shipping_label, order.shipping_service))
    throw new CatalogError('A etiqueta está disponível para pedidos pagos pelo Melhor Envio, sem rastreio.');
  return order;
}

/** Agências da transportadora na cidade do remetente; [] quando ela não usa agência. */
async function agenciesFor(carrier: Carrier, service: number, state: string, city: string): Promise<Agency[]> {
  const info = await request<{ company?: { id?: number } }>(carrier, 'shipment/services/' + service);
  const company = info.company?.id;
  if (!Number.isSafeInteger(company)) return [];
  const query = new URLSearchParams({ company: String(company), country: 'BR', state, city });
  const list = await request<unknown>(carrier, 'shipment/agencies?' + query);
  if (!Array.isArray(list)) return [];
  const agencies: Agency[] = [];
  for (const item of list.slice(0, 60) as { id?: unknown; name?: unknown; address?: { address?: unknown; number?: unknown; district?: unknown } }[]) {
    if (!Number.isSafeInteger(item.id) || typeof item.name !== 'string') continue;
    const where = [item.address?.address, item.address?.number, item.address?.district].filter(part => typeof part === 'string' && part).join(', ');
    agencies.push({ id: item.id as number, name: item.name.slice(0, 120), address: where.slice(0, 200) });
  }
  return agencies;
}

/** Tela da etiqueta: lista as agências depois que o remetente informa UF e cidade. null = falha ao buscar. */
export async function labelAgencies(db: D1Database, config: ShippingConfig, id: string, state: string, city: string) {
  if (!uuid.test(id) || !states.includes(state) || !city || city.length > 100) return [];
  try {
    const order = await eligibleOrder(db, id);
    if (!isCarrierCompany(order.shipping_label) || !order.shipping_service) return [];
    return await agenciesFor(await carrierConfiguration(db, config), order.shipping_service, state, city);
  } catch {
    return null;
  }
}

async function stageLabel(db: D1Database, config: ShippingConfig, carrier: Carrier, id: string, form: FormData) {
  const order = await eligibleOrder(db, id);
  const shipping = await shippingSettings(db, config);
  const items = JSON.parse(order.checkout) as Item[];
  const [name, postal_code, address, number, complement, district, city, state_abbr] =
    JSON.parse(order.delivery_address) as string[];
  const senderState = field(form, 'sender_state', 2);
  if (!states.includes(senderState)) throw new CatalogError('Informe a UF do remetente.');
  const document = field(form, 'sender_document', 14, /^(?:\d{11}|\d{14})$/);
  const from = {
    name: field(form, 'sender_name', 100), email: carrier.contact,
    phone: field(form, 'sender_phone', 11, /^\d{10,11}$/),
    ...(document.length === 11 ? { document } : { company_document: document }),
    state_register: field(form, 'sender_state_register', 20),
    address: field(form, 'sender_street', 150), number: field(form, 'sender_number', 16),
    district: field(form, 'sender_district', 100), city: field(form, 'sender_city', 100),
    state_abbr: senderState, postal_code: shipping.postal_code,
    complement: String(form.get('sender_extra') ?? '').trim().slice(0, 100),
  };
  const to = {
    name, postal_code, address, number, complement, district, city, state_abbr, email: order.email,
    phone: field(form, 'recipient_phone', 11, /^\d{10,11}$/),
    document: field(form, 'recipient_cpf', 11, /^\d{11}$/),
  };
  const parcelValue = (name: string) => Number(field(form, name, 8, /^\d{1,3}(?:\.\d{1,3})?$/));
  const volume = { width: parcelValue('width'), height: parcelValue('height'), length: parcelValue('length'), weight: parcelValue('weight') };
  if (Object.values(volume).some(measure => measure <= 0)) throw new CatalogError('Confira as dimensões e o peso do pacote.');
  const service = services[order.shipping_label] ?? order.shipping_service!;
  // Transportadora: se ela tiver agências na cidade do remetente, a loja escolhe uma antes de ver o preço.
  let agency: number | undefined;
  if (isCarrierCompany(order.shipping_label)) {
    const chosen = String(form.get('agency') ?? '');
    const agencies = await agenciesFor(carrier, service, senderState, from.city);
    if (agencies.length) {
      agency = agencies.find(item => String(item.id) === chosen)?.id;
      if (!agency) throw new CatalogError('Escolha a agência de postagem da transportadora.');
    }
  }
  const insurance = items.reduce((total, item) => total + item.quantity * item.price_cents, 0) / 100;
  const invoiceKey = field(form, 'invoice_key', 44, /^\d{44}$/);
  const rates = await request<Rate[]>(carrier, 'shipment/calculate', {
    from: { postal_code: from.postal_code }, to: { postal_code }, services: String(service),
    volumes: [{ ...volume, insurance }],
  });
  if (!Array.isArray(rates) || !rates.some(rate => rate.id === service && !rate.error))
    throw new CatalogError('O Melhor Envio não cotou este serviço para o pacote informado.');

  const claim = await db.prepare(`INSERT INTO shipping_labels(order_id,state)
    SELECT id,'adding' FROM orders WHERE id=? AND status IN ('paid','preparing') AND needs_review=0
      AND COALESCE(tracking,'')='' ON CONFLICT(order_id) DO NOTHING`).bind(id).run();
  if (!claim.meta.changes) throw new CatalogError('Este pedido já tem uma solicitação de etiqueta ou mudou de status.');
  try {
    const remote = await request<RemoteOrder>(carrier, 'cart', {
      service, ...(agency ? { agency } : {}), from, to, volumes: [volume],
      products: items.map(item => ({ name: item.name, quantity: item.quantity, unitary_value: item.price_cents / 100 })),
      options: { insurance_value: insurance, invoice: { key: invoiceKey }, tags: [{ tag: order.number, url: null }] },
    });
    if (!remote.id || !uuid.test(remote.id)) throw new CatalogError('Confira o carrinho do Melhor Envio antes de prosseguir.');
    await db.prepare(`UPDATE shipping_labels SET state='staged',provider_id=?,price_cents=? WHERE order_id=?`)
      .bind(remote.id, cents(remote.price), id).run();
  } catch (error) {
    if (error instanceof ProviderError && [400, 401, 403, 422].includes(error.status))
      await db.prepare("DELETE FROM shipping_labels WHERE order_id=? AND state='adding'").bind(id).run();
    throw error;
  }
}

async function buyLabel(db: D1Database, carrier: Carrier, id: string, label: Label, form: FormData) {
  await eligibleOrder(db, id);
  if (label.state !== 'staged' || String(label.price_cents) !== String(form.get('price_cents')))
    throw new CatalogError('Confira o valor atualizado da etiqueta antes de confirmar a compra.');
  const remote = await request<RemoteOrder>(carrier, 'cart/' + label.provider_id);
  const latestPrice = cents(remote.price);
  if (latestPrice !== label.price_cents) {
    await db.prepare("UPDATE shipping_labels SET price_cents=? WHERE order_id=? AND state='staged'").bind(latestPrice, id).run();
    throw new CatalogError('O valor mudou. Confira o preço atualizado antes de comprar.');
  }
  const claimed = await db.prepare(`UPDATE shipping_labels SET state='buying' WHERE order_id=? AND state='staged'
    AND price_cents=? AND EXISTS (SELECT 1 FROM orders WHERE id=? AND status IN ('paid','preparing')
      AND needs_review=0 AND COALESCE(tracking,'')='')`).bind(id, latestPrice, id).run();
  if (!claimed.meta.changes) throw new CatalogError('A compra da etiqueta já foi solicitada ou o pedido mudou.');
  try {
    const result = await request<{ purchase?: { status?: string; orders?: RemoteOrder[] } }>(
      carrier, 'shipment/checkout', { orders: [label.provider_id] },
    );
    if (result.purchase?.status !== 'paid' || !result.purchase.orders?.some(order => order.id === label.provider_id))
      throw new CatalogError('Compra sem confirmação. Consulte a etiqueta antes de tentar novamente.');
    await db.prepare("UPDATE shipping_labels SET state='paid' WHERE order_id=? AND state='buying'").bind(id).run();
  } catch (error) {
    if (error instanceof ProviderError && [400, 401, 403, 422].includes(error.status)) {
      const current = await request<RemoteOrder>(carrier, 'orders/' + label.provider_id).catch(() => null);
      if (current?.status === 'pending')
        await db.prepare("UPDATE shipping_labels SET state='staged' WHERE order_id=? AND state='buying'").bind(id).run();
    }
    throw error;
  }
}

async function syncLabel(db: D1Database, carrier: Carrier, id: string, label: Label) {
  const remote = await request<RemoteOrder>(carrier, 'orders/' + label.provider_id);
  if (!remote.status || !fulfilled.includes(remote.status))
    throw new CatalogError('O Melhor Envio ainda não confirmou a compra. Consulte o pedido no portal.');
  const next = remote.generated_at || ['generated', 'posted', 'delivered'].includes(remote.status) ? 'generated' : 'paid';
  const tracking = typeof remote.tracking === 'string' && trackingCode.test(remote.tracking) ? remote.tracking : null;
  await db.batch([
    db.prepare(`UPDATE shipping_labels SET state=CASE WHEN state='generated' THEN state ELSE ? END
      WHERE order_id=? AND state IN ('buying','paid','generated')`).bind(next, id),
    db.prepare("UPDATE orders SET tracking=? WHERE id=? AND COALESCE(tracking,'')='' AND ? IS NOT NULL").bind(tracking, id, tracking),
  ]);
  return next;
}

export async function shippingLabelAction(db: D1Database, config: ShippingConfig, form: FormData) {
  const id = String(form.get('order') ?? '');
  const action = String(form.get('action') ?? '');
  if (!uuid.test(id)) throw new CatalogError('Pedido inválido.');
  const carrier = await carrierConfiguration(db, config);
  if (action === 'label_stage') return stageLabel(db, config, carrier, id, form);
  const label = await db.prepare('SELECT provider_id,price_cents,state FROM shipping_labels WHERE order_id=?').bind(id).first<Label>();
  if (!label?.provider_id) throw new CatalogError('A etiqueta ainda não foi confirmada no Melhor Envio.');
  if (action === 'label_buy') return buyLabel(db, carrier, id, label, form);
  if (action === 'label_sync' && ['buying','paid','generated'].includes(label.state)) {
    await syncLabel(db, carrier, id, label);
    return;
  }
  if (action !== 'label_print' || !['paid','generated'].includes(label.state))
    throw new CatalogError('Confirme a compra da etiqueta antes de gerar a impressão.');
  if (label.state !== 'generated' && await syncLabel(db, carrier, id, label) !== 'generated') {
    const generated = await request<Record<string, { status: boolean }>>(
      carrier, 'shipment/generate', { orders: [label.provider_id] },
    );
    if (generated[label.provider_id]?.status !== true) throw new CatalogError('O Melhor Envio ainda não gerou a etiqueta.');
    await db.prepare("UPDATE shipping_labels SET state='generated' WHERE order_id=? AND state='paid'").bind(id).run();
  }
  await syncLabel(db, carrier, id, label);
  const printed = await request<{ url: string }>(carrier, 'shipment/print', { orders: [label.provider_id], mode: 'private' });
  const url = new URL(printed.url);
  if (url.origin !== 'https://' + carrier.host || url.username || url.password)
    throw new CatalogError('O Melhor Envio retornou um endereço de impressão inválido.');
  return url.href;
}
