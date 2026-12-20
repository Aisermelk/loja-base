import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { toggleFavorite } from '../../modules/shop/favorites';
import { display } from '../../modules/shop/display';

// Coração do produto: alterna o favorito (aparelho ou conta logada).
export const POST: APIRoute = async ({ request, url, cookies, locals, redirect }) => {
  if (request.headers.get('origin') !== url.origin) return new Response(null, { status: 403 });
  if (Number(request.headers.get('content-length')) > 1024) return new Response(null, { status: 413 });
  if (!(await display(env.DB)).favorites) return new Response(null, { status: 404 });
  const form = await request.formData().catch(() => null);
  const wanted = form?.get('on');
  const result = await toggleFavorite(env.DB, cookies, url, locals.customer, String(form?.get('id') ?? ''),
    wanted === '1' ? true : wanted === '0' ? false : undefined);
  if (request.headers.get('accept')?.includes('application/json'))
    return Response.json(result ?? { error: 'Produto indisponível.' }, { status: result ? 200 : 404, headers: { 'Cache-Control': 'private, no-store' } });
  // Sem JavaScript: volta para a página de onde veio (só do próprio site).
  const back = String(form?.get('back') ?? '');
  return redirect(back.startsWith('/') && !back.startsWith('//') ? back : '/favoritos/', 303);
};
