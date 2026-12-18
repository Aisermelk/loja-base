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
  personalization_label: string;
  personalization_max: number;
  personalization_required: number;
};
// "line" identifica a linha da sacola: a variação mais o texto da personalização, se houver.
export type CartItem = Choice & { quantity: number; line: string; personalization: string };
export const maxLines = 50;
export const maxUnits = 999999;
export const maxPersonalization = 120;
// Cookies acima de 4 KB são descartados pelo navegador.
export const maxBagLength = 3800;
export const key = 'loja_bag';
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
type Quantities = Map<string, number>;
const separator = '\n';

export function cleanPersonalization(raw: string) {
  return raw.normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
}
export const lineKey = (id: string, text = '') => (text ? id + separator + text : id);
export function splitLine(line: string) {
  const at = line.indexOf(separator);
  return at < 0 ? { id: line, text: '' } : { id: line.slice(0, at), text: line.slice(at + 1) };
}
export function variantQuantity(bag: Quantities, id: string) {
  let total = 0;
  for (const [line, n] of bag) if (splitLine(line).id === id) total += n;
  return total;
}
// Base64 com "-" e "." no lugar de "+" e "/": nenhum dos dois separa campos da linha.
function encodeText(text: string) {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return 't' + btoa(binary).replaceAll('+', '-').replaceAll('/', '.').replace(/=+$/, '');
}
function decodeText(raw: string) {
  if (!/^t[A-Za-z0-9.-]{1,240}$/.test(raw)) return null;
  try {
    const binary = atob(raw.slice(1).replaceAll('-', '+').replaceAll('.', '/'));
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, char => char.charCodeAt(0)));
    return text && text.length <= maxPersonalization && cleanPersonalization(text) === text ? text : null;
  } catch {
    return null;
  }
}

// No price, private data or authorization is stored in the browser.
export function parseBag(value = ''): Quantities {
  const lines: Quantities = new Map();
  for (const part of value.split('~', maxLines)) {
    const [id, quantity, extra, more] = part.split('_');
    if (!id || !uuid.test(id) || !quantity || !/^[1-9]\d{0,5}$/.test(quantity) || more !== undefined) continue;
    const text = extra === undefined ? '' : decodeText(extra);
    if (text === null) continue;
    lines.set(lineKey(id, text), Number(quantity));
  }
  return lines;
}
export function encodeBag(bag: Quantities) {
  return [...bag].map(([line, n]) => {
    const { id, text } = splitLine(line);
    return id + '_' + n + (text ? '_' + encodeText(text) : '');
  }).join('~');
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
export async function choices(db: D1Database, lines: string[]) {
  const ids = [...new Set(lines.map(line => splitLine(line).id))];
  if (!ids.length) return [];
  const result = await db
    .prepare(
      `SELECT v.id,v.product_id,v.color,v.size,v.stock-v.reserved AS stock,p.name,p.price_cents,
    p.personalization_label,p.personalization_max,p.personalization_required,
    coalesce(p.cover_id,(SELECT media_id FROM product_images WHERE product_id=p.id ORDER BY position LIMIT 1)) cover
    FROM variants v JOIN products p ON p.id=v.product_id
    WHERE p.status='published' AND v.removed_at IS NULL AND v.id IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(ids))
    .all<Choice>();
  return result.results;
}
export function personalizationProblem(choice: Pick<Choice, 'personalization_label' | 'personalization_max' | 'personalization_required'>, text: string) {
  if (!text) return choice.personalization_required === 1;
  return !choice.personalization_label || text.length > choice.personalization_max;
}
export function reconcile(requested: Quantities, options: Choice[]) {
  const current = new Map(options.map((v) => [v.id, v]));
  const used = new Map<string, number>();
  const items: CartItem[] = [];
  const bag: Quantities = new Map();
  let subtotal = 0,
    count = 0,
    adjusted = false;
  for (const [line, n] of requested) {
    const { id, text } = splitLine(line);
    const v = current.get(id);
    const left = v ? v.stock - (used.get(id) ?? 0) : 0;
    if (!v || left < 1 || personalizationProblem(v, text)) {
      adjusted = true;
      continue;
    }
    const quantity = Math.min(n, left);
    if (n !== quantity) adjusted = true;
    used.set(id, (used.get(id) ?? 0) + quantity);
    items.push({ ...v, quantity, line, personalization: text });
    bag.set(line, quantity);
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
  personalization: 'Confira o texto da personalização antes de adicionar a peça.',
  invalid: 'Não foi possível alterar a sacola. Confira os dados e tente novamente.',
  adjusted: 'A disponibilidade mudou. Atualizamos a sacola de acordo com o estoque atual.',
};
// "stock" é o saldo da variação; as outras linhas da mesma variação são descontadas aqui.
export function change(
  bag: Quantities,
  line: string,
  action: string,
  raw: string,
  stock: number,
): keyof typeof messages {
  const { id } = splitLine(line);
  if (!uuid.test(id)) return 'invalid';
  if (action === 'remove') return bag.delete(line) ? 'remove' : 'invalid';
  if (action !== 'add' && action !== 'set') return 'invalid';
  if (!/^[1-9]\d{0,5}$/.test(raw) || (action === 'set' && !bag.has(line))) return 'invalid';
  const current = bag.get(line) ?? 0;
  const n = Number(raw) + (action === 'add' ? current : 0);
  const others = variantQuantity(bag, id) - current;
  if (n + others > stock || n > maxUnits) return 'stock';
  if (!bag.has(line) && bag.size >= maxLines) return 'limit';
  bag.set(line, n);
  if (encodeBag(bag).length > maxBagLength) {
    if (current) bag.set(line, current);
    else bag.delete(line);
    return 'limit';
  }
  return action;
}
