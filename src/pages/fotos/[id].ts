import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { photoResponse } from '../../modules/shop/photo-response';

export const GET: APIRoute = async ({ params, request, url }) => {
  const id = params.id ?? '';
  const missing = () => new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  if (!/^[a-f0-9-]{36}$/.test(id)) return missing();
  // Recheck publication on every request, including browser revalidation.
  const row = await env.DB.prepare(
    `SELECT mime FROM media m WHERE m.id=? AND (
    EXISTS(SELECT 1 FROM store_settings WHERE logo_id=m.id)
    OR EXISTS(SELECT 1 FROM store_optimization WHERE image_id=m.id)
    OR EXISTS(SELECT 1 FROM categories WHERE image_id=m.id)
    OR EXISTS(SELECT 1 FROM tags WHERE image_id=m.id AND home_style>0)
    OR EXISTS(SELECT 1 FROM price_ranges WHERE image_id=m.id)
    OR EXISTS(SELECT 1 FROM store_about WHERE image_id=m.id)
    OR EXISTS(SELECT 1 FROM store_portfolio WHERE image_id=m.id AND active=1)
    OR EXISTS(SELECT 1 FROM products p WHERE p.status='published' AND p.cover_id=m.id)
    OR EXISTS(SELECT 1 FROM storefront_highlights WHERE image_id=m.id OR mobile_image_id=m.id)
    OR EXISTS(SELECT 1 FROM product_images pi JOIN products p ON p.id=pi.product_id
       WHERE pi.media_id=m.id AND p.status='published'))`,
  )
    .bind(id)
    .first<{ mime: string }>();
  if (!row) return missing();
  return (await photoResponse(env.MEDIA, request, url, id, row.mime)) ?? missing();
};
