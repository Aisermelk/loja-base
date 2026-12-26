import { env } from 'cloudflare:workers';
import type { APIRoute } from 'astro';
import { sizeOrder, type Option } from '../../modules/shop/catalog';
import {
  change, choices, cleanNote, key, lineKey, maxNote, parseBag, reconcile, saveCart,
} from '../../modules/shop/cart';

export const GET: APIRoute = async ({ url }) => {
  const product = url.searchParams.get('produto') ?? '';
  if (!product || product.length > 120) return new Response(null, { status: 400 });
  const options = await env.DB.prepare(`SELECT v.id,v.color,v.size,v.kind,
    (SELECT COUNT(DISTINCT color) FROM variants w WHERE w.product_id=p.id AND w.removed_at IS NULL)=1 AS one_color FROM variants v
    JOIN products p ON p.id=v.product_id WHERE p.id=? AND p.status='published' AND p.deleted_at IS NULL
    AND v.removed_at IS NULL AND v.stock>v.reserved ORDER BY v.color COLLATE NOCASE,v.rowid`)
    .bind(product).all<Omit<Option, 'stock'> & { one_color: number }>();
  if (!options.results.some(o => o.kind)) options.results.sort((a,b) => a.color.localeCompare(b.color, 'pt-BR') || sizeOrder(a.size,b.size));
  return Response.json(options.results, { headers: { 'Cache-Control': 'private, no-store' } });
};

export const POST: APIRoute = async ({ request, url, cookies, redirect, locals }) => {
  if (request.headers.get('origin') !== url.origin) return new Response(null, { status: 403 });
  const type = request.headers.get('content-type')?.split(';')[0];
  if (type !== 'application/x-www-form-urlencoded') return new Response(null, { status: 415 });
  if (Number(request.headers.get('content-length')) > 2048) return new Response(null, { status: 413 });
  const form = await request.formData();
  const id = String(form.get('id') ?? '');
  const action = form.get('remove') === '1' ? 'remove' : String(form.get('action') ?? '');
  const quantity = String(form.get('quantity') ?? '');
  const text = cleanNote(String(form.get('note') ?? '')).slice(0, maxNote).trim();
  const line = lineKey(id, text);
  const requested = parseBag(locals.customer?.cart ?? cookies.get(key)?.value);
  const options = await choices(env.DB, [...requested.keys(), id]);
  const { bag, adjusted } = reconcile(requested, options);
  const result = change(bag, line, action, quantity, options.find((v) => v.id === id)?.stock ?? 0);
  const saved = await saveCart(env.DB, cookies, url, bag, locals.customer);
  if (request.headers.get('accept') === 'application/json') {
    const count = saved ? [...bag.values()].reduce((total, n) => total + n, 0) : null;
    return Response.json({ result: saved ? result : 'conflict', count }, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }
  return redirect('/carrinho/?aviso=' + (!saved ? 'conflict' : adjusted ? 'adjusted' : result), 303);
};
