import type { APIRoute } from 'astro';
import { cleanCode, writeCouponCode } from '../../modules/shop/coupons';

// Aplica ou remove o cupom da sacola. Só o código fica no cookie; o desconto é sempre calculado no servidor.
export const POST: APIRoute = async ({ request, url, cookies, redirect }) => {
  if (request.headers.get('origin') !== url.origin) return new Response(null, { status: 403 });
  if (Number(request.headers.get('content-length')) > 512) return new Response(null, { status: 413 });
  const form = await request.formData();
  if (form.get('action') === 'remove') {
    writeCouponCode(cookies, url, '');
    return redirect('/carrinho/#cupom', 303);
  }
  const code = cleanCode(String(form.get('code') ?? ''));
  writeCouponCode(cookies, url, code);
  return redirect('/carrinho/' + (code ? '' : '?cupom=invalido') + '#cupom', 303);
};
