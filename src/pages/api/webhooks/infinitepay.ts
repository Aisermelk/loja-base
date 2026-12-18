import { env } from 'cloudflare:workers';
import { checkoutConfiguration } from '../../../modules/admin/integrations';
import type { APIRoute } from 'astro';
import { confirmInfinitePay, verifyCallback, type InfinitePayConfig } from '../../../modules/checkout/infinitepay';

export const POST: APIRoute = async ({ url, request }) => {
  const config = await checkoutConfiguration(env.DB, env as Env & InfinitePayConfig, url.origin);
  const id = verifyCallback(url, config);
  if (!id) return new Response(null, { status: 401 });
  if (Number(request.headers.get('content-length')) > 16384)
    return new Response(null, { status: 413 });
  try {
    const event = await request.json<{ order_nsu?: string; transaction_nsu?: string; invoice_slug?: string }>();
    if (event?.order_nsu !== id) return new Response(null, { status: 400 });
    const verified = await confirmInfinitePay(env.DB, config, id, event.transaction_nsu, event.invoice_slug);
    return new Response(null, { status: verified ? 200 : 400 });
  } catch {
    console.error('Falha ao confirmar pagamento da InfinitePay.');
    return new Response(null, { status: 400 });
  }
};
