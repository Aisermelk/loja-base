import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { configured, acceptsRequest, session } from '../../../modules/admin/auth';
import { photoResponse } from '../../../modules/shop/photo-response';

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
  return (await photoResponse(env.MEDIA, request, url, id, row.mime)) ?? missing();
};
