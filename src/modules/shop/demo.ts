import type { Template } from './display.ts';

// Loja de demonstração (TEMPLATE_PREVIEW=1): cada modelo mostra só os produtos do seu ramo,
// pela categoria com este endereço (e as subcategorias dela). Nas lojas das clientes não há ramo e nada muda.
export const demoBranches: Record<Template, string> = {
  padrao: 'variedades', moda: 'moda', joias: 'joias', eletro: 'eletronicos',
};
export type Branch = (typeof demoBranches)[Template];
const valid = (branch: string | null | undefined): branch is Branch => !!branch && Object.values(demoBranches).includes(branch);
const inBranch = (branch: string) => `(SELECT id FROM categories WHERE slug='${branch}' OR parent_id IN (SELECT id FROM categories WHERE slug='${branch}'))`;

/** Filtro extra para produtos (alias p); vazio sem ramo. O ramo vem só da lista fixa acima. */
export const branchProducts = (branch?: string | null, alias = 'p') => valid(branch) ? ` AND ${alias}.category_id IN ${inBranch(branch)}` : '';
/** Filtro extra para categorias (alias c). */
export const branchCategories = (branch?: string | null, alias = 'c') => valid(branch) ? ` AND ${alias}.id IN ${inBranch(branch)}` : '';

/** Nome, frase e logo de cada loja da demonstração (as logos ficam no R2 em demo/, servidas por /brand/). */
export const demoStores: Record<Template, { name: string; slogan: string; logo: string }> = {
  padrao: { name: 'Ezer Shop', slogan: 'Casa, presentes e utilidades para o dia a dia', logo: 'shop' },
  moda: { name: 'Ezer Moda', slogan: 'Moda feminina para todos os dias', logo: 'moda' },
  joias: { name: 'Ezer Joias', slogan: 'Joias banhadas a ouro 18k com garantia', logo: 'joias' },
  eletro: { name: 'Ezer Eletro', slogan: 'Tecnologia com garantia e entrega rápida', logo: 'eletro' },
};
/** Opções de Aparência que cada loja de demonstração mostra ligadas, além das salvas no banco da demonstração. */
export const demoDisplay: Record<Template, Partial<Record<'lightHeader' | 'bundle' | 'gift', boolean>>> = {
  padrao: { lightHeader: true, bundle: true }, moda: { bundle: true }, joias: { gift: true }, eletro: {},
};

export const demoLogo = (template: Template, dark = false) => `/brand/ezer-${demoStores[template].logo}${dark ? '-escura' : ''}.webp`;
/** Logos das lojas Ezer e fotos das telas (vitrine-*), usadas no portfólio do site da agência. */
export const demoLogoFile = /^(?:ezer-(shop|moda|joias|eletro)(-escura)?|vitrine-(shop|moda|joias|eletro)(-sm)?)\.webp$/;
/** Troca nome e frase da loja pelos da loja de demonstração do modelo; sem modelo, devolve igual. */
export const withDemoStore = <T extends { name: string; slogan: string }>(config: T, template?: Template | null): T =>
  template ? { ...config, name: demoStores[template].name, slogan: demoStores[template].slogan } : config;
