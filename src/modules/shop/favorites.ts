// Favoritos (coração): no aparelho ficam num cookie; com login (plano Loja), na conta.
// Ao entrar, o que estava no aparelho passa para a conta.
import type { AstroCookies } from 'astro';
import type { Customer } from '../customer/auth';

export const favoritesCookie = 'favoritos';
export const maxFavorites = 60;
const validId = /^[A-Za-z0-9-]{1,64}$/;

export function parseFavorites(raw: string | null | undefined): string[] {
  if (!raw) return [];
  let list: unknown;
  try { list = raw.startsWith('[') ? JSON.parse(raw) : raw.split('.'); } catch { return []; }
  if (!Array.isArray(list)) return [];
  return [...new Set(list.filter((id): id is string => typeof id === 'string' && validId.test(id)))].slice(0, maxFavorites);
}

const cookieOptions = (url: URL) => ({
  path: '/', httpOnly: true, sameSite: 'lax' as const, secure: url.protocol === 'https:', maxAge: 60 * 60 * 24 * 365,
});

function writeDevice(cookies: AstroCookies, url: URL, ids: string[]) {
  if (ids.length) cookies.set(favoritesCookie, ids.join('.'), cookieOptions(url));
  else cookies.delete(favoritesCookie, { path: '/' });
}

/** Lista atual. Com login, junta o que estava no aparelho à conta (uma vez) e limpa o cookie. */
export async function readFavorites(db: D1Database, cookies: AstroCookies, url: URL, customer?: Customer | null) {
  const device = parseFavorites(cookies.get(favoritesCookie)?.value);
  if (!customer) return device;
  const account = parseFavorites(customer.favorites);
  if (!device.length) return account;
  const merged = [...new Set([...account, ...device])].slice(0, maxFavorites);
  await db.prepare('UPDATE customers SET favorites=? WHERE id=?').bind(JSON.stringify(merged), customer.id).run();
  customer.favorites = JSON.stringify(merged);
  writeDevice(cookies, url, []);
  return merged;
}

/** Liga ou desliga o coração de um produto publicado. */
export async function toggleFavorite(db: D1Database, cookies: AstroCookies, url: URL, customer: Customer | null | undefined, id: string, wanted?: boolean) {
  if (!validId.test(id)) return null;
  const list = await readFavorites(db, cookies, url, customer);
  const on = wanted ?? !list.includes(id);
  if (on && !list.includes(id)) {
    const exists = await db.prepare("SELECT 1 FROM products WHERE id=? AND status='published' AND deleted_at IS NULL").bind(id).first();
    if (!exists) return null;
  }
  const next = on ? [id, ...list.filter(item => item !== id)].slice(0, maxFavorites) : list.filter(item => item !== id);
  if (customer) {
    await db.prepare('UPDATE customers SET favorites=? WHERE id=?').bind(JSON.stringify(next), customer.id).run();
    customer.favorites = JSON.stringify(next);
  } else writeDevice(cookies, url, next);
  return { on, count: next.length };
}
