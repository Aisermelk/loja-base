import { CatalogError } from '../catalog/input.ts';
import { asaasRequest, type AsaasConfig } from './asaas.ts';

// Mensalidade pelo Asaas (desligada por padrão): ao marcar como entregue um pedido pago no Asaas que tem
// mensalidade, a loja cria a assinatura mensal para o mesmo cliente do Asaas. A loja guarda só o código
// da assinatura; os dados do comprador ficam no Asaas. As cobranças do mês o Asaas gera e envia sozinho.
export type SubscriptionSettings = { enabled: boolean; days: number };
export const defaultSubscription: SubscriptionSettings = { enabled: false, days: 30 };
const created = /^sub_[\w-]{1,96}$/;
/** Marca de "criando" que ficou para trás (a criação foi interrompida) libera nova tentativa depois de 10 minutos. */
export const staleClaim = 10 * 60_000;
const free = `(o.subscription_id IS NULL OR (o.subscription_id LIKE 'criando:%' AND CAST(substr(o.subscription_id,9) AS INTEGER)<?))`;

export async function subscriptionSettings(db: D1Database): Promise<SubscriptionSettings> {
  const raw = (await db.prepare("SELECT value FROM integration_settings WHERE name='asaas_subscription'").first<{ value: string }>())?.value;
  try { return { ...defaultSubscription, ...(raw ? JSON.parse(raw) as Partial<SubscriptionSettings> : {}) }; }
  catch { return defaultSubscription; }
}

export async function saveSubscriptionSettings(db: D1Database, form: FormData) {
  const days = Number(form.get('days') || 30);
  if (!Number.isInteger(days) || days < 0 || days > 60) throw new CatalogError('Informe de 0 a 60 dias até a primeira mensalidade.');
  const next: SubscriptionSettings = { enabled: form.get('enabled') === '1', days };
  await db.prepare(`INSERT INTO integration_settings(name,value) VALUES('asaas_subscription',?)
    ON CONFLICT(name) DO UPDATE SET value=excluded.value`).bind(JSON.stringify(next)).run();
}

/** Como a loja explica a mensalidade ao comprador: pelo Asaas, quando a cobrança automática está ligada. */
export const monthlyNote = (auto: boolean) => auto ? 'cobrada todo mês pelo Asaas, a partir da entrega' : 'cobrada à parte';

/** Data (AAAA-MM-DD, horário de Brasília) daqui a alguns dias. */
export function dueDate(days: number, from = Date.now()) {
  return new Date(from - 3 * 3600_000 + days * 86400_000).toISOString().slice(0, 10);
}

/** Cliente do Asaas do pagamento do pedido: da cobrança ou, no parcelado, da primeira parcela. */
async function asaasCustomer(config: AsaasConfig, paymentId: string) {
  const installment = paymentId.startsWith('asaas:parcelado:') ? paymentId.slice('asaas:parcelado:'.length) : '';
  const charge = installment
    ? (await asaasRequest<{ data?: { customer?: string }[] }>(config, 'GET', '/installments/' + encodeURIComponent(installment) + '/payments')).data?.[0]
    : await asaasRequest<{ customer?: string }>(config, 'GET', '/payments/' + encodeURIComponent(paymentId.slice('asaas:'.length)));
  const customer = charge?.customer;
  if (typeof customer !== 'string' || !/^cus_[\w-]{1,96}$/.test(customer)) throw new Error('Unexpected Asaas customer');
  return customer;
}

/**
 * Cria a mensalidade de um pedido entregue. Devolve o código da assinatura, ou null quando o pedido
 * não tem mensalidade, não foi pago no Asaas ou já tem assinatura. Uma marca no pedido impede criar duas.
 */
export async function startSubscription(db: D1Database, config: AsaasConfig, orderId: string, days = defaultSubscription.days) {
  const order = await db.prepare(`SELECT o.id,o.number,o.payment_id,
      (SELECT sum(i.quantity*i.monthly_cents) FROM order_items i WHERE i.order_id=o.id) AS monthly,
      (SELECT group_concat(i.name || ' · ' || i.size, ', ') FROM order_items i WHERE i.order_id=o.id AND i.monthly_cents>0) AS names
    FROM orders o WHERE o.id=? AND o.payment_provider='asaas' AND o.status='delivered' AND o.needs_review=0
      AND ${free} AND o.payment_id LIKE 'asaas:%'`).bind(orderId, Date.now() - staleClaim)
    .first<{ id: string; number: string; payment_id: string; monthly: number | null; names: string | null }>();
  if (!order || !order.monthly) return null;
  const claim = 'criando:' + Date.now();
  const claimed = await db.prepare(`UPDATE orders AS o SET subscription_id=? WHERE id=? AND ${free}`).bind(claim, order.id, Date.now() - staleClaim).run();
  if (!claimed.meta.changes) return null;
  try {
    const customer = await asaasCustomer(config, order.payment_id);
    const result = await asaasRequest<{ id?: string }>(config, 'POST', '/subscriptions', {
      customer,
      billingType: 'UNDEFINED',
      value: order.monthly / 100,
      nextDueDate: dueDate(days),
      cycle: 'MONTHLY',
      description: ('Mensalidade · pedido ' + order.number + (order.names ? ' · ' + order.names : '')).slice(0, 500),
      // Não é o id do pedido: assim as cobranças do mês nunca se confundem com o pagamento do pedido.
      externalReference: 'mensalidade:' + order.number,
    });
    if (typeof result.id !== 'string' || !created.test(result.id)) throw new Error('Unexpected Asaas subscription');
    await db.prepare('UPDATE orders SET subscription_id=? WHERE id=? AND subscription_id=?').bind(result.id, order.id, claim).run();
    return result.id;
  } catch (error) {
    await db.prepare('UPDATE orders SET subscription_id=NULL WHERE id=? AND subscription_id=?').bind(order.id, claim).run();
    const message = error instanceof Error ? error.message : '';
    throw new CatalogError('O pedido foi marcado como entregue, mas o Asaas não criou a mensalidade'
      + (/recusou \(\d+\)/.test(message) ? ' (' + message.match(/recusou \((\d+)\)/)![1] + ')' : '')
      + '. Confira a chave do Asaas e use "Criar mensalidade" no pedido.');
  }
}
