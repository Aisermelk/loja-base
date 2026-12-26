import { priceFilter } from './blocks.ts';
import { branchProducts } from './demo.ts';
import { store } from '../../config/store.ts';

const currency = new Intl.NumberFormat(store.locale, { style: 'currency', currency: store.currency });
export const money = (cents: number) => currency.format(cents / 100);
/** "+ R$ 119,00/mês" (mensalidade informativa de serviços) ou vazio. */
export const perMonth = (cents: number | null | undefined) => cents ? '+ ' + money(cents) + '/mês' : '';
/** Preço do cartão: com preços diferentes por variação, mostra "a partir de" o menor. */
export function cardPrice(p: Pick<Card, 'price_cents' | 'card_variant_min' | 'card_variant_max' | 'card_monthly'>) {
  const min = p.card_variant_min ?? p.price_cents;
  const max = p.card_variant_max ?? p.price_cents;
  return { cents: min, from: max > min, monthly: perMonth(p.card_monthly) };
}
export const photo = (id: string, size?: 'sm') => '/fotos/' + id + (size ? '?t=' + size : '');
// Miniatura (até 800 px) e foto completa (até 1800 px): o navegador escolhe a que precisa.
export const photoSet = (id: string) => photo(id, 'sm') + ' 800w, ' + photo(id) + ' 1800w';
export const detail = (id: string) => '/produto/' + id + '/';
const order = ['PP', 'P', 'M', 'G', 'GG', 'XG', 'XGG', 'XXG', 'EG', 'EGG'];
/** Texto da variação: cor, tamanho e tipo preenchidos; a cor some quando o produto tem uma cor só e usa Tipo. */
export function variantText(v: { color: string; size: string; kind?: string | null; one_color?: number | boolean | null }) {
  return [v.kind && v.one_color ? '' : v.color, v.size, v.kind ?? ''].filter(Boolean).join(' · ');
}

export function sizeOrder(a: string, b: string) {
  const first = order.indexOf(a),
    second = order.indexOf(b);
  return (
    (first < 0 ? 100 : first) - (second < 0 ? 100 : second) ||
    a.localeCompare(b, store.locale, { numeric: true })
  );
}

export type Card = {
  id: string;
  name: string;
  price_cents: number;
  compare_at_cents: number | null;
  is_featured: number;
  shopee_url: string | null;
  cover: string | null;
  second: string | null;
  available: number;
  material?: string;
  brand?: string | null;
  /** Tags marcadas como etiqueta, separadas por "|" (até duas, na ordem das tags). */
  badges?: string | null;
  /** Ficha técnica (JSON) e tamanhos com estoque, separados por vírgula: usados pelos modelos Eletro e Moda no cartão. */
  specs?: string | null; card_sizes?: string | null;
  /** Preço por variação: menor preço efetivo, maior preço efetivo e menor mensalidade (null = não tem). */
  card_variant_min?: number | null; card_variant_max?: number | null; card_monthly?: number | null;
};
export type Option = { id: string; color: string; size: string; kind: string; stock: number; price_cents: number; compare_at_cents: number | null; monthly_cents: number };
export const cardPhotos = `coalesce(p.cover_id, (SELECT media_id FROM product_images WHERE product_id=p.id ORDER BY position LIMIT 1)) cover,
 (SELECT media_id FROM product_images WHERE product_id=p.id AND position=CASE WHEN p.cover_id IS NULL THEN 1 ELSE 0 END) second`;

// Material e etiquetas (tags com "Mostrar como etiqueta") que aparecem no cartão.
export const cardExtras = `p.material, p.brand, p.specs,
  (SELECT group_concat(DISTINCT v.size) FROM variants v WHERE v.product_id=p.id AND v.removed_at IS NULL AND v.stock>v.reserved) AS card_sizes, (SELECT group_concat(name, '|') FROM (SELECT t.name FROM product_tags pt JOIN tags t ON t.id=pt.tag_id
  WHERE pt.product_id=p.id AND t.badge=1 ORDER BY t.position ASC NULLS LAST, t.name COLLATE NOCASE LIMIT 2)) AS badges,
  (SELECT MIN(coalesce(v.price_cents,p.price_cents)) FROM variants v WHERE v.product_id=p.id AND v.removed_at IS NULL) AS card_variant_min,
  (SELECT MAX(coalesce(v.price_cents,p.price_cents)) FROM variants v WHERE v.product_id=p.id AND v.removed_at IS NULL) AS card_variant_max,
  coalesce((SELECT MIN(v.monthly_cents) FROM variants v WHERE v.product_id=p.id AND v.removed_at IS NULL), p.monthly_cents) AS card_monthly`;

/** branch: só na loja de demonstração, os produtos do ramo do modelo (veja demo.ts). */
export async function collection(db: D1Database, params: URLSearchParams, branch?: string | null) {
  const q = (params.get('q') ?? '').trim().slice(0, 100);
  const size = (params.get('tamanho') ?? '').slice(0, 16);
  const color = (params.get('cor') ?? '').slice(0, 40);
  const sort = params.get('ordem');
  const categorySlug = (params.get('categoria') ?? '').slice(0,60);
  const tag = (params.get('tag') ?? '').slice(0,60);
  const price = priceFilter(params.get('preco'));
  const section = params.get('vitrine');
  const category = section === 'ofertas' || section === 'destaques' ? section : '';
  const ordering = {
    menor: 'p.price_cents ASC, ',
    maior: 'p.price_cents DESC, ',
    recentes: '',
  };
  const sortPrefix = sort && Object.hasOwn(ordering, sort)
    ? ordering[sort as keyof typeof ordering]
    : 'p.collection_position ASC NULLS LAST, ';
  const where = ["p.status='published'", "p.deleted_at IS NULL" + branchProducts(branch)];
  if (category === 'ofertas') where.push('p.compare_at_cents IS NOT NULL');
  if (category === 'destaques') where.push(highlighted);
  const args: (string | number)[] = [];
  if (price) {
    where.push('p.price_cents >= ?' + (price.max !== null ? ' AND p.price_cents <= ?' : ''));
    args.push(price.min, ...(price.max !== null ? [price.max] : []));
  }
  if (categorySlug) {
    where.push(`EXISTS (SELECT 1 FROM categories c LEFT JOIN categories child ON child.id=p.category_id
      WHERE c.slug=? AND (c.id=p.category_id OR c.id=child.parent_id))`);
    args.push(categorySlug);
  }
  if (tag) {
    where.push('EXISTS (SELECT 1 FROM product_tags pt JOIN tags t ON t.id=pt.tag_id WHERE pt.product_id=p.id AND t.slug=?)');
    args.push(tag);
  }
  if (q) {
    where.push(`(instr(lower(p.name || ' ' || coalesce(p.brand, '') || ' ' || p.description),lower(?)) > 0 OR EXISTS (
      SELECT 1 FROM product_tags pt JOIN tags t ON t.id=pt.tag_id WHERE pt.product_id=p.id AND instr(lower(t.name),lower(?))>0
    ))`);
    args.push(q,q);
  }
  if (size || color) {
    where.push(`EXISTS (SELECT 1 FROM variants v WHERE v.product_id=p.id AND v.removed_at IS NULL AND v.stock>v.reserved
      ${size ? 'AND v.size=?' : ''} ${color ? 'AND v.color=?' : ''})`);
    if (size) args.push(size);
    if (color) args.push(color);
  }
  const sql = ' FROM products p WHERE ' + where.join(' AND ');
  const [total, opts] = await Promise.all([
    db
      .prepare('SELECT COUNT(*)' + sql)
      .bind(...args)
      .first<number>('COUNT(*)'),
    db
      .prepare(
        `SELECT DISTINCT v.color,v.size FROM variants v JOIN products p ON p.id=v.product_id
      WHERE p.status='published' AND v.removed_at IS NULL AND v.stock>v.reserved`,
      )
      .all<{ color: string; size: string }>(),
  ]);
  const limit = 12;
  const pages = Math.max(1, Math.ceil((total ?? 0) / limit));
  const page = Math.max(1, Math.min(pages, Math.trunc(Number(params.get('pagina')) || 1)));
  const items = await db
    .prepare(
      `SELECT p.id,p.name,p.price_cents,p.compare_at_cents,p.shopee_url,${highlighted} AS is_featured,${cardPhotos},${cardExtras},
      EXISTS(SELECT 1 FROM variants v WHERE v.product_id=p.id AND v.removed_at IS NULL AND v.stock>v.reserved) available
      ${sql} ORDER BY ${sortPrefix}p.created_at DESC,p.rowid DESC LIMIT ? OFFSET ?`,
    )
    .bind(...args, limit, (page - 1) * limit)
    .all<Card>();
  return {
    items: items.results,
    total: total ?? 0,
    page,
    pages,
    q,
    size,
    color,
    sort,
    category,
    categorySlug,
    tag,
    price,
    sizes: [...new Set(opts.results.map((v) => v.size))].sort(sizeOrder),
    colors: [...new Set(opts.results.map((v) => v.color))].sort((a, b) =>
      a.localeCompare(b, store.locale),
    ),
  };
}

export type Offer = Pick<Card, 'id' | 'name' | 'price_cents' | 'compare_at_cents' | 'cover'>;
export const inStock = 'EXISTS(SELECT 1 FROM variants v WHERE v.product_id=p.id AND v.removed_at IS NULL AND v.stock>v.reserved)';
const highlighted = 'EXISTS(SELECT 1 FROM storefront_highlights h WHERE h.product_id=p.id)';
const onOffer = 'p.compare_at_cents > p.price_cents';

export async function showcaseOffers(db: D1Database, branch?: string | null) {
  return (await db.prepare(`SELECT p.id,p.name,p.price_cents,p.compare_at_cents,
    coalesce(p.cover_id, (SELECT media_id FROM product_images WHERE product_id=p.id ORDER BY position LIMIT 1)) AS cover
    FROM products p WHERE p.status='published' AND ${onOffer} AND ${inStock}${branchProducts(branch)}
    ORDER BY ${highlighted} DESC,p.created_at DESC,p.rowid DESC LIMIT 4`).all<Offer>()).results;
}

export async function showcaseAvailability(db: D1Database, branch?: string | null) {
  const row = await db.prepare(`SELECT
    EXISTS(SELECT 1 FROM storefront_highlights h LEFT JOIN products p ON p.id=h.product_id
      WHERE h.image_id IS NULL AND p.status='published' AND p.deleted_at IS NULL${branchProducts(branch)}) AS highlights,
    EXISTS(SELECT 1 FROM products p WHERE p.status='published' AND ${onOffer} AND ${inStock}${branchProducts(branch)}) AS offers`)
    .first<{ highlights: number; offers: number }>();
  return { highlights: !!row?.highlights, offers: !!row?.offers };
}

export async function product(db: D1Database, id: string) {
  const item = await db
    .prepare(
      `SELECT id,name,description,material,brand,seo_title,seo_description,video_id,price_cents,compare_at_cents,cover_id,shopee_url,
      summary,specs,sizes,sizes_image_id,care,returns,category_id,monthly_cents,no_delivery FROM products
    WHERE id=? AND status='published'`,
    )
    .bind(id)
    .first<{
      id: string;
      name: string;
      description: string;
      material: string;
      brand: string | null;
      seo_title: string;
      seo_description: string;
      video_id: string | null;
      price_cents: number;
      compare_at_cents: number | null;
      cover_id: string | null;
      shopee_url: string | null;
      summary: string; specs: string | null; sizes: string; sizes_image_id: string | null; care: string; returns: string;
      category_id: string | null;
      monthly_cents: number | null;
      no_delivery: number;
    }>();
  if (!item) return null;
  const [options, extra, terms, storeReturns] = await Promise.all([
    db
      .prepare(`SELECT id,color,size,kind,stock-reserved AS stock,coalesce(price_cents,?) AS price_cents,
        CASE WHEN price_cents IS NULL THEN ? ELSE compare_at_cents END AS compare_at_cents,
        coalesce(monthly_cents,?,0) AS monthly_cents FROM variants WHERE product_id=? AND removed_at IS NULL ORDER BY color,rowid`)
      .bind(item.price_cents, item.compare_at_cents, item.monthly_cents, id)
      .all<Option>(),
    db
      .prepare('SELECT media_id FROM product_images WHERE product_id=? ORDER BY position')
      .bind(id)
      .all<{ media_id: string }>(),
    db.prepare(`SELECT name,slug FROM tags WHERE id IN
      (SELECT tag_id FROM product_tags WHERE product_id=?) ORDER BY name`)
      .bind(id).all<{name:string;slug:string}>(),
    // Trocas e garantia: o texto do produto ou, se vazio, o padrão da loja.
    item.returns ? null : db.prepare("SELECT value FROM integration_settings WHERE name='product_returns'").first<string>('value'),
  ]);
  return {
    ...item,
    returns: item.returns || storeReturns || '',
    tags: terms.results,
    // Com Tipo, as opções seguem a ordem de cadastro (a primeira é a principal); só com tamanho, a ordem de vestuário.
    options: options.results.some(o => o.kind) ? options.results : options.results.sort((a, b) => sizeOrder(a.size, b.size)),
    images: [...(item.cover_id ? [item.cover_id] : []), ...extra.results.map((m) => m.media_id)],
  };
}

/** Cartões de uma lista de produtos (favoritos), na ordem da lista; só os publicados. */
export async function cardsByIds(db: D1Database, ids: string[]) {
  if (!ids.length) return [];
  const rows = await db.prepare(`SELECT p.id,p.name,p.price_cents,p.compare_at_cents,p.shopee_url,${highlighted} AS is_featured,${cardPhotos},${cardExtras},
    ${inStock} available FROM products p
    WHERE p.id IN (SELECT value FROM json_each(?)) AND p.status='published' AND p.deleted_at IS NULL`)
    .bind(JSON.stringify(ids)).all<Card>();
  const position = new Map(ids.map((id, index) => [id, index]));
  return rows.results.sort((a, b) => position.get(a.id)! - position.get(b.id)!);
}

/** "Você também pode gostar": até 4 produtos da mesma categoria (e da categoria-mãe), depois os mais recentes. */
export async function relatedProducts(db: D1Database, id: string, categoryId: string | null, branch?: string | null) {
  const rows = await db.prepare(`SELECT p.id,p.name,p.price_cents,p.compare_at_cents,p.shopee_url,${highlighted} AS is_featured,${cardPhotos},${cardExtras},
    ${inStock} available FROM products p
    WHERE p.status='published' AND p.deleted_at IS NULL AND p.id<>?${branchProducts(branch)}
    ORDER BY (p.category_id IS ?) DESC,
      (p.category_id IN (SELECT id FROM categories WHERE parent_id=(SELECT parent_id FROM categories WHERE id=?))) DESC,
      ${inStock} DESC, p.created_at DESC LIMIT 4`)
    .bind(id, categoryId, categoryId).all<Card>();
  return rows.results;
}

/** "Compre junto": um produto com estoque de outra categoria, de preferência do mesmo ramo (mesma categoria-mãe) e em destaque. */
export async function companionProduct(db: D1Database, id: string, categoryId: string | null, branch?: string | null) {
  if (!categoryId) return null;
  return db.prepare(`SELECT p.id,p.name,p.price_cents,p.compare_at_cents,p.shopee_url,${highlighted} AS is_featured,${cardPhotos},${cardExtras},
    1 AS available FROM products p
    WHERE p.status='published' AND p.deleted_at IS NULL AND p.id<>? AND p.category_id IS NOT ? AND ${inStock}${branchProducts(branch)}
    ORDER BY (p.category_id IN (SELECT id FROM categories WHERE parent_id=(SELECT parent_id FROM categories WHERE id=?)
      OR id=(SELECT parent_id FROM categories WHERE id=?))) DESC,
      ${highlighted} DESC,
      p.created_at DESC LIMIT 1`)
    .bind(id, categoryId, categoryId, categoryId).first<Card>();
}

/** Marcas dos produtos publicados (modelo Eletro: faixa "Marcas" que busca pela marca). */
export async function brands(db: D1Database, branch?: string | null) {
  const rows = await db.prepare(`SELECT p.brand, count(*) total FROM products p
    WHERE p.status='published' AND p.deleted_at IS NULL AND coalesce(p.brand,'')<>''${branchProducts(branch)}
    GROUP BY p.brand COLLATE NOCASE ORDER BY total DESC, p.brand COLLATE NOCASE LIMIT 12`).all<{ brand: string; total: number }>();
  return rows.results.map(row => row.brand);
}
