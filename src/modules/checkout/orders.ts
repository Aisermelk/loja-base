import { addresses, type Address } from '../customer/account.ts';
import { AccountError } from '../customer/fields.ts';
import { now } from '../customer/credentials.ts';
import { choices, parseBag, reconcile, type CartItem } from '../shop/cart.ts';
import type { Customer } from '../customer/auth';
import { quoteShipping, type ShippingOption } from './shipping.ts';

export const minimumPaymentCents = 100;
const quoteLifetime = 600;
const reservationLifetime = 1800;
export const addressFields = 'recipient,postal_code,street,number,extra,district,city,state';
const addressKeys = ['recipient','postal_code','street','number','extra','district','city','state'] as const;

type Quote = { id: string; address_id: string; items: string; options: string; address: string };
export type CheckoutOrder = {
  payment_provider: 'mercado_pago' | 'infinitepay';
  id: string; number: string; status: string; total_cents: number; checkout: string;
  expires: number; payment_url: string | null; payment_claim: number | null;
  payment_id: string | null; needs_review: number; shipping_label: string;
  tracking: string | null; delivery_address: string; delivery_days: number; shipping_cents: number;
};

export async function makeQuote(db: D1Database, config: Parameters<typeof quoteShipping>[1], user: Customer, addressId: string) {
  const address = (await addresses(db, user.id)).find(entry => entry.id === addressId);
  if (!address) throw new AccountError('Selecione um endereço da sua conta.');
  const requested = parseBag(user.cart);
  const cart = reconcile(requested, await choices(db, [...requested.keys()]));
  if (!cart.items.length || cart.adjusted)
    throw new AccountError('A disponibilidade mudou. Confira sua sacola antes de continuar.');
  const options = await quoteShipping(db, config, address.postal_code, cart.items, address.state);
  if (!options.length) throw new AccountError('Nenhuma opção de entrega disponível para este endereço.');
  const items = cart.items.map(({ id, name, quantity, price_cents, personalization }) =>
    ({ id, name, quantity, price_cents, ...(personalization ? { personalization } : {}) }));
  const id = crypto.randomUUID();
  await db.prepare(`INSERT INTO checkout_quotes VALUES(?,?,?,?,?,?,?,?)`).bind(
    id, user.id, now() + quoteLifetime, user.cart, address.id,
    JSON.stringify(addressKeys.map(key => address[key])), JSON.stringify(items), JSON.stringify(options),
  ).run();
  return id;
}

export async function getQuote(db: D1Database, customerId: string, id: string) {
  const row = await db.prepare('SELECT * FROM checkout_quotes WHERE id=? AND customer_id=? AND expires>?')
    .bind(id, customerId, now()).first<Quote>();
  return row && {
    id: row.id,
    addressId: row.address_id,
    address: JSON.parse(row.address) as Address[keyof Address][],
    items: JSON.parse(row.items) as (Pick<CartItem, 'id' | 'name' | 'quantity' | 'price_cents'> & { personalization?: string })[],
    options: JSON.parse(row.options) as ShippingOption[],
  };
}

export async function getOrder(db: D1Database, customerId: string, id: string) {
  return db.prepare('SELECT * FROM orders WHERE id=? AND customer_id=? AND checkout IS NOT NULL')
    .bind(id, customerId).first<CheckoutOrder>();
}

export async function createOrder(db: D1Database, user: Customer, quoteId: string, shippingId: string, whatsapp: string | null = null) {
  const existing = await getOrder(db, user.id, quoteId);
  if (existing) return existing.id;
  const quote = await getQuote(db, user.id, quoteId);
  const shipping = quote?.options.find(option => option.id === shippingId);
  if (!quote || !shipping) throw new AccountError('A cotação venceu ou o serviço é inválido. Calcule o frete novamente.');
  const subtotal = quote.items.reduce((sum, item) => sum + item.quantity * item.price_cents, 0);
  if (subtotal + shipping.cents < minimumPaymentCents)
    throw new AccountError('O valor mínimo de pagamento é R$ 1,00.');
  try {
    await db.batch([
      db.prepare(`INSERT INTO orders(id,customer_id,number,status,total_cents,checkout,subtotal_cents,
        shipping_cents,shipping_label,delivery_days,delivery_address,expires,payment_provider)
        SELECT q.id,q.customer_id,upper(replace(q.id,'-','')),'pending',?,q.items,?,?,?,?,q.address,?,'infinitepay'
        FROM checkout_quotes q JOIN customers c ON c.id=q.customer_id AND c.cart=q.cart
        JOIN addresses a ON a.id=q.address_id AND a.customer_id=q.customer_id
        WHERE q.id=? AND q.customer_id=? AND q.expires>? AND json_array(${addressFields})=q.address
        ON CONFLICT(id) DO NOTHING`).bind(subtotal + shipping.cents, subtotal, shipping.cents, shipping.label,
          shipping.days, now() + reservationLifetime, quoteId, user.id, now()),
      db.prepare(`UPDATE customers SET cart='' WHERE id=?
        AND cart=(SELECT cart FROM checkout_quotes WHERE id=?) AND changes()=1`).bind(user.id, quoteId),
      ...(whatsapp ? [db.prepare(`INSERT INTO order_whatsapp_contacts(order_id,phone)
        SELECT id,? FROM orders WHERE id=? AND customer_id=? AND status='pending' AND changes()=1`)
        .bind(whatsapp, quoteId, user.id)] : []),
    ]);
  } catch (error) {
    if (error instanceof Error && /checkout_changed|reserved BETWEEN/.test(error.message))
      throw new AccountError('O preço ou o estoque mudou. Confira a sacola antes de continuar.');
    throw error;
  }
  if (!await getOrder(db, user.id, quoteId))
    throw new AccountError('A sacola, o endereço ou a cotação mudou. Calcule o frete novamente.');
  return quoteId;
}
