import astro from '@astrojs/cloudflare/entrypoints/server';
import { reconcileExpired } from './modules/checkout/mercado-pago';
import { expireInfinitePay } from './modules/checkout/infinitepay';
import { deliverOrderNotifications, type WhatsAppConfig } from './modules/checkout/notifications';
import { retryMediaDeletions } from './modules/admin/media';
import { checkoutConfiguration, type IntegrationEnv } from './modules/admin/integrations';

// O Mercado Pago é conciliado com a chave do painel (ou o segredo do Worker, nas lojas antigas).
async function reconcileMercadoPago(env: Env & IntegrationEnv) {
  try {
    await reconcileExpired(env.DB, await checkoutConfiguration(env.DB, env, ''));
  } catch {
    console.error('Falha ao conciliar pedidos do Mercado Pago.');
  }
}

export default {
  fetch: astro.fetch,
  scheduled(_event, env, ctx) {
    ctx.waitUntil(Promise.all([
      expireInfinitePay(env.DB), reconcileMercadoPago(env), retryMediaDeletions(env),
      deliverOrderNotifications(env.DB, env),
    ]));
  },
} satisfies ExportedHandler<Env & IntegrationEnv & WhatsAppConfig>;
