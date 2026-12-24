import type { AstroCookies } from 'astro';
import { randomBytes } from 'node:crypto';
import { digest, now, hashPassword, verify, needsUpgrade } from './credentials.ts';
import { linkEmail, type Mailer } from '../mail.ts';
import { AccountError, profile, newPassword, emailField } from './fields.ts';
import { mergeBags, parseBag, encodeBag, choices, reconcile, key, writeBag } from '../shop/cart.ts';

export interface Customer {
  id: string;
  name: string;
  email: string;
  phone: string;
  cart: string;
  /** Ids de produto em JSON (favoritos da conta). */
  favorites?: string;
}
type Login = Customer & { password_hash: string };
const sessionLifetime = 7 * 24 * 3600;
const cookieName = (url: URL) => (url.protocol === 'https:' ? '__Host-loja_customer' : 'loja_local_customer');
const flags = (url: URL) => ({
  path: '/',
  httpOnly: true,
  secure: url.protocol === 'https:',
  sameSite: 'lax' as const,
});

export async function customer(db: D1Database, cookies: AstroCookies, url: URL) {
  const token = cookies.get(cookieName(url))?.value;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  return db
    .prepare(
      `SELECT c.id,c.name,c.email,c.phone,c.cart,c.favorites FROM customer_sessions s
    JOIN customers c ON s.customer_id=c.id WHERE s.digest=? AND s.expires>? AND c.guest_email IS NULL`,
    )
    .bind(digest(token), now())
    .first<Customer>();
}

export async function logout(db: D1Database, cookies: AstroCookies, url: URL) {
  const name = cookieName(url);
  await db
    .prepare('DELETE FROM customer_sessions WHERE digest=?')
    .bind(digest(cookies.get(name)?.value ?? ''))
    .run();
  cookies.delete(name, flags(url));
  writeBag(cookies, new Map(), url);
}

export async function throttle(db: D1Database, request: Request, kind: string, email: string) {
  const time = now();
  const hit = db.prepare(`INSERT INTO login_limits VALUES (?,1,?)
    ON CONFLICT(client) DO UPDATE SET attempts=attempts+1 RETURNING attempts`);
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  const counts = await db.batch<{ attempts: number }>([
    db.prepare('DELETE FROM login_limits WHERE expires<=?').bind(time),
    db.prepare('DELETE FROM customer_sessions WHERE expires<=?').bind(time),
    hit.bind(digest('customer-ip:' + ip + ':' + kind), time + 600),
    hit.bind(digest('customer-email:' + email + ':' + kind), time + 600),
  ]);
  return (
    Number(counts[2]?.results[0]?.attempts) <= 30 &&
    Number(counts[3]?.results[0]?.attempts) <= (kind === 'email' ? 3 : 10)
  );
}

export async function signIn(
  db: D1Database,
  cookies: AstroCookies,
  url: URL,
  form: FormData,
  register: boolean,
) {
  const email = emailField(form);
  let record: Login;
  const token = randomBytes(32).toString('hex');
  const batch: D1PreparedStatement[] = [];
  if (register) {
    const personal = profile(form);
    const password_hash = hashPassword(newPassword(form));
    record = { id: crypto.randomUUID(), ...personal, email, password_hash, cart: '' };
    batch.push(
      db
        .prepare(
          `INSERT INTO customers(id,name,email,phone,password_hash)
      VALUES(?,?,?,?,?)`,
        )
        .bind(record.id, record.name, email, record.phone, password_hash),
    );
  } else {
    const found = await db
      .prepare('SELECT id,email,name,phone,cart,password_hash FROM customers WHERE email=? AND guest_email IS NULL')
      .bind(email)
      .first<Login>();
    const password = String(form.get('password') ?? '');
    if (password.length > 128 || !verify(password, found?.password_hash) || !found)
      throw new AccountError('E-mail ou senha incorretos.');
    record = found;
    if (needsUpgrade(found.password_hash)) {
      // Converts the old, heavy hash once. It runs first in the batch so the cart and
      // session steps below check against the new hash.
      const upgraded = hashPassword(password);
      batch.push(
        db.prepare('UPDATE customers SET password_hash=? WHERE id=? AND password_hash=?').bind(upgraded, found.id, found.password_hash),
      );
      record = { ...found, password_hash: upgraded };
    }
  }
  const guest = parseBag(cookies.get(key)?.value);
  const merged = mergeBags(parseBag(record.cart), guest);
  const available = reconcile(merged.bag, await choices(db, [...merged.bag.keys()]));
  const next = encodeBag(available.bag);
  // A concurrent password or cart edit must not be overwritten during login.
  batch.push(
    db
      .prepare(`UPDATE customers SET cart=? WHERE id=? AND cart=? AND password_hash=?`)
      .bind(next, record.id, record.cart, record.password_hash),
  );
  batch.push(
    db
      .prepare(
        `INSERT INTO customer_sessions(digest,customer_id,expires)
    SELECT ?,id,? FROM customers WHERE id=? AND password_hash=? AND cart=?`,
      )
      .bind(digest(token), now() + sessionLifetime, record.id, record.password_hash, next),
  );
  try {
    const result = await db.batch(batch);
    if (!result.at(-1)?.meta.changes)
      throw new AccountError('Sua conta foi atualizada. Entre novamente.');
  } catch (err) {
    if (err instanceof Error && err.message.includes('UNIQUE constraint failed: customers.email'))
      throw new AccountError('Não foi possível criar a conta. Confira o e-mail ou tente entrar.');
    throw err;
  }
  cookies.set(cookieName(url), token, { ...flags(url), maxAge: sessionLifetime });
  writeBag(cookies, new Map(), url);
  const { id, name, phone } = record;
  return {
    account: { id, name, phone, email, cart: next },
    adjusted: merged.limited || available.adjusted,
  };
}

export const resetMailLifetime = 15 * 60;
export const resetLinkLifetime = 24 * 3600;
const resetLink = (origin: string, token: string) => new URL('/conta/?' + new URLSearchParams({ aba: 'redefinir', t: token }), origin).href;
async function issueReset(db: D1Database, where: string, value: string, lifetime: number) {
  const token = randomBytes(32).toString('hex');
  const row = await db
    .prepare(`UPDATE customers SET reset_hash=?,reset_expires=? WHERE ${where} AND guest_email IS NULL RETURNING email,name`)
    .bind(digest(token), now() + lifetime, value)
    .first<{ email: string; name: string }>();
  return row ? { ...row, token } : null;
}

/** "Esqueci minha senha": e-mails a 15-minute, single-use link when the account exists. */
export async function sendReset(db: D1Database, mail: Mailer, email: string, origin: string, storeName: string) {
  const issued = await issueReset(db, 'email=?', email, resetMailLifetime);
  if (!issued) return;
  try {
    await mail.send({
      to: issued.email,
      subject: 'Crie uma nova senha na ' + storeName,
      ...linkEmail('Criar nova senha', `Olá, ${issued.name}. Recebemos um pedido para trocar a senha da sua conta na ${storeName}. O link vale 15 minutos e funciona uma vez.`,
        'Criar nova senha', resetLink(origin, issued.token), 'Se você não pediu a troca, ignore este e-mail. Sua senha atual continua valendo.'),
    });
  } catch {
    await db.prepare('UPDATE customers SET reset_hash=NULL,reset_expires=NULL WHERE reset_hash=?').bind(digest(issued.token)).run();
    console.error('Falha ao enviar o link de nova senha.');
  }
}

/** For the store panel: a 24-hour, single-use link to send to the customer (e.g. by WhatsApp). */
export async function adminResetLink(db: D1Database, customerId: string, origin: string) {
  const issued = await issueReset(db, 'id=?', customerId, resetLinkLifetime);
  return issued ? { name: issued.name, email: issued.email, link: resetLink(origin, issued.token) } : null;
}

export async function resetOwner(db: D1Database, token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  return db
    .prepare('SELECT email FROM customers WHERE reset_hash=? AND reset_expires>? AND guest_email IS NULL')
    .bind(digest(token), now())
    .first<string>('email')
    .then(email => email ?? null);
}

/** Uses a reset link once. Changing the password ends every session (trigger invalidate_sessions). */
export async function resetPassword(db: D1Database, token: string, form: FormData) {
  const password = newPassword(form);
  if (!/^[a-f0-9]{64}$/.test(token)) throw new AccountError('Link inválido. Peça um novo.');
  const result = await db
    .prepare(`UPDATE customers SET password_hash=?,reset_hash=NULL,reset_expires=NULL
     WHERE reset_hash=? AND reset_expires>? AND guest_email IS NULL`)
    .bind(hashPassword(password), digest(token), now())
    .run();
  if (!result.meta.changes) throw new AccountError('Este link expirou ou já foi usado. Peça um novo.');
}
export async function changePassword(db: D1Database, id: string, form: FormData) {
  const hash = await db
    .prepare('SELECT password_hash FROM customers WHERE id=?')
    .bind(id)
    .first<string>('password_hash');
  const password = String(form.get('current') ?? '');
  if (!hash || password.length > 128 || !verify(password, hash))
    throw new AccountError('A senha atual está incorreta.');
  const result = await db
    .prepare(
      `UPDATE customers SET password_hash=?,reset_hash=NULL,reset_expires=NULL
    WHERE id=? AND password_hash=?`,
    )
    .bind(hashPassword(newPassword(form)), id, hash)
    .run();
  if (!result.meta.changes) throw new AccountError('Entre novamente para alterar sua senha.');
}
