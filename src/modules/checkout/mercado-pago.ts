import { now } from '../customer/credentials.ts';
import { providerError } from './provider-error.ts';
import { AccountError } from '../customer/fields.ts';
import type { CheckoutOrder } from './orders';

export type PaymentConfig = { PAYMENT_TOKEN?: string; PAYMENT_WEBHOOK_SECRET?: string; STORE_ORIGIN?: string };
type Payment = {
  id: number; external_reference: string; status: string; transaction_amount: number; currency_id: string;
};
const gateway = 'https://api.mercadopago.com';
const orderId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const paymentId = /^\d{1,20}$/;

export function paymentEnabled(config: PaymentConfig, origin: string) {
  return Boolean(config.PAYMENT_TOKEN && config.PAYMENT_WEBHOOK_SECRET && config.STORE_ORIGIN === origin &&
    origin.startsWith('https://'));
}

async function paymentFetch<T>(config: PaymentConfig, path: string, body?: object, key?: string) {
  if (!config.PAYMENT_TOKEN) throw new Error('Payment configuration missing');
  const headers = new Headers({ Authorization: 'Bearer ' + config.PAYMENT_TOKEN, Accept: 'application/json' });
  if (body) headers.set('Content-Type', 'application/json');
  if (key) headers.set('X-Idempotency-Key', key);
  const result = await fetch(gateway + path, {
    method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(8000),
  });
  if (!result.ok) throw await providerError('Mercado Pago', result);
  return result.json<T>();
}

export async function paymentLink(db: D1Database, config: PaymentConfig, order: CheckoutOrder) {
  const time = now();
  if (order.status !== 'pending' || order.expires <= time)
    throw new AccountError('O prazo de pagamento terminou. Confira o status do pedido.');
  if (order.payment_url) return order.payment_url;
  const claimed = await db.prepare(`UPDATE orders SET payment_claim=? WHERE id=? AND status='pending'
    AND expires>? AND payment_url IS NULL AND (payment_claim IS NULL OR payment_claim<?)`)
    .bind(time, order.id, time + 20, time - 30).run();
  if (!claimed.meta.changes) throw new AccountError('O pagamento está sendo preparado. Tente novamente em instantes.');
  const returnUrl = config.STORE_ORIGIN + '/conta/?aba=pedidos';
  const result = await paymentFetch<{ init_point: string }>(config, '/checkout/preferences', {
    external_reference: order.id,
    items: [{ id: order.id, title: 'Pedido ' + order.number, quantity: 1, currency_id: 'BRL', unit_price: order.total_cents / 100 }],
    notification_url: config.STORE_ORIGIN + '/api/webhooks/mercado-pago?source_news=webhooks',
    back_urls: { success: returnUrl, pending: returnUrl, failure: returnUrl },
    auto_return: 'approved',
    expires: true,
    expiration_date_from: new Date((time - 60) * 1000).toISOString(),
    expiration_date_to: new Date(order.expires * 1000).toISOString(),
  }, order.id);
  const destination = new URL(result.init_point);
  if (destination.origin !== 'https://www.mercadopago.com.br' && destination.origin !== 'https://www.mercadopago.com')
    throw new Error('Unexpected payment redirect');
  const saved = await db.prepare(`UPDATE orders SET payment_url=? WHERE id=? AND status='pending'
    AND expires>? AND payment_claim=?`).bind(destination.href, order.id, now(), time).run();
  if (!saved.meta.changes) throw new AccountError('O prazo de pagamento terminou. Confira o status do pedido.');
  return destination.href;
}

export async function verifiedNotification(request: Request, secret?: string) {
  const url = new URL(request.url);
  const id = url.searchParams.get('data.id') ?? '';
  const signature = request.headers.get('x-signature') ?? '';
  const requestId = request.headers.get('x-request-id') ?? '';
  const ts = /(?:^|,)\s*ts=(\d{10,13})(?:,|$)/.exec(signature)?.[1];
  const digest = /(?:^|,)\s*v1=([a-f0-9]{64})(?:,|$)/.exec(signature)?.[1];
  if (!secret || !paymentId.test(id) || !/^[\w-]{1,100}$/.test(requestId) || !ts || !digest) return null;
  const encode = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encode.encode(secret), {name:'HMAC', hash:'SHA-256'}, false, ['verify']);
  const bytes = Uint8Array.from(digest.match(/../g)!, value => parseInt(value, 16));
  const valid = await crypto.subtle.verify('HMAC', key, bytes, encode.encode(`id:${id};request-id:${requestId};ts:${ts};`));
  return valid ? id : null;
}

export async function syncPayment(db: D1Database, config: PaymentConfig, id: string) {
  const payment = await paymentFetch<Payment>(config, '/v1/payments/' + id);
  if (String(payment.id) !== id) throw new Error('Unexpected payment reference');
  await applyPayment(db, payment);
}

export async function applyPayment(db: D1Database, payment: Payment) {
  const id = String(payment.id);
  if (!paymentId.test(id) || !orderId.test(payment.external_reference)) return;
  const order = await db.prepare(`SELECT id,total_cents FROM orders WHERE id=? AND checkout IS NOT NULL AND payment_provider='mercado_pago'`)
    .bind(payment.external_reference).first<{ id: string; total_cents: number }>();
  if (!order) return;
  const correctAmount = payment.currency_id === 'BRL' &&
    Math.abs(payment.transaction_amount * 100 - order.total_cents) < 0.0001;
  const event = db.prepare(`INSERT OR IGNORE INTO payment_events VALUES(?,?,?)`).bind(id, payment.status, order.id);
  if (payment.status === 'approved') {
    await db.batch([
      event,
      db.prepare(`UPDATE orders SET status='paid',payment_id=? WHERE id=? AND status='pending'
        AND needs_review=0 AND ?=1 AND NOT EXISTS(
          SELECT 1 FROM payment_events WHERE order_id=orders.id AND payment_id=?
            AND state IN ('refunded','charged_back'))`).bind(id, order.id, Number(correctAmount), id),
      db.prepare(`UPDATE orders SET needs_review=1 WHERE id=?
        AND (?=0 OR status='cancelled' OR (payment_id IS NOT NULL AND payment_id<>?))`)
        .bind(order.id, Number(correctAmount), id),
    ]);
  } else if (['refunded','charged_back'].includes(payment.status)) {
    await db.batch([
      event,
      db.prepare(`UPDATE orders SET status='refunded',needs_review=1 WHERE id=?
        AND payment_id=? AND status IN ('paid','preparing','shipped','delivered')`).bind(order.id, id),
      db.prepare(`UPDATE orders SET status='cancelled',needs_review=1 WHERE id=? AND status='pending'
        AND ?=1 AND EXISTS(SELECT 1 FROM payment_events WHERE order_id=orders.id AND payment_id=?
          AND state IN ('pending','in_process','authorized','approved'))`).bind(order.id, Number(correctAmount), id),
    ]);
  } else {
    await event.run();
  }
}

export async function reconcileExpired(db: D1Database, config: PaymentConfig) {
  const time = now();
  await db.prepare('DELETE FROM checkout_quotes WHERE expires<=?').bind(time).run();
  const orders = await db.prepare(`SELECT id,payment_claim FROM orders WHERE payment_provider='mercado_pago' AND status='pending'
    AND needs_review=0 AND expires<=? ORDER BY coalesce(reconcile_after,0),expires LIMIT 20`)
    .bind(time - 300).all<{ id: string; payment_claim: number | null }>();
  for (const order of orders.results) {
    try {
      await db.prepare('UPDATE orders SET reconcile_after=? WHERE id=?').bind(time, order.id).run();
      if (order.payment_claim !== null) {
        const search = await paymentFetch<{ results: Payment[]; paging: { total: number } }>(config,
          '/v1/payments/search?sort=date_created&criteria=desc&external_reference=' + order.id);
        for (const payment of search.results) {
          if (payment.external_reference === order.id) await applyPayment(db, payment);
        }
        if (search.paging.total > search.results.length || search.results.some(p =>
          p.external_reference !== order.id || !['rejected','cancelled','refunded','charged_back'].includes(p.status)
        )) continue;
      }
      await db.prepare(`UPDATE orders SET status='cancelled' WHERE id=? AND status='pending' AND needs_review=0`)
        .bind(order.id).run();
    } catch {
      console.error('Falha ao conciliar pedido expirado.');
    }
  }
}
