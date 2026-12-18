import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { canonicalOrigin, optimization } from '../modules/shop/optimization';

export const GET: APIRoute = async ({ url }) => {
  const config = await optimization(env.DB);
  const origin = canonicalOrigin(config, url, (env as Env & { STORE_ORIGIN?: string }).STORE_ORIGIN);
  return new Response('User-agent: *\n' + (config.indexing ? 'Sitemap: ' + origin + '/sitemap.xml\n' : ''), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};
