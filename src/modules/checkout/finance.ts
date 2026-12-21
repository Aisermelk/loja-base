export const paymentLabels = {
  pending: 'Pendente',
  received: 'Confirmado',
  refunded: 'Estornado',
  cancelled: 'Cancelado',
  review: 'Em revisão',
} as const;

type PaymentStatus = keyof typeof paymentLabels;
const paymentStatus = `CASE
  WHEN o.status='refunded' THEN 'refunded'
  WHEN o.needs_review=1 THEN 'review'
  WHEN o.status IN ('paid','preparing','shipped','delivered') THEN 'received'
  WHEN o.status='cancelled' THEN 'cancelled'
  ELSE 'pending' END`;

function dateFilter(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : '';
}

export async function finance(db: D1Database, params: URLSearchParams) {
  const requestedStatus = params.get('status') ?? '';
  const status = Object.hasOwn(paymentLabels, requestedStatus) ? requestedStatus : '';
  const from = dateFilter(params.get('de'));
  const to = dateFilter(params.get('ate'));
  const order = (params.get('pedido') ?? '').slice(0, 36);
  const cursor = Number(params.get('antes'));
  const before = Number.isSafeInteger(cursor) && cursor > 0 ? cursor : 0;
  const source = `WITH payments AS (
    SELECT o.id,o.number,o.total_cents,o.created_at,o.payment_provider,o.payment_id,o.channel,o.rowid AS seq,
    ${paymentStatus} AS payment_status
    FROM orders o WHERE o.checkout IS NOT NULL
      AND (?='' OR o.created_at >= ?) AND (?='' OR o.created_at < date(?, '+1 day'))
      AND (?='' OR o.id=?)
  )`;
  const filters = [from, from, to, to, order, order];
  const [totals, records, costs] = await db.batch([
    db.prepare(source + ` SELECT payment_status, SUM(total_cents) AS cents, COUNT(*) AS count
      FROM payments GROUP BY payment_status`).bind(...filters),
    db.prepare(source + ` SELECT * FROM payments
      WHERE (?='' OR payment_status=?) AND (?=0 OR seq<?)
      ORDER BY seq DESC LIMIT 31`).bind(...filters, status, status, before, before),
    // Custo dos pedidos confirmados, gravado no momento da compra; pedidos com item sem custo são contados à parte.
    db.prepare(source + ` SELECT COALESCE(SUM(i.quantity * i.cost_cents), 0) AS cents,
      COUNT(DISTINCT CASE WHEN i.cost_cents IS NULL THEN p.id END) AS missing
      FROM payments p JOIN order_items i ON i.order_id=p.id WHERE p.payment_status='received'`).bind(...filters),
  ]);
  const cost = (costs?.results?.[0] ?? { cents: 0, missing: 0 }) as { cents: number; missing: number };
  return {
    from, to, status, order, cost,
    totals: (totals?.results ?? []) as { payment_status: PaymentStatus; cents: number; count: number }[],
    rows: (records?.results ?? []) as {
      id: string; number: string; total_cents: number; created_at: string; payment_status: PaymentStatus;
      payment_provider: string; payment_id: string | null; channel: string; seq: number;
    }[],
  };
}
