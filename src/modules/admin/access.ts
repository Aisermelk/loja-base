import { CatalogError } from '../catalog/input.ts';
import { credentialOf, newKey, unix, verifierFor } from './auth.ts';

export const maxAccesses = 10;
export type Access = { id: string; label: string; email: string; expires: number | null; created_at: number; last_used: number | null };

export function accesses(db: D1Database) {
  return db
    .prepare('SELECT id,label,email,expires,created_at,last_used FROM admin_access ORDER BY created_at DESC')
    .all<Access>()
    .then(r => r.results);
}

/** Expiry from the form: a number of days, or a date (end of that day, Brasília time). */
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

/** Creates a client access and returns its key. The key is shown once and never stored. */
export async function createAccess(db: D1Database, form: FormData) {
  const label = String(form.get('label') ?? '').trim().slice(0, 60) || 'Cliente';
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new CatalogError('Informe um e-mail válido.');
  const expires = expiryFrom(form);
  const key = newKey();
  const credential = await credentialOf((await verifierFor(email, key))!);
  const result = await db
    .prepare(
      `INSERT INTO admin_access(id,label,email,credential,expires,created_at)
       SELECT ?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM admin_access) < ?`,
    )
    .bind(crypto.randomUUID(), label, email, credential, expires, unix(), maxAccesses)
    .run();
  if (!result.meta.changes) throw new CatalogError(`Limite de ${maxAccesses} acessos. Revogue um antes de criar outro.`);
  return { label, email, key, expires };
}

/** Revoking deletes the access and ends its open sessions at once. */
export async function revokeAccess(db: D1Database, id: string) {
  await db.batch([
    db.prepare('DELETE FROM admin_sessions WHERE credential=(SELECT credential FROM admin_access WHERE id=?)').bind(id),
    db.prepare('DELETE FROM admin_access WHERE id=?').bind(id),
  ]);
}
