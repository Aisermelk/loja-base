import type { AstroCookies } from 'astro';
import { timingSafeEqual } from 'node:crypto';
import { verify as verifyPassword } from '../customer/credentials.ts';

const encoder = new TextEncoder();
const ttl = 8 * 3600;
export const unix = () => Math.floor(Date.now() / 1000);
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
export async function digest(value: string) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}
type AdminConfig = Env & { ADMIN_VERIFIER?: string };
export type Role = 'support' | 'client';

/** The support (master) verifier. Without it the panel does not exist. */
export function supportVerifier(env: AdminConfig) {
  const verifier = env.ADMIN_VERIFIER ?? '';
  return /^[a-f0-9]{64}$/.test(verifier) ? verifier : null;
}
/** Only computer-generated keys (32 random bytes) are accepted, never human passwords. */
export async function verifierFor(email: string, key: string) {
  if (email.length > 254 || !/^[\w-]{43}$/.test(key)) return null;
  return digest(email.trim().toLowerCase() + '\0' + key);
}
export const credentialOf = (verifier: string) => digest(verifier);
/** Random 256-bit token (hex) for invite and reset links, and for access credentials. */
export const newToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const same = (a: string, b: string) => timingSafeEqual(encoder.encode(a), encoder.encode(b));

/**
 * Finds who is logging in: the support key (e-mail + generated key) or a client access
 * (e-mail + the password the client created). Client passwords use the light PBKDF2.
 */
export async function identify(db: D1Database, support: string, email: string, secret: string) {
  const address = email.trim().toLowerCase();
  if (address.length > 254 || !secret || secret.length > 128) return null;
  const verifier = await verifierFor(address, secret);
  if (verifier && same(verifier, support)) return { role: 'support' as Role, credential: await credentialOf(verifier) };
  const now = unix();
  const access = await db
    .prepare('SELECT id,password_hash,credential FROM admin_access WHERE email=? AND password_hash IS NOT NULL AND (expires IS NULL OR expires>?)')
    .bind(address, now)
    .first<{ id: string; password_hash: string; credential: string }>();
  // Runs the same work when the e-mail does not exist, so timing does not reveal accesses.
  if (!verifyPassword(secret, access?.password_hash) || !access) return null;
  await db.prepare('UPDATE admin_access SET last_used=? WHERE id=?').bind(now, access.id).run();
  return { role: 'client' as Role, credential: access.credential };
}
export function acceptsRequest(url: URL, request: Request) {
  if (url.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    return false;
  return (
    ['GET', 'HEAD'].includes(request.method) ||
    (request.method === 'POST' && request.headers.get('Origin') === url.origin)
  );
}
export async function allowed(db: D1Database, request: Request) {
  const now = unix();
  const client = await digest(request.headers.get('CF-Connecting-IP') ?? 'local');
  const result = await db.batch<{ attempts: number }>([
    db.prepare('DELETE FROM login_limits WHERE expires <= ?').bind(now),
    db.prepare('DELETE FROM admin_sessions WHERE expires <= ?').bind(now),
    db
      .prepare(
        `INSERT INTO login_limits VALUES (?, 1, ?)
      ON CONFLICT(client) DO UPDATE SET attempts = attempts + 1 RETURNING attempts`,
      )
      .bind(client, now + 600),
  ]);
  return Number(result[2]?.results[0]?.attempts) <= 8;
}

export function session(db: D1Database, cookies: AstroCookies, url: URL, support: string) {
  const secure = url.protocol === 'https:';
  const name = secure ? '__Host-loja_admin' : 'loja_local_admin';
  const token = cookies.get(name)?.value ?? '';
  const options = { path: '/', httpOnly: true, sameSite: 'strict' as const, secure };
  return {
    /** One query: the session must belong to the current support key or to a client access still valid. */
    async role(): Promise<Role | null> {
      if (!/^[a-f0-9]{64}$/.test(token)) return null;
      const now = unix();
      const supportCredential = await credentialOf(support);
      const row = await db
        .prepare(
          `SELECT s.credential FROM admin_sessions s WHERE s.digest=?1 AND s.expires>?2 AND (s.credential=?3
           OR EXISTS (SELECT 1 FROM admin_access a WHERE a.credential=s.credential AND a.password_hash IS NOT NULL
             AND (a.expires IS NULL OR a.expires>?2)))`,
        )
        .bind(await digest(token), now, supportCredential)
        .first<{ credential: string }>();
      if (!row) return null;
      return row.credential === supportCredential ? 'support' : 'client';
    },
    async start(credential: string) {
      const fresh = hex(crypto.getRandomValues(new Uint8Array(32)));
      await db
        .prepare('INSERT INTO admin_sessions VALUES (?, ?, ?)')
        .bind(await digest(fresh), credential, unix() + ttl)
        .run();
      cookies.set(name, fresh, { ...options, maxAge: ttl });
    },
    async end() {
      await db
        .prepare('DELETE FROM admin_sessions WHERE digest=?')
        .bind(await digest(token))
        .run();
      cookies.delete(name, options);
    },
  };
}
