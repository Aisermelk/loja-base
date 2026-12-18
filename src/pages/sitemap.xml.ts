import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { usedCategories } from '../modules/catalog/taxonomy';
import { canonicalOrigin, optimization } from '../modules/shop/optimization';

const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export const GET: APIRoute = async ({ url }) => {
  const config = await optimization(env.DB);
  const origin = canonicalOrigin(config, url, (env as Env & { STORE_ORIGIN?: string }).STORE_ORIGIN);
  const paths: string[] = [];
  if (config.indexing) {
    const [categories, products] = await Promise.all([
      usedCategories(env.DB),
      env.DB.prepare("SELECT id FROM products WHERE status='published' ORDER BY id LIMIT 49999").all<{ id: string }>(),
    ]);
    paths.push('/', ...categories.map(category => '/?categoria=' + encodeURIComponent(category.slug)),
      ...products.results.map(product => '/produto/' + encodeURIComponent(product.id) + '/'));
  }
  return new Response('<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    paths.slice(0, 50000).map(path => '<url><loc>' + escape(new URL(path, origin).href) + '</loc></url>').join('') +
    '</urlset>', { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
