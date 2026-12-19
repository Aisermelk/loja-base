import type { AstroCookies } from 'astro';
import { CatalogError, priceInCents } from '../catalog/input.ts';
import { value } from '../admin/settings.ts';

// Cupons (Extras › Cupons). Com código, o comprador digita no carrinho; automático aparece sozinho.
// Um cupom por pedido: vale o que der mais desconto. O servidor confere tudo de novo ao criar o pedido.
export type Coupon = {
  id: string; code: string | null; label: string; kind: 'percent' | 'fixed'; amount: number; min_cents: number;
  max_uses: number | null; used: number; reserved: number; expires_on: string | null; active: number;
};
export type AppliedCoupon = { id: string; code: string | null; label: string; discount_cents: number };
export const couponCookie = 'loja_cupom';
const codePattern = /^[A-Za-z0-9_-]{3,30}$/;

/** Data de hoje no horário de Brasília (a validade vale até o fim do dia). */
export function today(time = Date.now()) {
  return new Date(time - 3 * 3600 * 1000).toISOString().slice(0, 10);
}

export function couponDiscount(coupon: Pick<Coupon, 'kind' | 'amount'>, subtotal: number) {
  if (subtotal <= 0) return 0;
  return coupon.kind === 'percent' ? Math.floor(subtotal * coupon.amount / 100) : Math.min(coupon.amount, subtotal);
}

export function couponProblem(coupon: Coupon, subtotal: number, date = today()) {
  if (!coupon.active) return 'Este cupom está indisponível no momento.';
  if (coupon.expires_on && coupon.expires_on < date) return 'Este cupom expirou.';
  if (coupon.max_uses !== null && coupon.used + coupon.reserved >= coupon.max_uses) return 'Este cupom esgotou.';
  if (subtotal < coupon.min_cents) return 'Compra mínima de ' + brl(coupon.min_cents) + ' para usar este cupom.';
  return '';
}

const brl = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const applied = (coupon: Coupon, subtotal: number): AppliedCoupon =>
  ({ id: coupon.id, code: coupon.code, label: coupon.label, discount_cents: couponDiscount(coupon, subtotal) });

export function cleanCode(raw: string) {
  const code = raw.trim().toUpperCase();
  return codePattern.test(code) ? code : '';
}

export function readCouponCode(cookies: AstroCookies) {
  return cleanCode(cookies.get(couponCookie)?.value ?? '');
}

export function writeCouponCode(cookies: AstroCookies, url: URL, code: string) {
  const options = { path: '/', httpOnly: true, secure: url.protocol === 'https:', sameSite: 'lax' as const };
  if (!code) cookies.delete(couponCookie, options);
  else cookies.set(couponCookie, code, { ...options, maxAge: 60 * 60 * 24 * 7 });
}

/**
 * O desconto do carrinho: o melhor entre o cupom digitado e os automáticos.
 * message explica o que aconteceu com o código; nudge mostra quanto falta para um automático.
 */
export async function cartCoupon(db: D1Database, code: string, subtotal: number) {
  const date = today();
  const rows = (await db.prepare(`SELECT * FROM coupons WHERE active=1 AND (code IS NULL OR code=?)
    AND (expires_on IS NULL OR expires_on>=?) ORDER BY created_at`).bind(code || null, date).all<Coupon>()).results;
  const automatic = rows.filter(row => row.code === null);
  let best: AppliedCoupon | null = null;
  let nudge = '';
  let closest = Infinity;
  for (const coupon of automatic) {
    if (coupon.max_uses !== null && coupon.used + coupon.reserved >= coupon.max_uses) continue;
    if (subtotal < coupon.min_cents) {
      if (coupon.min_cents - subtotal < closest) {
        closest = coupon.min_cents - subtotal;
        nudge = 'Faltam ' + brl(closest) + ' para ganhar ' + describe(coupon) + '.';
      }
      continue;
    }
    const candidate = applied(coupon, subtotal);
    if (!best || candidate.discount_cents > best.discount_cents) best = candidate;
  }
  let message = '';
  let accepted = false;
  if (code) {
    const typed = rows.find(row => row.code !== null) ??
      await db.prepare('SELECT * FROM coupons WHERE code=?').bind(code).first<Coupon>();
    const problem = typed ? couponProblem(typed, subtotal, date) : 'Cupom não encontrado. Confira o código.';
    if (typed && !problem) {
      const candidate = applied(typed, subtotal);
      if (best && best.discount_cents > candidate.discount_cents) {
        message = 'O cupom ' + code + ' dá menos desconto que a promoção ' + best.label + '. Mantivemos a promoção.';
      } else {
        if (best) message = 'O cupom ' + code + ' substituiu a promoção ' + best.label + '.';
        best = candidate;
        accepted = true;
      }
    } else message = problem;
  }
  return { coupon: best, message, nudge, accepted };
}

export function describe(coupon: Pick<Coupon, 'kind' | 'amount' | 'label'>) {
  return (coupon.kind === 'percent' ? coupon.amount + '% de desconto' : brl(coupon.amount) + ' de desconto');
}

export async function coupons(db: D1Database) {
  return (await db.prepare('SELECT * FROM coupons ORDER BY active DESC, created_at DESC').all<Coupon>()).results;
}

export async function saveCoupon(db: D1Database, form: FormData) {
  const id = value(form, 'coupon_id');
  const automatic = value(form, 'type') === 'auto';
  const code = automatic ? null : cleanCode(value(form, 'code'));
  if (!automatic && !code) throw new CatalogError('Use de 3 a 30 letras, números, hífen ou sublinhado no código.');
  const label = value(form, 'label') || code || '';
  if (!label || label.length > 60) throw new CatalogError('Informe o nome da promoção (até 60 caracteres).');
  const kind = value(form, 'kind') === 'fixed' ? 'fixed' : 'percent';
  const rawAmount = value(form, 'amount');
  const amount = kind === 'percent' ? Number(rawAmount) : rawAmount ? priceInCents(rawAmount) : 0;
  if (kind === 'percent' && (!Number.isInteger(amount) || amount < 1 || amount > 100))
    throw new CatalogError('Informe um desconto de 1% a 100%.');
  if (kind === 'fixed' && !amount) throw new CatalogError('Informe o valor do desconto.');
  const min = value(form, 'min') ? priceInCents(value(form, 'min')) : 0;
  const rawUses = value(form, 'max_uses');
  const maxUses = rawUses ? Number(rawUses) : null;
  if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 999999))
    throw new CatalogError('Informe a quantidade de usos de 1 a 999999, ou deixe vazio para ilimitado.');
  const expires = value(form, 'expires_on') || null;
  if (expires && (!/^\d{4}-\d{2}-\d{2}$/.test(expires) || new Date(expires + 'T00:00:00Z').toISOString().slice(0, 10) !== expires))
    throw new CatalogError('Confira a data de validade.');
  const active = form.get('active') === '1' ? 1 : 0;
  try {
    if (id) {
      const result = await db.prepare(`UPDATE coupons SET code=?,label=?,kind=?,amount=?,min_cents=?,max_uses=?,expires_on=?,active=?
        WHERE id=? AND (? IS NULL OR used+reserved<=?)`)
        .bind(code, label, kind, amount, min, maxUses, expires, active, id, maxUses, maxUses).run();
      if (!result.meta.changes) throw new CatalogError('A quantidade liberada não pode ser menor que os usos já feitos.');
    } else {
      await db.prepare(`INSERT INTO coupons(id,code,label,kind,amount,min_cents,max_uses,expires_on,active)
        VALUES(?,?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(), code, label, kind, amount, min, maxUses, expires, active).run();
    }
  } catch (error) {
    if (error instanceof Error && /UNIQUE/.test(error.message)) throw new CatalogError('Já existe um cupom com o código ' + code + '.');
    throw error;
  }
}

export async function toggleCoupon(db: D1Database, form: FormData) {
  await db.prepare('UPDATE coupons SET active=1-active WHERE id=?').bind(value(form, 'coupon_id')).run();
}

/** Cupom já usado em pedido não é apagado (o histórico depende dele): a loja pausa. */
export async function removeCoupon(db: D1Database, form: FormData) {
  const id = value(form, 'coupon_id');
  const result = await db.prepare(`DELETE FROM coupons WHERE id=? AND used=0 AND reserved=0
    AND NOT EXISTS (SELECT 1 FROM orders WHERE coupon_id=?)`).bind(id, id).run();
  if (!result.meta.changes) throw new CatalogError('Este cupom já foi usado em pedidos. Pause-o em vez de excluir.');
}
