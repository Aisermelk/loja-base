// Tudo que muda de uma loja para outra fica em loja.config.json, na raiz do projeto.
// Nome, frase, logo, banners e contatos também podem ser alterados depois no painel.
import config from '../../loja.config.json' with { type: 'json' };

export const store = {
  name: config.name,
  url: config.url,
  slogan: config.slogan,
  logo: '/brand/logo.svg',
  /** Ícone da aba e do celular (src/brand/icon.svg); sem um próprio, é uma cópia da logo. */
  icon: '/brand/icon.svg',
  banner: '/brand/banner.svg',
  instagram: config.instagram,
  privacyEmail: config.privacyEmail,
  searchPlaceholder: config.searchPlaceholder,
  locale: config.locale,
  currency: config.currency,
} as const;

export const features = {
  shopee: config.features.shopee !== false,
  whatsapp: config.features.whatsapp !== false,
  notes: config.features.notes !== false,
} as const;

const officialStore = new URL(store.url);
const aliases = new Set([
  'www.' + officialStore.hostname,
  ...(config.aliases as string[]).map(host => host.trim().toLowerCase()).filter(Boolean),
]);

export function officialStoreUrl(url: URL) {
  if (!aliases.has(url.hostname)) return null;
  const destination = new URL(officialStore);
  destination.pathname = url.pathname;
  destination.search = url.search;
  return destination;
}
