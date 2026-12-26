import { tagOrder } from '../catalog/order.ts';
import { cardExtras, cardPhotos, inStock, type Card } from './catalog.ts';
import { branchProducts } from './demo.ts';

/** Coleção da página inicial: tag com foto marcada em Vitrine › Categorias e tags. */
export type Collection = { name: string; slug: string; image_id: string; blurb: string };
export type Look = Collection & { products: Card[] };

const published = "p.status='published' AND p.deleted_at IS NULL";

/**
 * Cartões de coleção (até 6) e o "Compre o look" (a primeira tag marcada, com até 3 produtos dela).
 * Só entram tags com produto publicado; na demonstração, só as do ramo do modelo.
 */
export async function homeCollections(db: D1Database, branch?: string | null) {
  const { results } = await db.prepare(`SELECT t.id,t.name,t.slug,t.image_id,t.blurb,t.home_style FROM tags t
    WHERE t.home_style>0 AND t.image_id IS NOT NULL AND EXISTS(SELECT 1 FROM product_tags pt JOIN products p ON p.id=pt.product_id
      WHERE pt.tag_id=t.id AND ${published}${branchProducts(branch)})
    ORDER BY ${tagOrder.replace(/\b(position|name)\b/g, 't.$1')} LIMIT 12`)
    .all<Collection & { id: string; home_style: number }>();
  const cards = results.filter(tag => tag.home_style === 1).slice(0, 6);
  const first = results.find(tag => tag.home_style === 2);
  let look: Look | null = null;
  if (first) {
    const products = await db.prepare(`SELECT p.id,p.name,p.price_cents,p.compare_at_cents,p.shopee_url,0 AS is_featured,${cardPhotos},${cardExtras},
      ${inStock} available FROM product_tags pt JOIN products p ON p.id=pt.product_id
      WHERE pt.tag_id=? AND ${published}${branchProducts(branch)} ORDER BY ${inStock} DESC, p.created_at DESC LIMIT 3`)
      .bind(first.id).all<Card>();
    look = { ...first, products: products.results };
  }
  return { cards, look };
}
