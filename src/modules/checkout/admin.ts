import type { Provider } from './providers.ts';
import { CatalogError } from '../catalog/input.ts';
import { statusNames } from '../customer/account.ts';
import { canIssueLabel } from './shipping-labels.ts';
import { nextSteps, type Kind } from './status.ts';
/** No painel, pedido sem entrega aparece como o tipo 'service'. */
const kindSql = "CASE WHEN o.no_delivery=1 THEN 'service' ELSE o.delivery_kind END";
const tracked = /^[a-z0-9 -]{3,80}$/i;

/**
 * Avança um pedido conforme a entrega. Na vitrine a loja também marca como pago e pode cancelar
 * (o estoque baixa ao marcar pago e volta ao cancelar). O rastreio só é obrigatório nos Correios.
 */
export async function updateOrder(db: D1Database, form: FormData) {
  const id = String(form.get('order') ?? '');
  const next = String(form.get('status') ?? '');
  const tracking = String(form.get('tracking') ?? '').trim();
  const order = await db.prepare(`SELECT status,channel,${kindSql} AS delivery_kind,shipping_label,shipping_service,tracking FROM orders o
    WHERE id=? AND needs_review=0 AND checkout IS NOT NULL`).bind(id)
    .first<{ status: string; channel: 'checkout' | 'vitrine'; delivery_kind: Kind; shipping_label: string; shipping_service: number | null; tracking: string | null }>();
  if (!order) throw new CatalogError('O pedido mudou ou está em revisão. Atualize a página.');
  const vitrine = order.channel === 'vitrine';
  const allowed = new Set(nextSteps(order.status, order.delivery_kind).map(([step]) => step));
  if (vitrine && order.status === 'pending') allowed.add('paid');
  if (vitrine && ['pending', 'paid', 'preparing'].includes(order.status)) allowed.add('cancelled');
  if (!vitrine && order.status === 'pending') allowed.clear();
  if (!allowed.has(next)) throw new CatalogError('Confira o status do pedido.');
  const carrier = canIssueLabel(order.shipping_label, order.shipping_service);
  const wantsTracking = next === 'shipped' && order.delivery_kind !== 'local' && order.delivery_kind !== 'pickup' && order.delivery_kind !== 'service';
  if (wantsTracking && (carrier || tracking) && !tracked.test(tracking))
    throw new CatalogError('Informe o código de rastreio (3 a 80 letras ou números).');
  try {
    const result = await db.prepare(`UPDATE orders SET status=?,tracking=CASE WHEN ?<>'' THEN ? ELSE tracking END
      WHERE id=? AND status=? AND needs_review=0 AND checkout IS NOT NULL`)
      .bind(next, wantsTracking ? tracking : '', tracking, id, order.status).run();
    if (!result.meta.changes) throw new CatalogError('O pedido mudou. Atualize a página.');
  } catch (e) {
    if (e instanceof CatalogError) throw e;
    const message = e instanceof Error ? e.message : '';
    if (/CHECK constraint|stock/i.test(message))
      throw new CatalogError('Estoque insuficiente para marcar este pedido como pago. Ajuste o estoque em Vitrine › Estoque.');
    if (message.includes('order_transition')) throw new CatalogError('O pedido mudou. Atualize a página.');
    throw e;
  }
}

export const orderFilters = { ...statusNames, sem_etiqueta: 'Pagos sem etiqueta' } as const;

export type OrderSearch = { q?: string; from?: string; to?: string };
const day = (value = '') => /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
/** Busca por número, nome, e-mail ou telefone e período (data de criação, UTC). */
function searchArgs({ q = '', from = '', to = '' }: OrderSearch) {
  const text = q.trim().slice(0, 100);
  return [text, text, day(from), day(from), day(to), day(to)];
}
const searchSql = `(?='' OR instr(lower(o.number || ' ' || c.name || ' ' || coalesce(c.guest_email,c.email,'') || ' ' || coalesce(c.phone,'')),lower(?))>0)
  AND (?='' OR o.created_at>=?) AND (?='' OR o.created_at<date(?,'+1 day'))`;

/** Quantos pedidos há em cada status, com a mesma busca e período da lista. */
export async function orderCounts(db: D1Database, search: OrderSearch = {}) {
  const rows = (await db.prepare(`SELECT o.status,COUNT(*) AS n FROM orders o JOIN customers c ON c.id=o.customer_id
    WHERE o.checkout IS NOT NULL AND ${searchSql} GROUP BY o.status`).bind(...searchArgs(search)).all<{ status: string; n: number }>()).results;
  const counts: Record<string, number> = {};
  for (const row of rows) counts[row.status] = row.n;
  return counts;
}

export async function adminOrders(db: D1Database, status: string, cursor: string, order = '', search: OrderSearch = {}) {
  const filter = Object.hasOwn(statusNames, status) ? status : '';
  const unlabeled = status === 'sem_etiqueta' ? 1 : 0;
  const result = await db.prepare(`SELECT o.id,o.number,o.status,o.total_cents,o.created_at,o.tracking,
    o.needs_review,o.shipping_label,o.shipping_service,o.delivery_address,o.payment_id,o.payment_provider,o.rowid seq,c.name,
    coalesce(c.guest_email,c.email) AS email,c.phone,o.channel,${kindSql} AS delivery_kind,o.discount_cents,o.coupon_code,o.subscription_id,
    (SELECT sum(i.quantity*i.monthly_cents) FROM order_items i WHERE i.order_id=o.id) AS monthly_cents,
    o.shipping_cents,o.paid_notice_at,o.help_at,
    l.state AS label_state,l.price_cents AS label_price,l.provider_id AS label_id,
    (SELECT json_group_object(n.recipient,n.state) FROM order_notifications n WHERE n.order_id=o.id) notifications,
    (SELECT json_group_array(json_object('name',i.name,'quantity',i.quantity,'sku',i.sku,'note',i.note))
      FROM order_items i WHERE i.order_id=o.id) items
    FROM orders o JOIN customers c ON c.id=o.customer_id LEFT JOIN shipping_labels l ON l.order_id=o.id
    WHERE o.checkout IS NOT NULL AND (?='' OR o.status=?) AND (?=0 OR o.rowid<?) AND (?='' OR o.id=?) AND ${searchSql}
      AND (?=0 OR (o.status IN ('paid','preparing') AND (o.shipping_label IN ('Correios · PAC','Correios · SEDEX') OR o.shipping_service IS NOT NULL) AND COALESCE(o.tracking,'')=''
        AND (l.state IS NULL OR l.state<>'generated')))
    ORDER BY o.rowid DESC LIMIT 31`)
    .bind(filter, filter, Number(cursor) || 0, Number(cursor) || 0, order, order, ...searchArgs(search), unlabeled)
    .all<{
      id: string; number: string; status: keyof typeof statusNames; total_cents: number;
      created_at: string; tracking: string | null; needs_review: number; shipping_label: string; shipping_service: number | null;
      label_state: string | null; label_price: number | null; label_id: string | null;
      delivery_address: string; payment_id: string | null; payment_provider: Provider; seq: number;
      name: string; email: string; phone: string | null; channel: 'checkout' | 'vitrine'; delivery_kind: Kind;
      discount_cents: number; coupon_code: string | null; shipping_cents: number | null;
      paid_notice_at: number | null; help_at: number | null; items: string; notifications: string;
      subscription_id: string | null; monthly_cents: number | null;
    }>();
  return result.results;
}
