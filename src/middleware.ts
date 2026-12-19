import { defineMiddleware } from 'astro:middleware';
import { env } from 'cloudflare:workers';
import { officialStoreUrl } from './config/store';
import { customer } from './modules/customer/auth';
import { storeMode } from './modules/admin/mode';
export const onRequest = defineMiddleware(async ({ url, cookies, locals, request, redirect }, next) => {
  const path = url.pathname;
  const storefront = path === '/' || path.startsWith('/produto/') ||
    path.startsWith('/carrinho') || path.startsWith('/conta') || path === '/checkout/' || path.startsWith('/pedido');
  if (storefront && ['GET', 'HEAD'].includes(request.method)) {
    const destination = officialStoreUrl(url);
    if (destination) return redirect(destination.href, 308);
  }
  if (
    path === '/' ||
    path.startsWith('/checkout') ||
    path.startsWith('/conta') ||
    path.startsWith('/carrinho') ||
    path.startsWith('/produto/') ||
    path.startsWith('/pedido') ||
    path.startsWith('/api/sacola') ||
    path.startsWith('/api/cupom')
  ) {
    locals.mode = await storeMode(env.DB);
    // Na vitrine não existe conta de comprador: nada de sessão nem de página de conta.
    if (locals.mode === 'vitrine') {
      locals.customer = null;
      if (path.startsWith('/conta') || path.startsWith('/checkout/retorno'))
        return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
    } else {
      if (path.startsWith('/pedido')) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
      locals.customer = await customer(env.DB, cookies, url);
    }
  }
  return next();
});
