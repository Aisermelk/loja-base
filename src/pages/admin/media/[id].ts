import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { configured, acceptsRequest, session } from '../../../modules/admin/auth';

export const GET: APIRoute = async ({ cookies, request, url, params }) => {
  const verifiers = configured(env);
  const id = params.id ?? '';
  const missing = () =>
    new Response(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
  if (
    !verifiers.length ||
    !acceptsRequest(url, request) ||
    !/^[a-f0-9-]{36}$/.test(id) ||
    !(await session(env.DB, cookies, url, verifiers).active())
  )
    return missing();
  const row = await env.DB.prepare('SELECT mime FROM media WHERE id=?')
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
