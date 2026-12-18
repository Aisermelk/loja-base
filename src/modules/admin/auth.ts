import type { AstroCookies } from 'astro';
import { timingSafeEqual } from 'node:crypto';

const encoder = new TextEncoder();
const ttl = 8 * 3600;
const unix = () => Math.floor(Date.now() / 1000);
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
export async function digest(value: string) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}
type AdminConfig = Env & {
  ADMIN_VERIFIER?: string;
  ADMIN_CLIENT_VERIFIER?: string;
  ADMIN_CLIENT_EXPIRES?: string;
};

export function configured(env: AdminConfig) {
  const support = env.ADMIN_VERIFIER ?? '';
  const client = env.ADMIN_CLIENT_VERIFIER ?? '';
  const expiry = Number(env.ADMIN_CLIENT_EXPIRES ?? '0');
  const verifiers = [support];
  if (!env.ADMIN_CLIENT_EXPIRES || (Number.isSafeInteger(expiry) && expiry > unix())) verifiers.push(client);
  return verifiers.filter(verifier => /^[a-f0-9]{64}$/.test(verifier));
}
export async function matches(email: string, key: string, verifiers: string[]) {
  // Only computer-generated keys (32 random bytes) are supported, never human passwords.
  if (email.length > 254 || !/^[\w-]{43}$/.test(key)) return null;
  const candidate = encoder.encode(await digest(email.trim().toLowerCase() + '\0' + key));
  let matched: string | null = null;
  for (const verifier of verifiers) {
    if (timingSafeEqual(candidate, encoder.encode(verifier))) matched = verifier;
  }
  return matched;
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

export function session(db: D1Database, cookies: AstroCookies, url: URL, verifiers: string[]) {
  const secure = url.protocol === 'https:';
  const name = secure ? '__Host-loja_admin' : 'loja_local_admin';
  const token = cookies.get(name)?.value ?? '';
  const options = { path: '/', httpOnly: true, sameSite: 'strict' as const, secure };
  return {
    async active() {
      if (!/^[a-f0-9]{64}$/.test(token)) return false;
      const credentials = await Promise.all(verifiers.map(digest));
      const row = await db
        .prepare('SELECT 1 FROM admin_sessions WHERE digest=? AND credential IN (SELECT value FROM json_each(?)) AND expires>?')
        .bind(await digest(token), JSON.stringify(credentials), unix())
        .first();
      return !!row;
    },
    async start(verifier: string) {
      const fresh = hex(crypto.getRandomValues(new Uint8Array(32)));
      await db
        .prepare('INSERT INTO admin_sessions VALUES (?, ?, ?)')
        .bind(await digest(fresh), await digest(verifier), unix() + ttl)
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
