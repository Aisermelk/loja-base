import { CatalogError } from '../catalog/input.ts';
import { hashPassword } from '../customer/credentials.ts';
import { AccountError, newPassword } from '../customer/fields.ts';
import { linkEmail, type Mailer } from '../mail.ts';
import { digest, newToken, unix } from './auth.ts';

export const maxAccesses = 10;
export const inviteLifetime = 24 * 3600;
export const resetLifetime = 15 * 60;
export type Access = {
  id: string; label: string; email: string; expires: number | null; created_at: number; last_used: number | null;
  password_at: number | null; invite_expires: number | null; has_password: number;
};
export type Link = { label: string; email: string; link: string; until: number };

export function accesses(db: D1Database) {
  return db
    .prepare(`SELECT id,label,email,expires,created_at,last_used,password_at,invite_expires,
      password_hash IS NOT NULL AS has_password FROM admin_access ORDER BY created_at DESC`)
    .all<Access>()
    .then(r => r.results);
}

/** Expiry of the access itself: a number of days, a date (end of day, Brasília) or none. */
export function expiryFrom(form: FormData, now = unix()) {
  const days = String(form.get('days') ?? '');
  if (days === '' || days === '0') return null;
  if (days === 'date') {
    const date = String(form.get('until') ?? '');
    const time = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date + 'T23:59:59-03:00') / 1000 : NaN;
    if (!Number.isFinite(time) || time <= now) throw new CatalogError('Escolha uma data de validade futura.');
    return Math.floor(time);
  }
  const n = Number(days);
  if (!Number.isSafeInteger(n) || n < 1 || n > 3660) throw new CatalogError('Validade inválida.');
  return now + n * 86400;
}
const linkTo = (origin: string, view: 'convite' | 'redefinir', token: string) =>
  new URL('/admin/?' + new URLSearchParams({ view, t: token }), origin).href;

/** Creates the access and its invite link (24 h, single use). The client creates the password. */
export async function createInvite(db: D1Database, form: FormData, origin: string): Promise<Link> {
  const label = String(form.get('label') ?? '').trim().slice(0, 60) || 'Cliente';
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new CatalogError('Informe um e-mail válido.');
  const expires = expiryFrom(form);
  const token = newToken();
  const now = unix();
  try {
    const result = await db
      .prepare(`INSERT INTO admin_access(id,label,email,credential,invite_hash,invite_expires,expires,created_at)
        SELECT ?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM admin_access) < ?`)
      .bind(crypto.randomUUID(), label, email, newToken(), await digest(token), now + inviteLifetime, expires, now, maxAccesses)
      .run();
    if (!result.meta.changes) throw new CatalogError(`Limite de ${maxAccesses} acessos. Revogue um antes de criar outro.`);
  } catch (e) {
    if (e instanceof Error && e.message.includes('UNIQUE')) throw new CatalogError('Já existe um acesso com esse e-mail. Use "Renovar" nele.');
    throw e;
  }
  return { label, email, link: linkTo(origin, 'convite', token), until: now + inviteLifetime };
}

/**
 * Restores an access (lost password, new person): clears the password, ends the sessions and
 * issues a new 24 h invite for the same e-mail. The validity can be kept or changed.
 */
export async function renewAccess(db: D1Database, id: string, form: FormData, origin: string): Promise<Link> {
  const keep = String(form.get('days') ?? 'keep') === 'keep';
  const expires = keep ? null : expiryFrom(form);
  const token = newToken();
  const now = unix();
  const [, updated] = await db.batch<{ label: string; email: string }>([
    db.prepare('DELETE FROM admin_sessions WHERE credential=(SELECT credential FROM admin_access WHERE id=?)').bind(id),
    db.prepare(`UPDATE admin_access SET password_hash=NULL,credential=?,invite_hash=?,invite_expires=?,
        reset_hash=NULL,reset_expires=NULL,expires=CASE WHEN ? THEN expires ELSE ? END WHERE id=? RETURNING label,email`)
      .bind(newToken(), await digest(token), now + inviteLifetime, keep ? 1 : 0, expires, id),
  ]);
  const row = updated?.results?.[0];
  if (!row) throw new CatalogError('Acesso não encontrado.');
  return { label: row.label, email: row.email, link: linkTo(origin, 'convite', token), until: now + inviteLifetime };
}

/** Revoking deletes the access and ends its open sessions at once. */
export async function revokeAccess(db: D1Database, id: string) {
  await db.batch([
    db.prepare('DELETE FROM admin_sessions WHERE credential=(SELECT credential FROM admin_access WHERE id=?)').bind(id),
    db.prepare('DELETE FROM admin_access WHERE id=?').bind(id),
  ]);
}

const column = { convite: 'invite', redefinir: 'reset' } as const;
export type LinkKind = keyof typeof column;

/** Who a still-valid invite or reset link belongs to. */
export async function linkOwner(db: D1Database, kind: LinkKind, token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const c = column[kind];
  return db
    .prepare(`SELECT label,email FROM admin_access WHERE ${c}_hash=?1 AND ${c}_expires>?2 AND (expires IS NULL OR expires>?2)`)
    .bind(await digest(token), unix())
    .first<{ label: string; email: string }>();
}

/** Uses an invite or reset link once: saves the new password and returns the credential for the session. */
export async function usePasswordLink(db: D1Database, kind: LinkKind, token: string, form: FormData) {
  let password: string;
  try {
    password = newPassword(form);
  } catch (e) {
    throw new CatalogError(e instanceof AccountError ? e.message : 'Confira a senha.');
  }
  if (!/^[a-f0-9]{64}$/.test(token)) throw new CatalogError('Link inválido.');
  const c = column[kind];
  const hash = await digest(token);
  const now = unix();
  const credential = newToken();
  const [, updated] = await db.batch<{ credential: string }>([
    db.prepare(`DELETE FROM admin_sessions WHERE credential=(SELECT credential FROM admin_access WHERE ${c}_hash=?)`).bind(hash),
    db.prepare(`UPDATE admin_access SET password_hash=?1,credential=?2,password_at=?3,invite_hash=NULL,invite_expires=NULL,
        reset_hash=NULL,reset_expires=NULL WHERE ${c}_hash=?4 AND ${c}_expires>?3 AND (expires IS NULL OR expires>?3) RETURNING credential`)
      .bind(hashPassword(password), credential, now, hash),
  ]);
  if (!updated?.results?.[0]) throw new CatalogError('Este link expirou ou já foi usado. Peça um novo link.');
  return credential;
}

/** "Esqueci minha senha" of the panel: sends a 15-minute link by e-mail when the access exists. */
export async function requestAccessReset(db: D1Database, mail: Mailer, email: string, origin: string, storeName: string) {
  const address = email.trim().toLowerCase();
  const token = newToken();
  const hash = await digest(token);
  const now = unix();
  const row = await db
    .prepare(`UPDATE admin_access SET reset_hash=?,reset_expires=? WHERE email=? AND password_hash IS NOT NULL
      AND (expires IS NULL OR expires>?) RETURNING id`)
    .bind(hash, now + resetLifetime, address, now)
    .first<{ id: string }>();
  if (!row) return;
  const link = linkTo(origin, 'redefinir', token);
  try {
    await mail.send({
      to: address,
      subject: 'Nova senha do painel da ' + storeName,
      ...linkEmail('Criar nova senha', `Recebemos um pedido para trocar a senha do painel da ${storeName}. O link vale 15 minutos e funciona uma vez.`,
        'Criar nova senha', link, 'Se você não pediu a troca, ignore este e-mail. Sua senha atual continua valendo.'),
    });
  } catch {
    await db.prepare('UPDATE admin_access SET reset_hash=NULL,reset_expires=NULL WHERE reset_hash=?').bind(hash).run();
    console.error('Falha ao enviar o link de nova senha do painel.');
  }
}
