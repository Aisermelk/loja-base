import { randomBytes, createHash, timingSafeEqual, pbkdf2Sync, scryptSync } from 'node:crypto';
import { Buffer } from 'node:buffer';
export const digest = (v: string) => createHash('sha256').update(v).digest('hex');
export const now = () => Math.floor(Date.now() / 1000);
// Sized for the Workers Free plan (10 ms of CPU per request): about 3 ms per password,
// so a password change (verify + hash) still fits. Passwords have at least 12 characters.
// The rounds are stored with each hash, so raising them later keeps old hashes valid.
export const passwordRounds = 20000;
const scheme = 'pbkdf2-sha256';
function derive(password: string, salt: string, rounds: number) {
  return pbkdf2Sync(password, salt, rounds, 32, 'sha256');
}
// Senhas antigas (scrypt-v1, das primeiras lojas, ~170 ms) ainda são aceitas e trocadas
// pelo formato leve no próximo login da cliente.
const legacy = (password: string, salt: string) => scryptSync(password, salt, 32, { N: 16384, r: 8, p: 5 });
/** True when the stored hash is the old, heavy format and should be replaced after a successful login. */
export const needsUpgrade = (encoded?: string) => !!encoded?.startsWith('scrypt-v1$');
export function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return [scheme, passwordRounds, salt, derive(password, salt, passwordRounds).toString('hex')].join('$');
}
export function verify(password: string, encoded?: string) {
  const parts = encoded?.split('$') ?? [];
  if (parts[0] === 'scrypt-v1') {
    const [, oldSalt, oldHash] = parts;
    return /^[a-f0-9]{64}$/.test(oldHash ?? '') && timingSafeEqual(legacy(password, oldSalt ?? ''), Buffer.from(oldHash!, 'hex'));
  }
  const [name, roundsText, salt, hash] = parts;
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
