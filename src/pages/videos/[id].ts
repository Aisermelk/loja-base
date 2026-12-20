import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

const baseHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
};

export const GET: APIRoute = async ({ params, request }) => {
  const id = params.id ?? '';
  const missing = () => new Response(null, { status: 404, headers: baseHeaders });
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) return missing();
  const published = await env.DB.prepare(`SELECT 1 FROM products WHERE video_id=?1 AND status='published' AND deleted_at IS NULL
    UNION ALL SELECT 1 FROM storefront_highlights WHERE video_id=?1 AND image_id IS NOT NULL
    UNION ALL SELECT 1 FROM store_about WHERE video_id=?1 AND enabled=1`).bind(id).first();
  if (!published) return missing();

  const key = 'catalog/' + id;
  const header = request.headers.get('range');
  const headers = new Headers({
    ...baseHeaders, 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy': 'same-origin',
  });
  if (!header) {
    const video = await env.MEDIA.get(key);
    if (!video) return missing();
    headers.set('Content-Length', String(video.size));
    return new Response(video.body, { headers });
  }

  const metadata = await env.MEDIA.head(key);
  if (!metadata) return missing();
  const size = metadata.size;
  const range = /^bytes=(\d*)-(\d*)$/i.exec(header);
  const [first, last] = range?.slice(1) ?? [];
  const start = first ? Number(first) : last ? Math.max(0, size - Number(last)) : size;
  const end = Math.min(size - 1, first && last ? Number(last) : size - 1);
  if (!Number.isSafeInteger(start) || start >= size || start > end) {
    headers.set('Content-Range', 'bytes */' + size);
    return new Response(null, { status: 416, headers });
  }
  const length = end - start + 1;
  const video = await env.MEDIA.get(key, { range: { offset: start, length } });
  if (!video) return missing();
  headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  headers.set('Content-Length', String(length));
  return new Response(video.body, { status: 206, headers });
};
