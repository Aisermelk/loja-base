import { CatalogError } from '../catalog/input';
import { statusNames } from '../customer/account';

const actions = { preparing: 'paid', shipped: 'preparing', delivered: 'shipped' } as const;
export async function updateOrder(db: D1Database, form: FormData) {
  const id = String(form.get('order') ?? '');
  const next = String(form.get('status') ?? '') as keyof typeof actions;
  const tracking = String(form.get('tracking') ?? '').trim();
  if (!Object.hasOwn(actions, next) || (next === 'shipped' && !/^[a-z0-9 -]{3,80}$/i.test(tracking)))
    throw new CatalogError('Confira o status e o código de rastreio.');
  const result = await db.prepare(`UPDATE orders SET status=?,tracking=CASE WHEN ?='shipped' THEN ? ELSE tracking END
    WHERE id=? AND status=? AND needs_review=0 AND checkout IS NOT NULL`)
    .bind(next, next, tracking, id, actions[next]).run();
  if (!result.meta.changes) throw new CatalogError('O pedido mudou ou está em revisão. Atualize a página.');
}

export async function adminOrders(db: D1Database, status: string, cursor: string, order = '') {
  const filter = Object.hasOwn(statusNames, status) ? status : '';
  const result = await db.prepare(`SELECT o.id,o.number,o.status,o.total_cents,o.created_at,o.tracking,
    o.needs_review,o.shipping_label,o.delivery_address,o.payment_id,o.payment_provider,o.rowid seq,c.name,coalesce(c.guest_email,c.email) AS email,
    l.state AS label_state,l.price_cents AS label_price,l.provider_id AS label_id,
    (SELECT json_group_object(n.recipient,n.state) FROM order_notifications n WHERE n.order_id=o.id) notifications,
    (SELECT json_group_array(json_object('name',i.name,'quantity',i.quantity,'sku',i.sku,'personalization',i.personalization))
      FROM order_items i WHERE i.order_id=o.id) items
    FROM orders o JOIN customers c ON c.id=o.customer_id LEFT JOIN shipping_labels l ON l.order_id=o.id
    WHERE o.checkout IS NOT NULL AND (?='' OR o.status=?) AND (?=0 OR o.rowid<?) AND (?='' OR o.id=?)
    ORDER BY o.rowid DESC LIMIT 31`)
    .bind(filter, filter, Number(cursor) || 0, Number(cursor) || 0, order, order)
    .all<{
      id: string; number: string; status: keyof typeof statusNames; total_cents: number;
      created_at: string; tracking: string | null; needs_review: number; shipping_label: string;
      label_state: string | null; label_price: number | null; label_id: string | null;
      delivery_address: string; payment_id: string | null; payment_provider: 'infinitepay' | 'mercado_pago'; seq: number; name: string; email: string; items: string; notifications: string;
    }>();
  return result.results;
}
