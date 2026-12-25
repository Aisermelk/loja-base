import type { Template } from './display.ts';

// Loja de demonstração (TEMPLATE_PREVIEW=1): cada modelo mostra só os produtos do seu ramo,
// pela categoria com este endereço (e as subcategorias dela). Nas lojas das clientes não há ramo e nada muda.
export const demoBranches: Record<Template, string> = {
  padrao: 'casa-e-decoracao', moda: 'moda', joias: 'joias', eletro: 'eletronicos',
};
export type Branch = (typeof demoBranches)[Template];
const valid = (branch: string | null | undefined): branch is Branch => !!branch && Object.values(demoBranches).includes(branch);
const inBranch = (branch: string) => `(SELECT id FROM categories WHERE slug='${branch}' OR parent_id IN (SELECT id FROM categories WHERE slug='${branch}'))`;

/** Filtro extra para produtos (alias p); vazio sem ramo. O ramo vem só da lista fixa acima. */
export const branchProducts = (branch?: string | null, alias = 'p') => valid(branch) ? ` AND ${alias}.category_id IN ${inBranch(branch)}` : '';
/** Filtro extra para categorias (alias c). */
export const branchCategories = (branch?: string | null, alias = 'c') => valid(branch) ? ` AND ${alias}.id IN ${inBranch(branch)}` : '';
