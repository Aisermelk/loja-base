import { defineMiddleware } from 'astro:middleware';
import { env } from 'cloudflare:workers';
import { officialStoreUrl } from './config/store';
import { customer } from './modules/customer/auth';
import { features, storeMode } from './modules/admin/mode';
export const onRequest = defineMiddleware(async ({ url, cookies, locals, request, redirect }, next) => {
  const path = url.pathname;
  const storefront = path === '/' || path.startsWith('/produto/') ||
    path.startsWith('/carrinho') || path.startsWith('/conta') || path === '/checkout/' || path.startsWith('/pedido') ||
    path.startsWith('/favoritos') || path.startsWith('/pagina/');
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
    path.startsWith('/api/cupom') ||
    path.startsWith('/api/novidades') ||
    path.startsWith('/api/favoritos') ||
    path.startsWith('/favoritos') ||
    path.startsWith('/pagina/')
  ) {
    locals.mode = await storeMode(env.DB);
    const plan = features(locals.mode);
    const gone = () => new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
    // Catálogo: a sacola vai para o WhatsApp; não há checkout, página de pedido nem cupom.
    if (!plan.orders && (path.startsWith('/checkout') || path.startsWith('/pedido') || path.startsWith('/api/cupom')))
      return gone();
    // Só a Loja tem conta de comprador.
    if (plan.accounts) locals.customer = await customer(env.DB, cookies, url);
    else {
      locals.customer = null;
      if (path.startsWith('/conta')) return gone();
    }
  }
  return next();
});
