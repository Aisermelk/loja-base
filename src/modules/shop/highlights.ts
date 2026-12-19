import { highlightOrder } from '../catalog/order.ts';
import { cardPhotos, inStock, type Card } from './catalog.ts';

export type Highlight = {
  id: string;
  title: string;
  image_id: string | null;
  mobile_image_id: string | null;
  product_id: string | null;
  position: number;
};

export type HeroSlide = { title: string; image: string; mobile: string | null; product: string | null };

export async function highlights(db: D1Database) {
  return (await db.prepare(`SELECT id,title,image_id,mobile_image_id,product_id,position
    FROM storefront_highlights ORDER BY ${highlightOrder}`).all<Highlight>()).results;
}

// Destaque com imagem vira banner da página inicial (um fixo, dois ou mais em carrossel);
// destaque só com produto aparece como cartão na faixa "Destaques".
export async function showcaseHighlights(db: D1Database) {
  const { results } = await db.prepare(`SELECT h.title,h.image_id,h.mobile_image_id,h.product_id AS linked,
    p.id,p.name,p.price_cents,p.compare_at_cents,p.shopee_url,1 AS is_featured,${cardPhotos},${inStock} AS available
    FROM storefront_highlights h LEFT JOIN products p
      ON p.id=h.product_id AND p.status='published' AND p.deleted_at IS NULL
    WHERE p.id IS NOT NULL OR h.image_id IS NOT NULL
    ORDER BY h.position, h.rowid DESC LIMIT 16`).all<
      { title: string; image_id: string | null; mobile_image_id: string | null; linked: string | null } & (Card | { id: null })
    >();
  const hero: HeroSlide[] = [];
  const cards: { product: Card; title: string }[] = [];
  for (const row of results) {
    if (row.image_id) hero.push({ title: row.title, image: row.image_id, mobile: row.mobile_image_id, product: row.id });
    else if (row.id !== null) cards.push({ product: row, title: row.title });
  }
  return { hero: hero.slice(0, 8), cards: cards.slice(0, 12) };
}
