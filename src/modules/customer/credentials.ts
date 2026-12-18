import { randomBytes, createHash, timingSafeEqual, pbkdf2Sync } from 'node:crypto';
import { Buffer } from 'node:buffer';
export const digest = (v: string) => createHash('sha256').update(v).digest('hex');
export const randomCode = () => randomBytes(16).toString('hex').toUpperCase().match(/.{4}/g)!.join('-');
export const codeHash = (v: string) => digest(v.replace(/[-\s]/g, '').toUpperCase());
export const now = () => Math.floor(Date.now() / 1000);
// Sized for the Workers Free plan (10 ms of CPU per request): about 3 ms per password,
// so a password change (verify + hash) still fits. Passwords have at least 12 characters.
// The rounds are stored with each hash, so raising them later keeps old hashes valid.
export const passwordRounds = 20000;
const scheme = 'pbkdf2-sha256';
function derive(password: string, salt: string, rounds: number) {
  return pbkdf2Sync(password, salt, rounds, 32, 'sha256');
}
export function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return [scheme, passwordRounds, salt, derive(password, salt, passwordRounds).toString('hex')].join('$');
}
export function verify(password: string, encoded?: string) {
  const [name, roundsText, salt, hash] = encoded?.split('$') ?? [];
  const rounds = Number(roundsText);
  const valid =
    name === scheme &&
    Number.isSafeInteger(rounds) &&
    rounds >= 1000 &&
    rounds <= 200000 &&
    /^[a-f0-9]{32}$/.test(salt ?? '') &&
    /^[a-f0-9]{64}$/.test(hash ?? '');
  // Unknown e-mails cost the same work, so response time does not reveal accounts.
  const calculated = derive(password, valid ? salt! : '0'.repeat(32), valid ? rounds : passwordRounds);
  return valid && timingSafeEqual(calculated, Buffer.from(hash!, 'hex'));
}
