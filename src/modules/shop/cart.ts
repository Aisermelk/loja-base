import type { Customer } from '../customer/auth.ts';
import type { AstroCookies } from 'astro';

export type Choice = {
  id: string;
  product_id: string;
  name: string;
  cover: string | null;
  price_cents: number;
  color: string;
  size: string;
  stock: number;
};
export type CartItem = Choice & { quantity: number };
export const maxLines = 50;
export const maxUnits = 999999;
export const key = 'loja_bag';
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
type Quantities = Map<string, number>;

// No price, private data or authorization is stored in the browser.
export function parseBag(value = ''): Quantities {
  const lines: Quantities = new Map();
  for (const part of value.split('~', maxLines)) {
    const [id, quantity, extra] = part.split('_');
    if (id && uuid.test(id) && quantity && /^[1-9]\d{0,5}$/.test(quantity) && extra === undefined)
      lines.set(id, Number(quantity));
  }
  return lines;
}
export function encodeBag(bag: Quantities) {
  return [...bag].map(([id, n]) => id + '_' + n).join('~');
}
export function writeBag(cookies: AstroCookies, bag: Quantities, url: URL) {
  const options = {
    path: '/',
    httpOnly: true,
    secure: url.protocol === 'https:',
    sameSite: 'lax' as const,
  };
  if (!bag.size) cookies.delete(key, options);
  else cookies.set(key, encodeBag(bag), { ...options, maxAge: 60 * 60 * 24 * 30 });
}
export async function choices(db: D1Database, ids: string[]) {
  if (!ids.length) return [];
  const result = await db
    .prepare(
      `SELECT v.id,v.product_id,v.color,v.size,v.stock-v.reserved AS stock,p.name,p.price_cents,
    coalesce(p.cover_id,(SELECT media_id FROM product_images WHERE product_id=p.id ORDER BY position LIMIT 1)) cover
    FROM variants v JOIN products p ON p.id=v.product_id
    WHERE p.status='published' AND v.removed_at IS NULL AND v.id IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(ids))
    .all<Choice>();
  return result.results;
}
export function reconcile(requested: Quantities, options: Choice[]) {
  const current = new Map(options.map((v) => [v.id, v]));
  const items: CartItem[] = [];
  const bag: Quantities = new Map();
  let subtotal = 0,
    count = 0,
    adjusted = false;
  for (const [id, n] of requested) {
    const v = current.get(id);
    if (!v || v.stock < 1) {
      adjusted = true;
      continue;
    }
    const quantity = Math.min(n, v.stock);
    if (n !== quantity) adjusted = true;
    items.push({ ...v, quantity });
    bag.set(id, quantity);
    count += quantity;
    subtotal += quantity * v.price_cents;
  }
  return { bag, items, subtotal, count, adjusted };
}
export function mergeBags(saved: Quantities, guest: Quantities) {
  const bag = new Map(saved);
  let limited = false;
  for (const [id, n] of guest) {
    if (!bag.has(id) && bag.size >= maxLines) {
      limited = true;
      continue;
    }
    bag.set(id, n + (bag.get(id) ?? 0));
  }
  return { bag, limited };
}
export async function saveCart(
  db: D1Database,
  cookies: AstroCookies,
  url: URL,
  bag: Quantities,
  user?: Customer | null,
) {
  if (!user) {
    writeBag(cookies, bag, url);
    return true;
  }
  const next = encodeBag(bag);
  const change = await db
    .prepare('UPDATE customers SET cart=? WHERE id=? AND cart=?')
    .bind(next, user.id, user.cart)
    .run();
  return !!change.meta.changes;
}
export async function readCart(db: D1Database, cookies: AstroCookies, user?: Customer | null) {
  const bag = parseBag(user?.cart ?? cookies.get(key)?.value);
  return reconcile(bag, await choices(db, [...bag.keys()]));
}
export type Cart = Awaited<ReturnType<typeof readCart>>;

export const messages = {
  conflict: 'A sacola mudou em outro dispositivo. Confira os itens e tente novamente.',
  merged: 'Sua sacola foi atualizada com os itens disponíveis. Confira as quantidades.',
  add: 'Produto adicionado à sacola.',
  remove: 'Produto removido da sacola.',
  set: 'Quantidade atualizada.',
  stock: 'A quantidade solicitada não está disponível. Confira o saldo da peça.',
  limit: 'Sua sacola atingiu o limite de 50 variações diferentes.',
  invalid: 'Não foi possível alterar a sacola. Confira os dados e tente novamente.',
  adjusted: 'A disponibilidade mudou. Atualizamos a sacola de acordo com o estoque atual.',
};
export function change(
  bag: Quantities,
  id: string,
  action: string,
  raw: string,
  stock: number,
): keyof typeof messages {
  if (!uuid.test(id)) return 'invalid';
  if (action === 'remove') return bag.delete(id) ? 'remove' : 'invalid';
  if (action !== 'add' && action !== 'set') return 'invalid';
  if (!/^[1-9]\d{0,5}$/.test(raw) || (action === 'set' && !bag.has(id))) return 'invalid';
  const n = Number(raw) + (action === 'add' ? (bag.get(id) ?? 0) : 0);
  if (n > stock || n > maxUnits) return 'stock';
  if (!bag.has(id) && bag.size >= maxLines) return 'limit';
  bag.set(id, n);
  return action;
}
