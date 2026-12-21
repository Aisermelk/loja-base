import { asaasEnabled, asaasLink, type AsaasConfig } from './asaas.ts';
import { infinitePayEnabled, infinitePayLink, type InfinitePayConfig } from './infinitepay.ts';
import { paymentEnabled, paymentLink, type PaymentConfig } from './mercado-pago.ts';
import type { CheckoutOrder } from './orders.ts';

// Checkout: a loja usa um banco por vez (Recursos › Integrações › Usar este).
// O pedido guarda o banco em que foi criado e termina nele, mesmo que a loja troque depois.
export type Provider = 'infinitepay' | 'asaas' | 'mercado_pago';
export const providers: Provider[] = ['infinitepay', 'asaas', 'mercado_pago'];
export const providerNames: Record<Provider, string> = { infinitepay: 'InfinitePay', asaas: 'Asaas', mercado_pago: 'Mercado Pago' };
export type CheckoutConfig = InfinitePayConfig & AsaasConfig & PaymentConfig & { CHECKOUT_PROVIDER?: string };

export const isProvider = (value: unknown): value is Provider => providers.includes(value as Provider);

/** Conta conectada e pronta para receber (chaves completas e endereço oficial HTTPS). */
export function providerReady(config: CheckoutConfig, provider: Provider, origin: string) {
  if (provider === 'infinitepay') return infinitePayEnabled(config, origin);
  if (provider === 'asaas') return asaasEnabled(config, origin);
  return paymentEnabled(config, origin);
}

/** Banco em uso: o escolhido no painel; sem escolha, o primeiro conectado (a InfinitePay nas lojas antigas). */
export function activeProvider(config: CheckoutConfig, origin: string): Provider {
  if (isProvider(config.CHECKOUT_PROVIDER)) return config.CHECKOUT_PROVIDER;
  return providers.find(provider => providerReady(config, provider, origin)) ?? 'infinitepay';
}

/** Link de pagamento do banco em que o pedido foi criado. */
export function providerLink(db: D1Database, config: CheckoutConfig, order: CheckoutOrder) {
  if (order.payment_provider === 'asaas') return asaasLink(db, config, order);
  if (order.payment_provider === 'mercado_pago') return paymentLink(db, config, order);
  return infinitePayLink(db, config, order);
}
