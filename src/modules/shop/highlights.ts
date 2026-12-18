import { highlightOrder } from '../catalog/order.ts';
import { cardPhotos, inStock, type Card } from './catalog.ts';

export type Highlight = {
  id: string;
  title: string;
  image_id: string | null;
  product_id: string | null;
  position: number;
};

export async function highlights(db: D1Database) {
  return (await db.prepare(`SELECT id,title,image_id,product_id,position
    FROM storefront_highlights ORDER BY ${highlightOrder}`).all<Highlight>()).results;
}

export async function showcaseHighlights(db: D1Database) {
  const { results } = await db.prepare(`SELECT h.title,h.image_id,
    p.id,p.name,p.price_cents,p.compare_at_cents,p.shopee_url,p.personalization_required,1 AS is_featured,${cardPhotos},${inStock} AS available
    FROM storefront_highlights h LEFT JOIN products p
      ON p.id=h.product_id AND p.status='published' AND p.deleted_at IS NULL
    WHERE p.id IS NOT NULL OR h.image_id IS NOT NULL
    ORDER BY h.position, h.rowid DESC LIMIT 12`).all<
      { title: string; image_id: string | null } & (Card | { id: null })
    >();
  return results.map(row => row.id !== null
    ? { product: row, title: row.title, image: null }
    : { product: null, title: row.title, image: row.image_id! });
}
