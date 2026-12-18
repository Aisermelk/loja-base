import { env } from 'cloudflare:workers';
import type { APIRoute } from 'astro';
import { syncPayment, verifiedNotification, type PaymentConfig } from '../../../modules/checkout/mercado-pago';

export const POST: APIRoute = async ({ request }) => {
  const config = env as Env & PaymentConfig;
  const id = await verifiedNotification(request, config.PAYMENT_WEBHOOK_SECRET);
  if (!id) return new Response(null, { status: 401 });
  try {
    await syncPayment(env.DB, config, id);
    return new Response(null, { status: 204 });
  } catch {
    console.error('Falha ao consultar pagamento do Mercado Pago.');
    return new Response(null, { status: 503 });
  }
};
