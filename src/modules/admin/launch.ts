import { store } from '../../config/store.ts';
import type { PaymentConfig } from '../checkout/mercado-pago.ts';
import { activeProvider, providerReady } from '../checkout/providers.ts';
import { carrierConfiguration, type ShippingConfig } from '../checkout/shipping.ts';
import { optimization } from '../shop/optimization.ts';
import { checkoutConfiguration } from './integrations.ts';
import { settings } from './settings.ts';
import { features, storeMode } from './mode.ts';
import { deliverySettings } from '../checkout/delivery.ts';
import { payment as paymentChoice, pixReady } from '../checkout/pix.ts';

export type LaunchItem = { label: string; hint: string; href: string; done: boolean; optional?: boolean };

// Lista do que falta para abrir a loja. Só lê dados; nada é alterado aqui.
export async function launchChecklist(db: D1Database, runtime: ShippingConfig & PaymentConfig, origin: string, support = false) {
  const [config, seo, counts, payment, delivery, freight, carrier, parcel, mode, method, hidden] = await Promise.all([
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
    paymentChoice(db),
    db.prepare("SELECT 1 AS hidden FROM integration_settings WHERE name='launch_hidden' AND value='1'").first<number>('hidden'),
  ]);
  const plan = features(mode);
  const manual = method.method === 'pix';
  const { national, pickup, area } = delivery;
  const storeOrigin = payment.STORE_ORIGIN ?? origin;
  const paid = providerReady(payment, activeProvider(payment, storeOrigin), storeOrigin);
  // Cada forma ligada precisa estar completa; pelo menos uma precisa estar ligada.
  const shippingProblems = [
    national === 'fixed' && !(freight ?? 0) ? 'Marque os estados atendidos na Tabela por estado em Entregas.' : '',
    national === 'carrier' && !carrier.token ? 'Conecte o Melhor Envio em Recursos › Integrações.' : '',
    area.enabled && !(counts?.districts ?? 0) ? 'Cadastre os bairros atendidos em Entregas › Entrega local.' : '',
    pickup.enabled && !pickup.address ? 'Informe o endereço de retirada em Entregas.' : '',
    national === 'none' && !area.enabled && !pickup.enabled ? 'Ligue pelo menos uma forma de entrega em Entregas.' : '',
  ].filter(Boolean);
  const items: LaunchItem[] = [
    { label: 'Nome e frase da loja', hint: 'Troque o nome de exemplo em Configurações.', href: '/admin/?view=settings',
      done: !!counts?.saved && config.name !== store.name },
    { label: 'Logo', hint: 'Envie a logo da cliente em Configurações › Aparência.', href: '/admin/?view=appearance', done: !!config.logo_id },
    { label: 'Banner da página inicial', hint: 'Crie um destaque com imagem em Extras › Destaques (dois ou mais viram carrossel).', href: '/admin/?view=highlights',
      done: !!config.hero_id, optional: true },
    !plan.orders || manual
      ? { label: 'WhatsApp da loja', hint: 'Os pedidos chegam pelo WhatsApp: informe o número em Configurações › Dados.', href: '/admin/?view=settings',
        done: !!config.details?.whatsapp }
      : { label: 'Contato de atendimento', hint: 'Informe e-mail ou WhatsApp em Configurações › Dados.', href: '/admin/?view=settings',
        done: !!(config.details?.email || config.details?.whatsapp) },
    { label: 'Pelo menos um produto ativo', hint: 'Cadastre um produto e salve como Ativo.', href: '/admin/?view=edit',
      done: (counts?.published ?? 0) > 0 },
    ...(!plan.orders ? [] : [
      manual
        ? { label: 'Pix', hint: 'Cadastre a chave Pix, o nome e a cidade em Recursos › Integrações.', href: '/admin/?view=integrations', done: pixReady(method.pix) }
        : { label: 'Pagamento', hint: 'Conecte um banco (InfinitePay, Asaas ou Mercado Pago) em Recursos › Integrações, ou use o Pix manual.', href: '/admin/?view=integrations', done: paid },
      ...(national === 'carrier' ? [{ label: 'Origem e embalagem do frete', hint: 'Salve o CEP de origem e as medidas da embalagem em Entregas › Melhor Envio.',
        href: '/admin/?view=delivery&abrir=sheet-national', done: (parcel ?? 0) > 0 }] : []),
      { label: 'Entrega', hint: shippingProblems[0] ?? 'Formas de entrega prontas.',
        href: national === 'carrier' && !carrier.token ? '/admin/?view=integrations' : '/admin/?view=delivery', done: !shippingProblems.length },
    ]),
    { label: 'Endereço oficial da loja', hint: 'Informe o domínio HTTPS em Configurações › Dados.', href: '/admin/?view=settings',
      done: !!seo.origin && seo.origin.startsWith('https://') },
    { label: 'Razão social e CNPJ', hint: 'Aparecem no rodapé e na política de privacidade.', href: '/admin/?view=settings',
      done: !!(config.details?.business_name && config.details?.tax_id), optional: true },
    { label: 'Loja visível no Google', hint: 'Libere a indexação em Configurações › Dados quando a loja abrir.',
      href: '/admin/?view=settings', done: !!seo.indexing && !!seo.origin, optional: true },
    ...(plan.storeMail ? [{ label: 'E-mail da loja (Resend)', hint: 'Conecte o Resend em Recursos › Integrações para os e-mails aos compradores.',
      href: '/admin/?view=integrations', done: (counts?.mail ?? 0) > 0, optional: true }] : []),
  ];
  // Only the support key sees this item: it is the one that hands out client accesses.
  if (support)
    items.push({ label: 'Acesso da cliente ao painel', hint: 'Gere um convite em Controle › Acesso e envie o link para a cliente.',
      href: '/admin/?view=access', done: (counts?.accesses ?? 0) > 0, optional: true });
  const required = items.filter(item => !item.optional);
  return { hidden: !!hidden, items, ready: required.every(item => item.done), done: required.filter(item => item.done).length, total: required.length };
}

/** Ignorar (ou voltar a mostrar) o checklist no Painel. Vale para todos os acessos da loja. */
export async function saveLaunchVisibility(db: D1Database, form: FormData) {
  if (form.get('hidden') === '1')
    await db.prepare("INSERT INTO integration_settings(name,value) VALUES('launch_hidden','1') ON CONFLICT(name) DO UPDATE SET value='1'").run();
  else await db.prepare("DELETE FROM integration_settings WHERE name='launch_hidden'").run();
}
