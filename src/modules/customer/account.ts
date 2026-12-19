import { addressFields, AccountError, field } from './fields.ts';

export type Address = ReturnType<typeof addressFields> & { id: string; is_default: number };
export const statusNames = {
  pending: 'Aguardando pagamento',
  paid: 'Pago',
  preparing: 'Em preparação',
  shipped: 'Enviado',
  delivered: 'Entregue',
  cancelled: 'Cancelado',
  refunded: 'Reembolsado',
};
type Order = {
  id: string;
  number: string;
  created_at: string;
  total_cents: number;
  checkout: string | null;
  status: keyof typeof statusNames;
};
type Line = {
  order_id: string;
  name: string;
  quantity: number;
  color: string;
  size: string;
  price_cents: number;
  note: string;
};
export async function orders(db: D1Database, owner: string) {
  const [list, lines] = await Promise.all([
    db
      .prepare(
        'SELECT id,number,status,created_at,total_cents,checkout FROM orders WHERE customer_id=? ORDER BY created_at DESC, rowid DESC',
      )
      .bind(owner)
      .all<Order>(),
    db
      .prepare(
        'SELECT i.* FROM order_items i JOIN orders o ON i.order_id=o.id WHERE o.customer_id=? ORDER BY i.id',
      )
      .bind(owner)
      .all<Line>(),
  ]);
  const grouped = new Map<string, Line[]>();
  for (const line of lines.results) {
    if (!grouped.has(line.order_id)) grouped.set(line.order_id, []);
    grouped.get(line.order_id)!.push(line);
  }
  return list.results.map((o) => ({ ...o, items: grouped.get(o.id) ?? [] }));
}
export async function addresses(db: D1Database, owner: string) {
  return (
    await db
      .prepare('SELECT * FROM addresses WHERE customer_id=? ORDER BY is_default DESC,rowid DESC')
      .bind(owner)
      .all<Address>()
  ).results;
}
export async function changeAddress(db: D1Database, owner: string, form: FormData, action: string, postalOptional = false) {
  const id = field(form, 'id', 36, false);
  const missing = () => new AccountError('Endereço indisponível. Atualize a página.');
  if (action === 'delete') {
    const result = await db
      .prepare('DELETE FROM addresses WHERE id=? AND customer_id=?')
      .bind(id, owner)
      .run();
    if (!result.meta.changes) throw missing();
    return;
  }
  if (action === 'default') {
    const result = await db.batch([
      db
        .prepare(
          'UPDATE addresses SET is_default=0 WHERE customer_id=? AND is_default=1 AND EXISTS (SELECT 1 FROM addresses WHERE id=? AND customer_id=?)',
        )
        .bind(owner, id, owner),
      db.prepare('UPDATE addresses SET is_default=1 WHERE id=? AND customer_id=?').bind(id, owner),
    ]);
    if (!result[1]?.meta.changes) throw missing();
    return;
  }
  if (action !== 'save') throw missing();
  const a = addressFields(form, postalOptional);
  const data = [a.recipient, a.postal_code, a.street, a.number, a.extra, a.district, a.city, a.state];
  if (id) {
    const result = await db
      .prepare(
        `UPDATE addresses SET recipient=?, postal_code=?, street=?, number=?, extra=?, district=?, city=?, state=?
      WHERE id=? AND customer_id=?`,
      )
      .bind(...data, id, owner)
      .run();
    if (!result.meta.changes) throw missing();
    return id;
  }
  const created = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO addresses(id,customer_id,recipient,postal_code,street,number,extra,district,city,state,is_default)
    VALUES (?,?,?,?,?,?,?,?,?,?,NOT EXISTS(SELECT 1 FROM addresses WHERE customer_id=?))`,
    )
    .bind(created, owner, ...data, owner)
    .run();
  return created;
}
