import { defineMiddleware } from 'astro:middleware';
import { env } from 'cloudflare:workers';
import { officialStoreUrl } from './config/store';
import { customer } from './modules/customer/auth';
export const onRequest = defineMiddleware(async ({ url, cookies, locals, request, redirect }, next) => {
  const path = url.pathname;
  const storefront = path === '/' || path.startsWith('/produto/') ||
    path.startsWith('/carrinho') || path.startsWith('/conta') || path === '/checkout/';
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
    path.startsWith('/api/sacola')
  ) {
    locals.customer = await customer(env.DB, cookies, url);
  }
  return next();
});
