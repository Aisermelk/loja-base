import type { AstroCookies } from 'astro';
import { randomBytes } from 'node:crypto';
import { digest, now, hashPassword, verify, randomCode, codeHash } from './credentials.ts';
import { AccountError, profile, newPassword, emailField, field } from './fields.ts';
import { mergeBags, parseBag, encodeBag, choices, reconcile, key, writeBag } from '../shop/cart.ts';

export interface Customer {
  id: string;
  name: string;
  email: string;
  phone: string;
  cart: string;
}
type Login = Customer & { password_hash: string };
type Mail = { EMAIL?: Pick<SendEmail, 'send'>; MAIL_FROM?: string };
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
      `SELECT c.id,c.name,c.email,c.phone,c.cart FROM customer_sessions s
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
  let code = '';
  const token = randomBytes(32).toString('hex');
  const batch: D1PreparedStatement[] = [];
  if (register) {
    const personal = profile(form);
    const password_hash = hashPassword(newPassword(form));
    code = randomCode();
    record = { id: crypto.randomUUID(), ...personal, email, password_hash, cart: '' };
    batch.push(
      db
        .prepare(
          `INSERT INTO customers(id,name,email,phone,password_hash,recovery_hash)
      VALUES(?,?,?,?,?,?)`,
        )
        .bind(record.id, record.name, email, record.phone, password_hash, codeHash(code)),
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
    code,
    adjusted: merged.limited || available.adjusted,
  };
}

export function mailEnabled(mail: Mail) {
  return !!(mail.EMAIL && mail.MAIL_FROM);
}
export async function sendReset(db: D1Database, mail: Mail, email: string) {
  if (!mail.EMAIL || !mail.MAIL_FROM) return;
  const code = randomCode(),
    hash = codeHash(code);
  const result = await db
    .prepare('UPDATE customers SET reset_hash=?,reset_expires=? WHERE email=? AND guest_email IS NULL')
    .bind(hash, now() + 900, email)
    .run();
  if (!result.meta.changes) return;
  try {
    await mail.EMAIL.send({
      from: mail.MAIL_FROM,
      to: email,
      subject: 'Recuperação de senha da sua conta',
      text:
        'Digite este código na página de recuperação de senha em até 15 minutos.\n\n' +
        code +
        '\n\nSe você não solicitou a troca, ignore esta mensagem. Não compartilhe o código.',
    });
  } catch {
    await db
      .prepare('UPDATE customers SET reset_hash=NULL,reset_expires=NULL WHERE reset_hash=?')
      .bind(hash)
      .run();
    console.error('Falha ao enviar o código de recuperação.');
  }
}
export async function recover(db: D1Database, form: FormData) {
  const email = emailField(form);
  const hash = codeHash(field(form, 'code', 80));
  const next = randomCode();
  const result = await db
    .prepare(
      `UPDATE customers SET password_hash=?,recovery_hash=?,reset_hash=NULL,reset_expires=NULL
     WHERE email=? AND guest_email IS NULL AND (recovery_hash=? OR (reset_hash=? AND reset_expires>?))`,
    )
    .bind(hashPassword(newPassword(form)), codeHash(next), email, hash, hash, now())
    .run();
  if (!result.meta.changes)
    throw new AccountError('E-mail ou código inválido. Confira se o código ainda está válido.');
  return next;
}
export async function changePassword(db: D1Database, id: string, form: FormData) {
  const hash = await db
    .prepare('SELECT password_hash FROM customers WHERE id=?')
    .bind(id)
    .first<string>('password_hash');
  const password = String(form.get('current') ?? '');
  if (!hash || password.length > 128 || !verify(password, hash))
    throw new AccountError('A senha atual está incorreta.');
  const code = randomCode();
  const result = await db
    .prepare(
      `UPDATE customers SET password_hash=?,recovery_hash=?,reset_hash=NULL,reset_expires=NULL
    WHERE id=? AND password_hash=?`,
    )
    .bind(hashPassword(newPassword(form)), codeHash(code), id, hash)
    .run();
  if (!result.meta.changes) throw new AccountError('Entre novamente para alterar sua senha.');
  return code;
}
