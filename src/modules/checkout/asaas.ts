import { timingSafeEqual } from 'node:crypto';
import { providerError } from './provider-error.ts';
import { Buffer } from 'node:buffer';
import { now } from '../customer/credentials.ts';
import { AccountError } from '../customer/fields.ts';
import { minimumPaymentCents, type CheckoutOrder } from './orders.ts';
import { display } from '../shop/display.ts';
/** O checkout do Asaas aceita até 21 parcelas; 12 vale para todas as bandeiras. */
export const maxAsaasInstallments = 12;

// Checkout do Asaas (POST /v3/checkouts): o comprador paga por Pix ou cartão na página do Asaas.
// A confirmação nunca vem do redirecionamento: o aviso (webhook) só indica qual cobrança olhar,
// e a loja consulta essa cobrança no Asaas com a chave da conta antes de marcar o pedido como pago.
export type AsaasConfig = {
  ASAAS_API_KEY?: string;
  /** Token que o Asaas devolve no cabeçalho asaas-access-token de cada aviso. */
  ASAAS_CALLBACK?: string;
  /** '1' = ambiente de testes (sandbox). */
  ASAAS_SANDBOX?: string;
  STORE_ORIGIN?: string;
};
type AsaasPayment = { id: string; status: string; value: number; checkoutSession?: string | null; externalReference?: string | null;
  /** Parcelado: id do parcelamento. Mensalidade: id da assinatura (essas cobranças não são de pedidos). */
  installment?: string | null; subscription?: string | null };

export const asaasEvents = ['PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED', 'PAYMENT_REFUNDED', 'PAYMENT_CHARGEBACK_REQUESTED'];
const paidStates = new Set(['CONFIRMED', 'RECEIVED']);
const returnedStates = new Set(['REFUNDED', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL']);
const checkoutHosts = new Set(['https://asaas.com', 'https://www.asaas.com', 'https://sandbox.asaas.com']);
const reference = /^[\w-]{1,100}$/;
const orderId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export const asaasBase = (config: AsaasConfig) =>
  config.ASAAS_SANDBOX === '1' ? 'https://api-sandbox.asaas.com/v3' : 'https://api.asaas.com/v3';

export function asaasEnabled(config: AsaasConfig, origin: string) {
  return Boolean(config.ASAAS_API_KEY && (config.ASAAS_CALLBACK?.length ?? 0) >= 32 &&
    config.STORE_ORIGIN === origin && origin.startsWith('https://'));
}

export async function asaasRequest<T>(config: AsaasConfig, method: 'GET' | 'POST' | 'DELETE', path: string, payload?: object) {
  if (!config.ASAAS_API_KEY) throw new Error('Asaas API key missing');
  const response = await fetch(asaasBase(config) + path, {
    method,
    headers: {
      access_token: config.ASAAS_API_KEY,
      'User-Agent': 'loja-base',
      Accept: 'application/json',
      ...(payload ? { 'Content-Type': 'application/json' } : {}),
    },
    body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(8000),
    redirect: 'manual',
  });
  if (!response.ok) throw await providerError('Asaas', response);
  return response.json<T>();
}

/** Confere o cabeçalho asaas-access-token sem revelar o token pelo tempo de resposta. */
export function verifyAsaasToken(request: Request, config: AsaasConfig) {
  const sent = request.headers.get('asaas-access-token') ?? '';
  const expected = config.ASAAS_CALLBACK ?? '';
  if (expected.length < 32 || sent.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(sent), Buffer.from(expected));
}

export async function asaasLink(db: D1Database, config: AsaasConfig, order: CheckoutOrder) {
  const time = now();
  if (order.status !== 'pending' || order.needs_review || order.expires <= time)
    throw new AccountError('O pagamento não está disponível. Confira o status do pedido.');
  if (order.total_cents < minimumPaymentCents) throw new AccountError('O valor mínimo de pagamento é R$ 1,00.');
  if (order.payment_url) return order.payment_url;
  if (!config.STORE_ORIGIN) throw new Error('Asaas return configuration missing');

  const claimed = await db.prepare(`UPDATE orders SET payment_claim=? WHERE id=? AND payment_provider='asaas'
    AND status='pending' AND needs_review=0 AND expires>? AND payment_url IS NULL
    AND (payment_claim IS NULL OR payment_claim<?)`).bind(time, order.id, time + 20, time - 30).run();
  if (!claimed.meta.changes)
    throw new AccountError('O pagamento está sendo preparado. Tente novamente em instantes.');

  const back = config.STORE_ORIGIN + '/checkout/?pedido=' + order.id;
  // O link do Asaas vale de 10 a 1440 minutos; acompanha a reserva do pedido.
  const minutes = Math.min(1440, Math.max(10, Math.floor((order.expires - time) / 60)));
  // Parcelas no cartão seguem Vitrine › Parcelas (sem juros para o comprador), até 12.
  const { installments } = await display(db);
  const parcels = Math.min(maxAsaasInstallments, installments);
  const result = await asaasRequest<{ id: string; link?: string }>(config, 'POST', '/checkouts', {
    billingTypes: ['PIX', 'CREDIT_CARD'],
    chargeTypes: parcels >= 2 ? ['DETACHED', 'INSTALLMENT'] : ['DETACHED'],
    ...(parcels >= 2 ? { installment: { maxInstallmentCount: parcels } } : {}),
    minutesToExpire: minutes,
    externalReference: order.id,
    callback: { successUrl: back, cancelUrl: back, expiredUrl: back },
    items: [{ name: ('Pedido ' + order.number).slice(0, 30), quantity: 1, value: order.total_cents / 100 }],
  });
  if (typeof result.id !== 'string' || !reference.test(result.id)) throw new Error('Unexpected Asaas checkout');
  const sandbox = config.ASAAS_SANDBOX === '1';
  const destination = new URL(result.link ?? `https://${sandbox ? 'sandbox.' : ''}asaas.com/checkoutSession/show?id=${result.id}`);
  if (!checkoutHosts.has(destination.origin) || destination.username || destination.password)
    throw new Error('Unexpected Asaas redirect');
  const saved = await db.prepare(`UPDATE orders SET payment_url=?,payment_ref=? WHERE id=? AND status='pending'
    AND expires>? AND payment_claim=?`).bind(destination.href, result.id, order.id, now(), time).run();
  if (!saved.meta.changes) throw new AccountError('O pagamento não está disponível. Confira o status do pedido.');
  return destination.href;
}

/** Aviso do Asaas: só o id da cobrança é aproveitado; os dados vêm de uma consulta à API. */
export async function syncAsaas(db: D1Database, config: AsaasConfig, event: unknown) {
  const body = event as { event?: unknown; payment?: { id?: unknown } } | null;
  const id = body?.payment?.id;
  if (typeof body?.event !== 'string' || !asaasEvents.includes(body.event) || typeof id !== 'string' || !reference.test(id))
    return false;
  const payment = await asaasRequest<AsaasPayment>(config, 'GET', '/payments/' + encodeURIComponent(id));
  if (payment.id !== id) throw new Error('Unexpected Asaas payment');
  if (payment.subscription) return false;
  // Parcelado: cada parcela tem o próprio valor; o pedido é conferido pela soma de todas as parcelas.
  if (payment.installment) {
    if (!reference.test(payment.installment)) throw new Error('Unexpected Asaas installment');
    const parts = await asaasRequest<{ data?: { value?: number }[] }>(config, 'GET', '/installments/' + encodeURIComponent(payment.installment) + '/payments');
    const total = (parts.data ?? []).reduce((sum, part) => sum + Math.round(Number(part.value) * 100), 0);
    return applyAsaas(db, { ...payment, value: total / 100 });
  }
  return applyAsaas(db, payment);
}

export async function applyAsaas(db: D1Database, payment: AsaasPayment) {
  if (payment.subscription) return false;
  const session = payment.checkoutSession;
  const external = payment.externalReference;
  if (!session && !(external && orderId.test(external))) return false;
  const order = await db.prepare(`SELECT id,total_cents FROM orders WHERE payment_provider='asaas' AND checkout IS NOT NULL
    AND payment_claim IS NOT NULL AND (payment_ref=? OR (? IS NULL AND id=?))`)
    .bind(session ?? null, session ?? null, external ?? null).first<{ id: string; total_cents: number }>();
  if (!order) return false;
  // Parcelado: todas as parcelas contam como um só pagamento do pedido.
  const paymentId = payment.installment ? 'asaas:parcelado:' + payment.installment : 'asaas:' + payment.id;
  const amountMatches = Number.isFinite(payment.value) && Math.round(payment.value * 100) === order.total_cents;
  if (paidStates.has(payment.status)) {
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO payment_events VALUES(?,'approved',?)").bind(paymentId, order.id),
      db.prepare(`UPDATE orders SET status='paid',payment_id=? WHERE id=? AND status='pending'
        AND needs_review=0 AND ?=1 AND NOT EXISTS (
          SELECT 1 FROM payment_events WHERE payment_id=? AND state='refunded')`).bind(paymentId, order.id, Number(amountMatches), paymentId),
      db.prepare(`UPDATE orders SET needs_review=1 WHERE id=? AND (
        ?=0 OR status='cancelled' OR (payment_id IS NOT NULL AND payment_id<>?))`).bind(order.id, Number(amountMatches), paymentId),
    ]);
    return true;
  }
  if (returnedStates.has(payment.status)) {
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO payment_events VALUES(?,'refunded',?)").bind(paymentId, order.id),
      db.prepare(`UPDATE orders SET status='refunded',needs_review=1 WHERE id=? AND payment_id=?
        AND status IN ('paid','preparing','shipped','delivered')`).bind(order.id, paymentId),
    ]);
    return true;
  }
  return false;
}
