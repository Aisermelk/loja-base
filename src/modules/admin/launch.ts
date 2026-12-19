import { store } from '../../config/store.ts';
import { infinitePayEnabled } from '../checkout/infinitepay.ts';
import { paymentEnabled, type PaymentConfig } from '../checkout/mercado-pago.ts';
import { carrierConfiguration, type ShippingConfig } from '../checkout/shipping.ts';
import { optimization } from '../shop/optimization.ts';
import { checkoutConfiguration } from './integrations.ts';
import { settings } from './settings.ts';
import { storeMode } from './mode.ts';
import { deliverySettings } from '../checkout/delivery.ts';
import { pixReady, pixSettings } from '../checkout/pix.ts';

export type LaunchItem = { label: string; hint: string; href: string; done: boolean; optional?: boolean };

// Lista do que falta para abrir a loja. Só lê dados; nada é alterado aqui.
export async function launchChecklist(db: D1Database, runtime: ShippingConfig & PaymentConfig, origin: string, support = false) {
  const [config, seo, counts, payment, delivery, freight, carrier, parcel, mode, pix] = await Promise.all([
    settings(db),
    optimization(db),
    db.prepare(`SELECT
      (SELECT COUNT(*) FROM products WHERE status='published' AND deleted_at IS NULL) AS published,
      (SELECT COUNT(*) FROM store_settings) AS saved,
      (SELECT COUNT(*) FROM admin_access) AS accesses,
      (SELECT COUNT(*) FROM integration_settings WHERE name='resend_key') AS mail,
      (SELECT COUNT(*) FROM delivery_districts) AS districts`).first<{ published: number; saved: number; accesses: number; mail: number; districts: number }>(),
    checkoutConfiguration(db, runtime, origin),
    deliverySettings(db),
    db.prepare('SELECT COUNT(*) AS n FROM state_freight').first<number>('n'),
    carrierConfiguration(db, runtime),
    db.prepare('SELECT COUNT(*) AS n FROM shipping_settings').first<number>('n'),
    storeMode(db),
    pixSettings(db),
  ]);
  const vitrine = mode === 'vitrine';
  const shippingMode = delivery.mode;
  const storeOrigin = payment.STORE_ORIGIN ?? origin;
  const paid = infinitePayEnabled(payment, storeOrigin) || paymentEnabled({ ...runtime, STORE_ORIGIN: storeOrigin }, storeOrigin);
  const shipping = shippingMode === 'fixed' ? (freight ?? 0) > 0
    : shippingMode === 'local' ? (counts?.districts ?? 0) > 0
    : shippingMode === 'none' ? delivery.pickup.enabled && !!delivery.pickup.address
    : !!carrier.token;
  const shippingHint = {
    fixed: 'Marque os estados atendidos na Tabela por estado em Entregas.',
    local: 'Cadastre os bairros atendidos em Entregas › Entrega local.',
    none: 'Ligue a retirada no local e informe o endereço em Entregas.',
    carrier: 'Conecte o Melhor Envio em Configurações › Integrações.',
  }[shippingMode];
  const items: LaunchItem[] = [
    { label: 'Nome e frase da loja', hint: 'Troque o nome de exemplo em Configurações.', href: '/admin/?view=settings',
      done: !!counts?.saved && config.name !== store.name },
    { label: 'Logo', hint: 'Envie a logo da cliente em Configurações › Aparência.', href: '/admin/?view=appearance', done: !!config.logo_id },
    { label: 'Banner da página inicial', hint: 'Envie um banner para computador ou celular em Configurações › Aparência.', href: '/admin/?view=appearance',
      done: !!(config.banner_id || config.mobile_banner_id) },
    vitrine
      ? { label: 'WhatsApp da loja', hint: 'Os pedidos da vitrine seguem pelo WhatsApp: informe o número em Configurações › Dados.', href: '/admin/?view=settings',
        done: !!config.details?.whatsapp }
      : { label: 'Contato de atendimento', hint: 'Informe e-mail ou WhatsApp em Configurações › Dados.', href: '/admin/?view=settings',
        done: !!(config.details?.email || config.details?.whatsapp) },
    { label: 'Pelo menos um produto ativo', hint: 'Cadastre um produto e salve como Ativo.', href: '/admin/?view=edit',
      done: (counts?.published ?? 0) > 0 },
    vitrine
      ? { label: 'Pix', hint: 'Cadastre a chave Pix, o nome e a cidade em Financeiro.', href: '/admin/?view=finance', done: pixReady(pix) }
      : { label: 'Pagamento', hint: 'Conecte a InfinitePay em Configurações › Integrações (o Mercado Pago é ligado pelo suporte).', href: '/admin/?view=integrations', done: paid },
    ...(shippingMode === 'carrier' ? [{ label: 'Origem e embalagem do frete', hint: 'Salve o CEP de origem e as medidas da embalagem em Entregas › Melhor Envio.',
      href: '/admin/?view=delivery&editar=carrier', done: (parcel ?? 0) > 0 }] : []),
    { label: 'Entrega', hint: shippingHint,
      href: shippingMode === 'carrier' && !carrier.token ? '/admin/?view=integrations' : '/admin/?view=delivery', done: shipping },
    { label: 'Endereço oficial da loja', hint: 'Informe o domínio HTTPS em Configurações › Dados.', href: '/admin/?view=settings',
      done: !!seo.origin && seo.origin.startsWith('https://') },
    { label: 'Razão social e CNPJ', hint: 'Aparecem no rodapé e na política de privacidade.', href: '/admin/?view=settings',
      done: !!(config.details?.business_name && config.details?.tax_id), optional: true },
    { label: 'Loja visível no Google', hint: 'Libere a indexação em Configurações › Aparência quando a loja abrir.',
      href: '/admin/?view=appearance', done: !!seo.indexing && !!seo.origin, optional: true },
    { label: 'E-mail da loja (Resend)', hint: 'Conecte o Resend em Configurações › Integrações para liberar o "Esqueci minha senha".',
      href: '/admin/?view=integrations', done: (counts?.mail ?? 0) > 0, optional: true },
  ];
  // Only the support key sees this item: it is the one that hands out client accesses.
  if (support)
    items.push({ label: 'Acesso da cliente ao painel', hint: 'Gere um convite em Administração › Acesso e envie o link para a cliente.',
      href: '/admin/?view=access', done: (counts?.accesses ?? 0) > 0, optional: true });
  const required = items.filter(item => !item.optional);
  return { items, ready: required.every(item => item.done), done: required.filter(item => item.done).length, total: required.length };
}
