import { randomBytes, createHash, timingSafeEqual, scryptSync } from 'node:crypto';
import { Buffer } from 'node:buffer';
export const digest = (v: string) => createHash('sha256').update(v).digest('hex');
export const randomCode = () => randomBytes(16).toString('hex').toUpperCase().match(/.{4}/g)!.join('-');
export const codeHash = (v: string) => digest(v.replace(/[-\s]/g, '').toUpperCase());
export const now = () => Math.floor(Date.now() / 1000);
function derive(password: string, salt: string) {
  return scryptSync(password, salt, 32, { N: 16384, r: 8, p: 5 });
}
export function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return ['scrypt-v1', salt, derive(password, salt).toString('hex')].join('$');
}
export function verify(password: string, encoded?: string) {
  const [scheme, salt, hash] = encoded?.split('$') ?? [];
  const calculated = derive(password, salt ?? '0'.repeat(32));
  return (
    scheme === 'scrypt-v1' &&
    !!hash &&
    /^[a-f0-9]{64}$/.test(hash) &&
    timingSafeEqual(calculated, Buffer.from(hash, 'hex'))
  );
}
