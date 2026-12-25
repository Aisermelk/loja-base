import { highlightOrder } from '../catalog/order.ts';
import { branchProducts } from './demo.ts';
import { cardExtras, cardPhotos, inStock, type Card } from './catalog.ts';

export type Highlight = {
  id: string;
  title: string;
  image_id: string | null;
  mobile_image_id: string | null;
  product_id: string | null;
  position: number;
  show_text: number;
  kicker: string;
  body: string;
  cta: string;
  text_tone: 'dark' | 'light';
  video_id: string | null;
  placement: 'banner' | 'card';
};

export type HeroSlide = {
  title: string; image: string; mobile: string | null; product: string | null;
  /** Vídeo MP4 opcional: roda sem som, em loop, com a imagem como capa. */
  video: string | null;
  /** Texto sobre o banner (opcional). */
  text: { kicker: string; body: string; cta: string; tone: 'dark' | 'light' } | null;
};

/** Cartão de promoção: arte própria (como 4:3), com link para o produto vinculado ou para a coleção. */
export type PromoCard = { title: string; image: string; product: string | null };

export async function highlights(db: D1Database) {
  return (await db.prepare(`SELECT id,title,image_id,mobile_image_id,product_id,position,show_text,kicker,body,cta,text_tone,video_id,placement
    FROM storefront_highlights ORDER BY ${highlightOrder}`).all<Highlight>()).results;
}

// Destaque com imagem vira banner da página inicial (um fixo, dois ou mais em carrossel);
// destaque só com produto aparece como cartão na faixa "Destaques".
export async function showcaseHighlights(db: D1Database, branch?: string | null) {
  const { results } = await db.prepare(`SELECT h.title,h.image_id,h.mobile_image_id,h.video_id,h.placement,h.product_id AS linked,h.show_text,h.kicker,h.body,h.cta,h.text_tone,
    p.id,p.name,p.price_cents,p.compare_at_cents,p.shopee_url,1 AS is_featured,${cardPhotos},${cardExtras},${inStock} AS available
    FROM storefront_highlights h LEFT JOIN products p
      ON p.id=h.product_id AND p.status='published' AND p.deleted_at IS NULL
    WHERE (p.id IS NOT NULL OR h.image_id IS NOT NULL)${branch ? branchProducts(branch) : ''}
    ORDER BY h.position, h.rowid DESC LIMIT 16`).all<
      { title: string; image_id: string | null; mobile_image_id: string | null; video_id: string | null; linked: string | null;
        show_text: number; kicker: string; body: string; cta: string; text_tone: 'dark' | 'light'; placement: 'banner' | 'card' } & (Card | { id: null })
    >();
  const hero: HeroSlide[] = [];
  const cards: { product: Card; title: string }[] = [];
  const promos: PromoCard[] = [];
  for (const row of results) {
    if (row.image_id && row.placement === 'card') promos.push({ title: row.title, image: row.image_id, product: row.id });
    else if (row.image_id) hero.push({
      title: row.title, image: row.image_id, mobile: row.mobile_image_id, video: row.video_id, product: row.id,
      text: row.show_text ? { kicker: row.kicker, body: row.body, cta: row.cta, tone: row.text_tone } : null,
    });
    else if (row.id !== null) cards.push({ product: row, title: row.title });
  }
  return { hero: hero.slice(0, 8), cards: cards.slice(0, 12), promos: promos.slice(0, 8) };
}
