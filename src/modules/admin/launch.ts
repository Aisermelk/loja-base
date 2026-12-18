import { store } from '../../config/store.ts';
import { infinitePayEnabled } from '../checkout/infinitepay.ts';
import { paymentEnabled, type PaymentConfig } from '../checkout/mercado-pago.ts';
import { carrierConfiguration, type ShippingConfig } from '../checkout/shipping.ts';
import { optimization } from '../shop/optimization.ts';
import { checkoutConfiguration, integrationSettings } from './integrations.ts';
import { settings } from './settings.ts';

export type LaunchItem = { label: string; hint: string; href: string; done: boolean; optional?: boolean };

// Lista do que falta para abrir a loja. Só lê dados; nada é alterado aqui.
export async function launchChecklist(db: D1Database, runtime: ShippingConfig & PaymentConfig, origin: string, support = false) {
  const [config, seo, counts, payment, shippingMode, freight, carrier, parcel] = await Promise.all([
    settings(db),
    optimization(db),
    db.prepare(`SELECT
      (SELECT COUNT(*) FROM products WHERE status='published' AND deleted_at IS NULL) AS published,
      (SELECT COUNT(*) FROM store_settings) AS saved,
      (SELECT COUNT(*) FROM admin_access) AS accesses,
      (SELECT COUNT(*) FROM integration_settings WHERE name='resend_key') AS mail`).first<{ published: number; saved: number; accesses: number; mail: number }>(),
    checkoutConfiguration(db, runtime, origin),
    integrationSettings(db, ['shipping_mode']).then(fields => fields.get('shipping_mode') ?? 'carrier'),
    db.prepare('SELECT COUNT(*) AS n FROM state_freight').first<number>('n'),
    carrierConfiguration(db, runtime),
    db.prepare('SELECT COUNT(*) AS n FROM shipping_settings').first<number>('n'),
  ]);
  const storeOrigin = payment.STORE_ORIGIN ?? origin;
  const paid = infinitePayEnabled(payment, storeOrigin) || paymentEnabled({ ...runtime, STORE_ORIGIN: storeOrigin }, storeOrigin);
  const shipping = shippingMode === 'fixed' ? (freight ?? 0) > 0 : !!carrier.token;
  const items: LaunchItem[] = [
    { label: 'Nome e frase da loja', hint: 'Troque o nome de exemplo em Configurações.', href: '/admin/?view=settings',
      done: !!counts?.saved && config.name !== store.name },
    { label: 'Logo', hint: 'Envie a logo da cliente em Configurações.', href: '/admin/?view=settings', done: !!config.logo_id },
    { label: 'Banner da página inicial', hint: 'Envie um banner para computador ou celular.', href: '/admin/?view=settings',
      done: !!(config.banner_id || config.mobile_banner_id) },
    { label: 'Contato de atendimento', hint: 'Informe e-mail ou WhatsApp em Configurações.', href: '/admin/?view=settings',
      done: !!(config.details?.email || config.details?.whatsapp) },
    { label: 'Pelo menos um produto ativo', hint: 'Cadastre um produto e salve como Ativo.', href: '/admin/?view=edit',
      done: (counts?.published ?? 0) > 0 },
    { label: 'Pagamento', hint: 'Conecte a InfinitePay em Configurações › Integrações (o Mercado Pago é ligado pelo suporte).', href: '/admin/?view=integrations', done: paid },
    { label: 'Origem e embalagem do frete', hint: 'Salve o CEP de origem e as medidas da embalagem em Logística › Entregas.',
      href: '/admin/?view=delivery', done: (parcel ?? 0) > 0 },
    { label: 'Frete', hint: shippingMode === 'fixed' ? 'Cadastre o frete fixo por estado em Logística › Entregas.' : 'Conecte o Melhor Envio em Configurações › Integrações.',
      href: shippingMode === 'fixed' ? '/admin/?view=delivery' : '/admin/?view=integrations', done: shipping },
    { label: 'Endereço oficial da loja', hint: 'Informe o domínio HTTPS em Configurações › Otimização.', href: '/admin/?view=optimization',
      done: !!seo.origin && seo.origin.startsWith('https://') },
    { label: 'Razão social e CNPJ', hint: 'Aparecem no rodapé e na política de privacidade.', href: '/admin/?view=settings',
      done: !!(config.details?.business_name && config.details?.tax_id), optional: true },
    { label: 'Loja visível no Google', hint: 'Libere a indexação em Configurações › Otimização quando a loja abrir.',
      href: '/admin/?view=optimization', done: !!seo.indexing && !!seo.origin, optional: true },
    { label: 'E-mail da loja (Resend)', hint: 'Conecte o Resend em Configurações › Integrações para liberar o "Esqueci minha senha".',
      href: '/admin/?view=integrations', done: (counts?.mail ?? 0) > 0, optional: true },
  ];
  // Only the support key sees this item: it is the one that hands out client accesses.
  if (support)
    items.push({ label: 'Acesso da cliente ao painel', hint: 'Gere um convite em Configurações › Acessos e envie o link para a cliente.',
      href: '/admin/?view=access', done: (counts?.accesses ?? 0) > 0, optional: true });
  const required = items.filter(item => !item.optional);
  return { items, ready: required.every(item => item.done), done: required.filter(item => item.done).length, total: required.length };
}
