import type { AstroCookies } from 'astro';
import { randomBytes } from 'node:crypto';
import type { Customer } from '../customer/auth.ts';
import { digest, now } from '../customer/credentials.ts';

const lifetime = 30 * 24 * 3600;
const cookieName = (url: URL) => url.protocol === 'https:' ? '__Host-loja_guest' : 'loja_local_guest';

export async function guestCustomer(db: D1Database, cookies: AstroCookies, url: URL) {
  const token = cookies.get(cookieName(url))?.value;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  return db.prepare(`SELECT c.id,c.name,c.guest_email AS email,c.phone,c.cart
    FROM customer_sessions s JOIN customers c ON c.id=s.customer_id
    WHERE s.digest=? AND s.expires>? AND c.guest_email IS NOT NULL`).bind(digest(token), now()).first<Customer>();
}

export async function createGuest(db: D1Database, cookies: AstroCookies, url: URL, name: string, email: string, phone = '') {
  const id = crypto.randomUUID();
  const token = randomBytes(32).toString('hex');
  await db.batch([
    db.prepare(`INSERT INTO customers(id,name,email,phone,password_hash,guest_email)
      VALUES(?,?,?,?,'',?)`).bind(id, name, id + '@guest.invalid', phone, email),
    db.prepare('INSERT INTO customer_sessions(digest,customer_id,expires) VALUES(?,?,?)')
      .bind(digest(token), id, now() + lifetime),
  ]);
  cookies.set(cookieName(url), token, {
    path: '/', httpOnly: true, secure: url.protocol === 'https:', sameSite: 'lax', maxAge: lifetime,
  });
  return { id, name, email, phone, cart: '' };
}

/** Na vitrine, quem compra sem conta pode corrigir nome, WhatsApp e e-mail a cada pedido. */
export async function updateGuest(db: D1Database, id: string, name: string, email: string, phone: string) {
  await db.prepare('UPDATE customers SET name=?,guest_email=?,phone=? WHERE id=? AND guest_email IS NOT NULL')
    .bind(name, email, phone, id).run();
}
