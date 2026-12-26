import type { Provider } from './providers.ts';
import { addresses, type Address } from '../customer/account.ts';
import { AccountError } from '../customer/fields.ts';
import { digest, now } from '../customer/credentials.ts';
import { choices, parseBag, reconcile, type CartItem } from '../shop/cart.ts';
import { cartCoupon, type AppliedCoupon } from '../shop/coupons.ts';
import type { Customer } from '../customer/auth';
import type { PaymentMethod } from './pix.ts';
import { randomBytes } from 'node:crypto';
import type { ShippingConfig, ShippingOption } from './shipping.ts';
import { deliverySettings, quoteDelivery } from './delivery.ts';

export const minimumPaymentCents = 100;
const quoteLifetime = 600;
const reservationLifetime = 1800;
/** Quem escolhe retirar no local não informa endereço: a cotação usa este marcador. */
export const pickupAddress = 'retirada';
/** Sacola só com serviços ou produtos digitais: sem endereço e sem frete. */
export const noDeliveryAddress = 'sem-entrega';
export const noDeliveryOption: ShippingOption = { id: noDeliveryAddress, label: 'Sem entrega', cents: 0, days: null, kind: 'pickup' };
/** A sacola tem só produtos sem entrega? */
export const onlyNoDelivery = (items: { no_delivery?: number }[]) => items.length > 0 && items.every(item => item.no_delivery === 1);
export const addressFields = 'recipient,postal_code,street,number,extra,district,city,state';
const addressKeys = ['recipient','postal_code','street','number','extra','district','city','state'] as const;

type Quote = { id: string; address_id: string; items: string; options: string; address: string; coupon: string | null };
export type CheckoutOrder = {
  payment_provider: Provider;
  id: string; number: string; status: string; total_cents: number; checkout: string;
  expires: number; payment_url: string | null; payment_claim: number | null;
  payment_id: string | null; needs_review: number; shipping_label: string;
  tracking: string | null; delivery_address: string; delivery_days: number | null; shipping_cents: number;
  // channel 'vitrine' = pedido pago por Pix manual (nome mantido do banco); 'checkout' = InfinitePay/Mercado Pago.
  subtotal_cents: number; discount_cents: number; coupon_code: string | null; channel: 'checkout' | 'vitrine';
  delivery_kind: 'pickup' | 'local' | 'national' | null; customer_id: string; created_at: string;
  /** 1 = pedido só com serviços ou produtos digitais (sem entrega). */
  no_delivery: number; subscription_id: string | null;
  paid_notice_at: number | null; help_at: number | null;
};

const quoteItems = (items: CartItem[]) => items.map(({ id, name, quantity, price_cents, note }) =>
  ({ id, name, quantity, price_cents, ...(note ? { note } : {}) }));

export async function makeQuote(db: D1Database, config: ShippingConfig, user: Customer, addressId: string, couponCode = '') {
  const none = addressId === noDeliveryAddress;
  const pickup = addressId === pickupAddress;
  const address = pickup || none ? null : (await addresses(db, user.id)).find(entry => entry.id === addressId);
  if (!pickup && !none && !address) throw new AccountError('Selecione um endereço da sua conta.');
  const requested = parseBag(user.cart);
  const cart = reconcile(requested, await choices(db, [...requested.keys()]));
  if (!cart.items.length || cart.adjusted)
    throw new AccountError('A disponibilidade mudou. Confira sua sacola antes de continuar.');
  if (none) {
    if (!onlyNoDelivery(cart.items)) throw new AccountError('A sacola tem produtos com entrega. Informe o endereço.');
    const { coupon } = await cartCoupon(db, couponCode, cart);
    const id = crypto.randomUUID();
    await db.prepare(`INSERT INTO checkout_quotes(id,customer_id,expires,cart,address_id,address,items,options,coupon)
      VALUES(?,?,?,?,?,?,?,?,?)`).bind(id, user.id, now() + quoteLifetime, user.cart, noDeliveryAddress,
      JSON.stringify([user.name, '', '', '', '', '', '', '']), JSON.stringify(quoteItems(cart.items)),
      JSON.stringify([noDeliveryOption]), coupon ? JSON.stringify(coupon) : null).run();
    return id;
  }
  const settings = pickup ? await deliverySettings(db) : null;
  if (pickup && !settings?.pickup.enabled) throw new AccountError('A retirada no local não está disponível.');
  // O cupom vem antes: o frete grátis olha o valor dos produtos já com desconto.
  const { coupon } = await cartCoupon(db, couponCode, cart);
  const options = (await quoteDelivery(db, config, address ?? null, cart.items, cart.subtotal - (coupon?.discount_cents ?? 0)))
    .filter(option => !pickup || option.kind === 'pickup');
  if (!options.length) {
    const { national, area } = await deliverySettings(db);
    throw new AccountError(area.enabled && national === 'none'
      ? 'Ainda não entregamos no bairro ' + (address?.district ?? '') + '. Escolha um bairro da lista de entrega.'
      : area.enabled ? 'Não entregamos neste endereço. Confira o CEP ou escolha um bairro da lista de entrega.'
      : 'Não entregamos neste CEP.');
  }
  const items = quoteItems(cart.items);
  const place = pickup
    ? [user.name, '', settings!.pickup.address, '', settings!.pickup.hours, '', '', '']
    : addressKeys.map(key => address![key]);
  const id = crypto.randomUUID();
  await db.prepare(`INSERT INTO checkout_quotes(id,customer_id,expires,cart,address_id,address,items,options,coupon)
    VALUES(?,?,?,?,?,?,?,?,?)`).bind(
    id, user.id, now() + quoteLifetime, user.cart, pickup ? pickupAddress : address!.id,
    JSON.stringify(place), JSON.stringify(items), JSON.stringify(options), coupon ? JSON.stringify(coupon) : null,
  ).run();
  return id;
}

export async function getQuote(db: D1Database, customerId: string, id: string) {
  const row = await db.prepare('SELECT * FROM checkout_quotes WHERE id=? AND customer_id=? AND expires>?')
    .bind(id, customerId, now()).first<Quote>();
  return row && {
    id: row.id,
    addressId: row.address_id,
    pickup: row.address_id === pickupAddress,
    none: row.address_id === noDeliveryAddress,
    address: JSON.parse(row.address) as Address[keyof Address][],
    items: JSON.parse(row.items) as (Pick<CartItem, 'id' | 'name' | 'quantity' | 'price_cents'> & { note?: string })[],
    options: JSON.parse(row.options) as ShippingOption[],
    coupon: row.coupon ? JSON.parse(row.coupon) as AppliedCoupon : null,
  };
}

export async function getOrder(db: D1Database, customerId: string, id: string) {
  return db.prepare('SELECT * FROM orders WHERE id=? AND customer_id=? AND checkout IS NOT NULL')
    .bind(id, customerId).first<CheckoutOrder>();
}

/** Página pública do pedido da vitrine: só quem tem o link secreto abre. */
export async function orderByToken(db: D1Database, token: string) {
  if (!/^[a-f0-9]{48}$/.test(token)) return null;
  return db.prepare("SELECT * FROM orders WHERE public_digest=? AND channel='vitrine'").bind(digest(token)).first<CheckoutOrder>();
}

export const optionDays = (option: Pick<ShippingOption, 'days' | 'eta' | 'kind'>) =>
  option.kind === 'pickup' ? '' : option.days ? option.days + (option.days === 1 ? ' dia útil' : ' dias úteis') : option.eta ?? '';

export async function createOrder(
  db: D1Database, user: Customer, quoteId: string, shippingId: string, whatsapp: string | null = null, method: PaymentMethod = 'checkout',
  provider: Provider = 'infinitepay',
) {
  const existing = await getOrder(db, user.id, quoteId);
  if (existing) return { id: existing.id, token: method === 'pix' ? await renewOrderLink(db, user.id, existing.id) : null };
  const quote = await getQuote(db, user.id, quoteId);
  const shipping = quote?.options.find(option => option.id === shippingId);
  if (!quote || !shipping) throw new AccountError('A cotação venceu ou o serviço é inválido. Calcule o frete novamente.');
  const subtotal = quote.items.reduce((sum, item) => sum + item.quantity * item.price_cents, 0);
  const discount = Math.min(quote.coupon?.discount_cents ?? 0, subtotal);
  const total = subtotal - discount + shipping.cents;
  // Pix manual: sem reserva nem vencimento; o pedido abre por um link secreto e a loja marca como pago.
  const vitrine = method === 'pix';
  if (!vitrine && total < minimumPaymentCents)
    throw new AccountError('O valor mínimo de pagamento é R$ 1,00.');
  const token = vitrine ? randomBytes(24).toString('hex') : null;
  const label = shipping.kind === 'local' && shipping.eta ? shipping.label + ' · ' + shipping.eta : shipping.label;
  // Melhor Envio: o id numérico do serviço vai junto para a etiqueta (frete fixo, local e retirada não têm).
  const service = shipping.kind === 'national' && /^\d{1,7}$/.test(shipping.id) ? Number(shipping.id) : null;
  try {
    await db.batch([
      db.prepare(`INSERT INTO orders(id,customer_id,number,status,total_cents,checkout,subtotal_cents,
        shipping_cents,shipping_label,delivery_days,delivery_address,expires,payment_provider,
        channel,delivery_kind,coupon_id,coupon_code,discount_cents,public_digest,shipping_service,no_delivery)
        SELECT q.id,q.customer_id,(SELECT CAST(last + 1 AS TEXT) FROM order_counter WHERE id=1),'pending',?,q.items,?,?,?,?,q.address,?,?,
          ?,?,?,?,?,?,?,q.address_id='${noDeliveryAddress}'
        FROM checkout_quotes q JOIN customers c ON c.id=q.customer_id AND c.cart=q.cart
        LEFT JOIN addresses a ON a.id=q.address_id AND a.customer_id=q.customer_id
        WHERE q.id=? AND q.customer_id=? AND q.expires>?
          AND (q.address_id IN ('${pickupAddress}','${noDeliveryAddress}') OR (a.id IS NOT NULL AND json_array(${addressFields})=q.address))
        ON CONFLICT(id) DO NOTHING`).bind(total, subtotal, shipping.cents, label,
          shipping.days, vitrine ? null : now() + reservationLifetime, provider,
          vitrine ? 'vitrine' : 'checkout', quote.none ? null : shipping.kind ?? null, quote.coupon?.id ?? null, quote.coupon?.code ?? (quote.coupon ? quote.coupon.label : null),
          discount, token ? digest(token) : null, service, quoteId, user.id, now()),
      db.prepare(`UPDATE customers SET cart='' WHERE id=?
        AND cart=(SELECT cart FROM checkout_quotes WHERE id=?) AND changes()=1`).bind(user.id, quoteId),
      ...(whatsapp ? [db.prepare(`INSERT INTO order_whatsapp_contacts(order_id,phone)
        SELECT id,? FROM orders WHERE id=? AND customer_id=? AND status='pending' AND changes()=1`)
        .bind(whatsapp, quoteId, user.id)] : []),
    ]);
  } catch (error) {
    if (error instanceof Error && /coupon_unavailable/.test(error.message))
      throw new AccountError('O cupom não está mais disponível (pausado, vencido ou esgotado). Volte à sacola para conferir.');
    if (error instanceof Error && /checkout_changed|reserved BETWEEN/.test(error.message))
      throw new AccountError('O preço ou o estoque mudou. Confira a sacola antes de continuar.');
    throw error;
  }
  if (!await getOrder(db, user.id, quoteId))
    throw new AccountError('A sacola, o endereço ou a cotação mudou. Calcule o frete novamente.');
  return { id: quoteId, token };
}

/** Novo link secreto para um pedido da vitrine do próprio comprador (o link antigo deixa de abrir). */
export async function renewOrderLink(db: D1Database, customerId: string, id: string) {
  const token = randomBytes(24).toString('hex');
  const result = await db.prepare(`UPDATE orders SET public_digest=? WHERE id=? AND customer_id=? AND channel='vitrine'`)
    .bind(digest(token), id, customerId).run();
  return result.meta.changes ? token : null;
}

export async function orderLines(db: D1Database, id: string) {
  return (await db.prepare('SELECT name,color,size,quantity,price_cents,note,monthly_cents FROM order_items WHERE order_id=? ORDER BY id')
    .bind(id).all<{ name: string; color: string; size: string; quantity: number; price_cents: number; note: string; monthly_cents: number }>()).results;
}

/** Registra o que o comprador pediu pelo WhatsApp: comprovante enviado ou atendimento. */
export async function noteBuyerAction(db: D1Database, id: string, action: 'paid' | 'help') {
  await db.prepare(`UPDATE orders SET ${action === 'paid' ? 'paid_notice_at' : 'help_at'}=? WHERE id=? AND channel='vitrine'`)
    .bind(now(), id).run();
}
