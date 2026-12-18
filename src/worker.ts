import astro from '@astrojs/cloudflare/entrypoints/server';
import { reconcileExpired, type PaymentConfig } from './modules/checkout/mercado-pago';
import { expireInfinitePay } from './modules/checkout/infinitepay';
import { deliverOrderNotifications, type WhatsAppConfig } from './modules/checkout/notifications';
import { retryMediaDeletions } from './modules/admin/media';

export default {
  fetch: astro.fetch,
  scheduled(_event, env, ctx) {
    ctx.waitUntil(Promise.all([
      expireInfinitePay(env.DB), reconcileExpired(env.DB, env), retryMediaDeletions(env),
      deliverOrderNotifications(env.DB, env),
    ]));
  },
} satisfies ExportedHandler<Env & PaymentConfig & WhatsAppConfig>;
