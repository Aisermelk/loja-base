import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

export const GET: APIRoute = async ({ params }) => {
  const id = params.id ?? '';
  const missing = () => new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  if (!/^[a-f0-9-]{36}$/.test(id)) return missing();
  // Recheck publication on every request, including browser revalidation.
  const row = await env.DB.prepare(
    `SELECT mime FROM media m WHERE m.id=? AND (
    EXISTS(SELECT 1 FROM store_settings WHERE banner_id=m.id OR mobile_banner_id=m.id OR logo_id=m.id)
    OR EXISTS(SELECT 1 FROM store_optimization WHERE image_id=m.id)
    OR EXISTS(SELECT 1 FROM products p WHERE p.status='published' AND p.cover_id=m.id)
    OR EXISTS(SELECT 1 FROM storefront_highlights WHERE image_id=m.id)
    OR EXISTS(SELECT 1 FROM product_images pi JOIN products p ON p.id=pi.product_id
       WHERE pi.media_id=m.id AND p.status='published'))`,
  )
    .bind(id)
    .first<{ mime: string }>();
  if (!row) return missing();
  const item = await env.MEDIA.get('catalog/' + id);
  if (!item) return missing();
  return new Response(item.body, {
    headers: {
      'Content-Type': row.mime,
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
    },
  });
};
