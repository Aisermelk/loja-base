import { createHmac, timingSafeEqual } from 'node:crypto';
import { providerError } from './provider-error.ts';
import { now } from '../customer/credentials.ts';
import { AccountError } from '../customer/fields.ts';
import { minimumPaymentCents, type CheckoutOrder } from './orders.ts';

export type InfinitePayConfig = {
  INFINITEPAY_API_KEY?: string;
  INFINITEPAY_HANDLE?: string;
  INFINITEPAY_WEBHOOK_SECRET?: string;
  STORE_ORIGIN?: string;
};

const gateway = 'https://api.checkout.infinitepay.io';
const checkoutHosts = new Set(['https://checkout.infinitepay.com.br', 'https://checkout.infinitepay.io']);
const reference = /^[\w-]{1,128}$/;
const orderId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const handle = (config: InfinitePayConfig) => config.INFINITEPAY_HANDLE?.trim().replace(/^\$/, '') ?? '';

export function infinitePayEnabled(config: InfinitePayConfig, origin: string) {
  return Boolean(config.INFINITEPAY_API_KEY && reference.test(handle(config)) &&
    (config.INFINITEPAY_WEBHOOK_SECRET?.length ?? 0) >= 32 &&
    config.STORE_ORIGIN === origin && origin.startsWith('https://'));
}

async function request<T>(config: InfinitePayConfig, path: string, payload: object) {
  if (!config.INFINITEPAY_API_KEY) throw new Error('InfinitePay API key missing');
  const response = await fetch(gateway + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Api-Key': config.INFINITEPAY_API_KEY },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8000),
    redirect: 'manual',
  });
  if (!response.ok) throw await providerError('InfinitePay', response);
  return response.json<T>();
}

function callbackToken(secret: string, id: string) {
  return createHmac('sha256', secret).update('infinitepay:' + id).digest('hex');
}

export function verifyCallback(url: URL, config: InfinitePayConfig) {
  const id = url.searchParams.get('pedido') ?? '';
  const token = url.searchParams.get('token') ?? '';
  const secret = config.INFINITEPAY_WEBHOOK_SECRET;
  if (!secret || !orderId.test(id) || !/^[a-f0-9]{64}$/.test(token)) return null;
  return timingSafeEqual(Buffer.from(token, 'hex'), Buffer.from(callbackToken(secret, id), 'hex')) ? id : null;
}

export async function infinitePayLink(db: D1Database, config: InfinitePayConfig, order: CheckoutOrder) {
  const time = now();
  if (order.status !== 'pending' || order.needs_review || order.expires <= time)
    throw new AccountError('O pagamento não está disponível. Confira o status do pedido.');
  if (order.total_cents < minimumPaymentCents) throw new AccountError('O valor mínimo de pagamento é R$ 1,00.');
  if (order.payment_url) return order.payment_url;
  const secret = config.INFINITEPAY_WEBHOOK_SECRET;
  if (!secret || !config.STORE_ORIGIN) throw new Error('InfinitePay callback configuration missing');

  const claimed = await db.prepare(`UPDATE orders SET payment_claim=? WHERE id=? AND payment_provider='infinitepay'
    AND status='pending' AND needs_review=0 AND expires>? AND payment_url IS NULL
    AND (payment_claim IS NULL OR payment_claim<?)`).bind(time, order.id, time + 20, time - 30).run();
  if (!claimed.meta.changes)
    throw new AccountError('O pagamento está sendo preparado. Tente novamente em instantes.');

  const callback = new URL('/api/webhooks/infinitepay', config.STORE_ORIGIN);
  callback.searchParams.set('pedido', order.id);
  callback.searchParams.set('token', callbackToken(secret, order.id));
  const result = await request<{ url: string }>(config, '/links', {
    handle: handle(config),
    order_nsu: order.id,
    items: [{ description: 'Pedido ' + order.number, price: order.total_cents, quantity: 1 }],
    redirect_url: config.STORE_ORIGIN + '/checkout/retorno/',
    webhook_url: callback.href,
    options: {
      single_payment: true,
      valid_until: new Date(order.expires * 1000).toISOString(),
      require_delivery_address: false,
      payment_methods_enabled: ['credit_card', 'pix'],
    },
  });
  const destination = new URL(result.url);
  if (!checkoutHosts.has(destination.origin) || destination.username || destination.password)
    throw new Error('Unexpected InfinitePay redirect');
  const saved = await db.prepare(`UPDATE orders SET payment_url=? WHERE id=? AND status='pending'
    AND expires>? AND payment_claim=?`).bind(destination.href, order.id, now(), time).run();
  if (!saved.meta.changes) throw new AccountError('O pagamento não está disponível. Confira o status do pedido.');
  return destination.href;
}

export async function confirmInfinitePay(
  db: D1Database, config: InfinitePayConfig, id: string, transaction: unknown, slug: unknown,
) {
  if (!orderId.test(id) || typeof transaction !== 'string' || !reference.test(transaction) ||
    typeof slug !== 'string' || !reference.test(slug)) return false;
  const order = await db.prepare(`SELECT total_cents FROM orders WHERE id=?
    AND payment_provider='infinitepay' AND checkout IS NOT NULL AND payment_claim IS NOT NULL`)
    .bind(id).first<{ total_cents: number }>();
  if (!order) return false;

  const checked = await request<{ success: boolean; paid: boolean; amount: number; paid_amount: number }>(
    config, '/payment_check', { handle: handle(config), order_nsu: id, transaction_nsu: transaction, slug },
  );
  if (checked.success !== true || checked.paid !== true) return false;

  const paymentId = 'infinitepay:' + transaction;
  const amountMatches = checked.amount === order.total_cents &&
    Number.isSafeInteger(checked.paid_amount) && checked.paid_amount >= checked.amount;

  await db.batch([
    db.prepare("INSERT OR IGNORE INTO payment_events VALUES(?,'approved',?)").bind(paymentId, id),
    db.prepare(`UPDATE orders SET status='paid',payment_id=? WHERE id=? AND status='pending'
      AND needs_review=0 AND ?=1 AND EXISTS (
        SELECT 1 FROM payment_events WHERE payment_id=? AND state='approved' AND order_id=?
      )`).bind(paymentId, id, Number(amountMatches), paymentId, id),
    db.prepare(`UPDATE orders SET needs_review=1 WHERE id=? AND (
      ?=0 OR status='cancelled' OR (payment_id IS NOT NULL AND payment_id<>?)
      OR EXISTS (SELECT 1 FROM payment_events WHERE payment_id=? AND state='approved' AND order_id<>?)
    )`).bind(id, Number(amountMatches), paymentId, paymentId, id),
  ]);
  return true;
}

export async function expireInfinitePay(db: D1Database) {
  // InfinitePay and Asaas only confirm through callbacks tied to a link with an expiry date.
  // Leave time for callbacks after the link expires; a late payment then needs review.
  await db.prepare(`UPDATE orders SET status='cancelled' WHERE payment_provider IN ('infinitepay','asaas')
    AND status='pending' AND needs_review=0 AND expires<=?`).bind(now() - 300).run();
}
