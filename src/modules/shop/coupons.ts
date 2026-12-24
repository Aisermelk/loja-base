import type { AstroCookies } from 'astro';
import { CatalogError, priceInCents } from '../catalog/input.ts';
import { value } from '../admin/settings.ts';

// Cupons (Extras › Cupons). Com código, o comprador digita no carrinho; automático aparece sozinho.
// Um cupom por pedido: vale o que der mais desconto. O servidor confere tudo de novo ao criar o pedido.
export type Coupon = {
  id: string; code: string | null; label: string; kind: 'percent' | 'fixed'; amount: number; min_cents: number;
  max_uses: number | null; used: number; reserved: number; expires_on: string | null; active: number;
  min_items: number; scope: string | null; tiers: string | null;
};
/** Faixa do "Preço por quantidade": qty peças por price centavos. */
export type Tier = { qty: number; price: number };
/** Linha da sacola que o cupom olha: produto, preço unitário e quantidade. */
export type Line = { product_id: string; price_cents: number; quantity: number };
type CartLike = { subtotal: number; items?: Line[] };
export type AppliedCoupon = { id: string; code: string | null; label: string; discount_cents: number };
export const couponCookie = 'loja_cupom';
const codePattern = /^[A-Za-z0-9_-]{3,30}$/;

/** Data de hoje no horário de Brasília (a validade vale até o fim do dia). */
export function today(time = Date.now()) {
  return new Date(time - 3 * 3600 * 1000).toISOString().slice(0, 10);
}

export function tiersOf(coupon: Pick<Coupon, 'tiers'>): Tier[] | null {
  if (!coupon.tiers) return null;
  try {
    const list = (JSON.parse(coupon.tiers) as Tier[]).filter(t => Number.isInteger(t.qty) && t.qty > 0 && Number.isInteger(t.price) && t.price > 0);
    return list.length ? list.sort((a, b) => a.qty - b.qty) : null;
  } catch { return null; }
}

// Acima disso as peças seguem com preço cheio (mantém o cálculo leve).
const maxBundleUnits = 300;

/**
 * Preço por quantidade: as peças mais caras entram nas faixas (é o que mais economiza para o comprador),
 * combinando faixas quando couber (7 peças = 4 + 3). Devolve o desconto em centavos.
 */
export function bundleDiscount(prices: number[], tiers: Tier[]) {
  const units = [...prices].sort((a, b) => b - a).slice(0, maxBundleUnits);
  const best = [0];
  let sum = 0;
  for (let i = 1; i <= units.length; i++) {
    sum += units[i - 1]!;
    let cost = best[i - 1]! + units[i - 1]!;
    for (const tier of tiers) if (tier.qty <= i) cost = Math.min(cost, best[i - tier.qty]! + tier.price);
    best.push(cost);
  }
  return Math.max(0, sum - best[units.length]!);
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
const pieces = (count: number) => count + (count === 1 ? ' peça' : ' peças');

/** As linhas que valem para o cupom: todas, ou só as da categoria (e subcategorias) ou da tag escolhida. */
async function eligibleLines(db: D1Database, coupon: Coupon, lines: Line[]) {
  if (!coupon.scope) return lines;
  if (!lines.length) return [];
  const [kind, id] = [coupon.scope.slice(0, coupon.scope.indexOf(':')), coupon.scope.slice(coupon.scope.indexOf(':') + 1)];
  const ids = JSON.stringify([...new Set(lines.map(line => line.product_id))]);
  const sql = kind === 'tag'
    ? 'SELECT product_id AS id FROM product_tags WHERE tag_id=? AND product_id IN (SELECT value FROM json_each(?))'
    : `SELECT id FROM products WHERE id IN (SELECT value FROM json_each(?2))
       AND (category_id=?1 OR category_id IN (SELECT id FROM categories WHERE parent_id=?1))`;
  const rows = (await db.prepare(sql).bind(id, ids).all<{ id: string }>()).results;
  const allowed = new Set(rows.map(row => row.id));
  return lines.filter(line => allowed.has(line.product_id));
}

/** Desconto do cupom para a sacola e quantas peças ainda faltam (0 quando já vale). */
async function evaluate(db: D1Database, coupon: Coupon, cart: CartLike) {
  const lines = await eligibleLines(db, coupon, cart.items ?? []);
  const units = lines.reduce((total, line) => total + line.quantity, 0);
  const tiers = tiersOf(coupon);
  const needed = Math.max(coupon.min_items, tiers?.[0]?.qty ?? 0);
  if (units < needed) return { discount: 0, missing: needed - units, needed };
  if (tiers) return { discount: bundleDiscount(lines.flatMap(line => Array(Math.min(line.quantity, maxBundleUnits)).fill(line.price_cents)), tiers), missing: 0, needed };
  const base = coupon.scope ? lines.reduce((total, line) => total + line.quantity * line.price_cents, 0) : cart.subtotal;
  return { discount: couponDiscount(coupon, base), missing: 0, needed };
}
const applied = (coupon: Coupon, discount: number): AppliedCoupon =>
  ({ id: coupon.id, code: coupon.code, label: coupon.label, discount_cents: discount });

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
export async function cartCoupon(db: D1Database, code: string, cartOrSubtotal: number | CartLike) {
  const cart: CartLike = typeof cartOrSubtotal === 'number' ? { subtotal: cartOrSubtotal } : cartOrSubtotal;
  const subtotal = cart.subtotal;
  const date = today();
  const rows = (await db.prepare(`SELECT * FROM coupons WHERE active=1 AND (code IS NULL OR code=?)
    AND (expires_on IS NULL OR expires_on>=?) ORDER BY created_at`).bind(code || null, date).all<Coupon>()).results;
  const automatic = rows.filter(row => row.code === null);
  let best: AppliedCoupon | null = null;
  let nudge = '';
  let closest = Infinity;
  let fewest = Infinity;
  for (const coupon of automatic) {
    if (coupon.max_uses !== null && coupon.used + coupon.reserved >= coupon.max_uses) continue;
    if (subtotal < coupon.min_cents) {
      if (fewest === Infinity && coupon.min_cents - subtotal < closest) {
        closest = coupon.min_cents - subtotal;
        nudge = 'Faltam ' + brl(closest) + ' para ganhar ' + describe(coupon) + '.';
      }
      continue;
    }
    const { discount, missing } = await evaluate(db, coupon, cart);
    if (missing) {
      // Falta de peças tem prioridade no aviso: é o que a promoção por quantidade pede.
      if (missing < fewest) { fewest = missing; nudge = 'Falta' + (missing > 1 ? 'm ' : ' ') + pieces(missing) + ' para a promoção ' + coupon.label + '.'; }
      continue;
    }
    if (!discount) continue;
    const candidate = applied(coupon, discount);
    if (!best || candidate.discount_cents > best.discount_cents) best = candidate;
  }
  let message = '';
  let accepted = false;
  if (code) {
    const typed = rows.find(row => row.code !== null) ??
      await db.prepare('SELECT * FROM coupons WHERE code=?').bind(code).first<Coupon>();
    let problem = typed ? couponProblem(typed, subtotal, date) : 'Cupom não encontrado. Confira o código.';
    const result = typed && !problem ? await evaluate(db, typed, cart) : null;
    if (result?.missing) problem = 'Este cupom vale a partir de ' + pieces(result.needed) + (typed!.scope ? ' da promoção.' : '.');
    else if (result && !result.discount) problem = 'Este cupom não vale para as peças da sacola.';
    if (typed && result && !problem) {
      const candidate = applied(typed, result.discount);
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

export function describe(coupon: Pick<Coupon, 'kind' | 'amount' | 'label'> & Partial<Pick<Coupon, 'tiers' | 'min_items'>>) {
  const tiers = tiersOf({ tiers: coupon.tiers ?? null });
  if (tiers) return tiers.map(tier => tier.qty + ' por ' + brl(tier.price)).join(' · ');
  return (coupon.kind === 'percent' ? coupon.amount + '% de desconto' : brl(coupon.amount) + ' de desconto')
    + (coupon.min_items ? ' a partir de ' + pieces(coupon.min_items) : '');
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
  const chosen = value(form, 'kind');
  const tiers = chosen === 'tiers' ? readTiers(form) : null;
  const kind = chosen === 'fixed' || tiers ? 'fixed' : 'percent';
  const rawAmount = value(form, 'amount');
  // No preço por quantidade, amount guarda o preço da menor faixa (a tabela pede um valor positivo).
  const amount = tiers ? tiers[0]!.price : kind === 'percent' ? Number(rawAmount) : rawAmount ? priceInCents(rawAmount) : 0;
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
  const rawItems = value(form, 'min_items');
  const minItems = tiers ? tiers[0]!.qty : rawItems ? Number(rawItems) : 0;
  if (!Number.isInteger(minItems) || minItems < 0 || minItems > 999) throw new CatalogError('Informe o mínimo de peças de 1 a 999, ou deixe vazio.');
  const scope = await readScope(db, value(form, 'scope'));
  const tiersJson = tiers ? JSON.stringify(tiers) : null;
  try {
    if (id) {
      const result = await db.prepare(`UPDATE coupons SET code=?,label=?,kind=?,amount=?,min_cents=?,max_uses=?,expires_on=?,active=?,
        min_items=?,scope=?,tiers=? WHERE id=? AND (? IS NULL OR used+reserved<=?)`)
        .bind(code, label, kind, amount, min, maxUses, expires, active, minItems, scope, tiersJson, id, maxUses, maxUses).run();
      if (!result.meta.changes) throw new CatalogError('A quantidade liberada não pode ser menor que os usos já feitos.');
    } else {
      await db.prepare(`INSERT INTO coupons(id,code,label,kind,amount,min_cents,max_uses,expires_on,active,min_items,scope,tiers)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(), code, label, kind, amount, min, maxUses, expires, active, minItems, scope, tiersJson).run();
    }
  } catch (error) {
    if (error instanceof Error && /UNIQUE/.test(error.message)) throw new CatalogError('Já existe um cupom com o código ' + code + '.');
    throw error;
  }
}

/** Faixas do "Preço por quantidade": até 3 linhas de peças + preço; a primeira é obrigatória. */
function readTiers(form: FormData): Tier[] {
  const tiers: Tier[] = [];
  for (const n of [1, 2, 3]) {
    const qty = value(form, 'tier_qty_' + n), price = value(form, 'tier_price_' + n);
    if (!qty && !price) continue;
    const count = Number(qty);
    if (!Number.isInteger(count) || count < 2 || count > 99) throw new CatalogError('Em cada faixa, use de 2 a 99 peças.');
    if (!price) throw new CatalogError('Informe o preço da faixa de ' + count + ' peças.');
    tiers.push({ qty: count, price: priceInCents(price) });
  }
  if (!tiers.length) throw new CatalogError('Informe pelo menos uma faixa, como 3 peças por R$ 180,00.');
  tiers.sort((a, b) => a.qty - b.qty);
  if (new Set(tiers.map(tier => tier.qty)).size !== tiers.length) throw new CatalogError('Use quantidades diferentes em cada faixa.');
  return tiers;
}

/** "Vale para": vazio (toda a loja), category:<id> ou tag:<id> que existam. */
async function readScope(db: D1Database, raw: string) {
  if (!raw) return null;
  const [kind, id] = [raw.slice(0, raw.indexOf(':')), raw.slice(raw.indexOf(':') + 1)];
  const table = kind === 'category' ? 'categories' : kind === 'tag' ? 'tags' : '';
  if (!table || !id || !await db.prepare('SELECT 1 FROM ' + table + ' WHERE id=?').bind(id).first())
    throw new CatalogError('Escolha uma categoria ou tag disponível em "Vale para".');
  return kind + ':' + id;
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
