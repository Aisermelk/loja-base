import { env } from 'cloudflare:workers';
import { checkoutConfiguration } from '../../modules/admin/integrations';
import type { APIRoute } from 'astro';
import { confirmInfinitePay, type InfinitePayConfig } from '../../modules/checkout/infinitepay';
import { guestCustomer } from '../../modules/checkout/guest';
import { getOrder } from '../../modules/checkout/orders';

export const GET: APIRoute = async ({ locals, url, cookies }) => {
  const id = url.searchParams.get('order_nsu') ?? '';
  const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };
  let order = locals.customer ? await getOrder(env.DB, locals.customer.id, id) : null;
  if (!order) {
    const guest = await guestCustomer(env.DB, cookies, url);
    if (guest) order = await getOrder(env.DB, guest.id, id);
  }
  if (!order || order.payment_provider !== 'infinitepay')
    return new Response(null, { status: 404, headers });
  try {
    await confirmInfinitePay(env.DB, await checkoutConfiguration(env.DB, env as Env & InfinitePayConfig, url.origin), id, url.searchParams.get('transaction_nsu'),
      url.searchParams.get('slug') ?? url.searchParams.get('invoice_slug'));
  } catch {
    console.error('Falha ao conciliar o retorno da InfinitePay.');
  }
  return new Response(null, { status: 303, headers: { ...headers, Location: '/checkout/?pedido=' + order.id } });
};
