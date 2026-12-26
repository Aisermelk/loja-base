import { CatalogError } from '../catalog/input.ts';
import { demoDisplay } from './demo.ts';

// Opções de exibição da vitrine, guardadas em integration_settings('storefront_display') como JSON.
// Tudo desligado por padrão: categorias só com nomes, sem parcelas no cartão, sem coração de favoritos e modelo Padrão.
/** Modelo visual (Controle › Modelo): Padrão, Moda e Vestuário (estilo Bendito Seja), Joias e Acessórios (estilo Tierra) ou Eletroeletrônicos. */
export const templates = { padrao: 'Padrão', moda: 'Moda e Vestuário', joias: 'Joias e Acessórios', eletro: 'Eletroeletrônicos' } as const;
export type Template = keyof typeof templates;
export type Display = { circles: boolean; installments: number; minInstallment: number; favorites: boolean; template: Template;
  /** Selo "Site seguro" no rodapé e botão flutuante do WhatsApp (Aparência). */
  seal: boolean; whatsappButton: boolean;
  /** Etiqueta "-20%" nos cartões em promoção e "Você também pode gostar" na página do produto (Aparência). */
  discount: boolean; related: boolean;
  /** "Compre junto" e "Embalagem para presente" na página do produto, e topo claro com logo escura (Aparência). */
  bundle: boolean; gift: boolean; lightHeader: boolean };
export const defaultDisplay: Display = { circles: false, installments: 0, minInstallment: 0, favorites: false, template: 'padrao', seal: false, whatsappButton: false, discount: false, related: false, bundle: false, gift: false, lightHeader: false };

export const isTemplate = (value: unknown): value is Template => typeof value === 'string' && Object.hasOwn(templates, value);

/** preview: modelo escolhido pelo link (?modelo=), só na loja de demonstração (TEMPLATE_PREVIEW=1). */
export async function display(db: D1Database, preview?: Template | null): Promise<Display> {
  const saved = await stored(db);
  return preview ? { ...saved, ...demoDisplay[preview], template: preview } : saved;
}

async function stored(db: D1Database): Promise<Display> {
  const row = await db.prepare("SELECT value FROM integration_settings WHERE name='storefront_display'").first<{ value: string }>();
  if (!row) return defaultDisplay;
  try {
    const saved = { ...defaultDisplay, ...JSON.parse(row.value) as Partial<Display> };
    return isTemplate(saved.template) ? saved : { ...saved, template: 'padrao' };
  }
  catch { return defaultDisplay; }
}

async function store(db: D1Database, value: Display) {
  await db.prepare(`INSERT INTO integration_settings(name,value) VALUES('storefront_display',?)
    ON CONFLICT(name) DO UPDATE SET value=excluded.value`).bind(JSON.stringify(value)).run();
}

export async function saveCircles(db: D1Database, form: FormData) {
  await store(db, { ...await stored(db), circles: form.get('circles') === '1' });
}

export async function saveTemplate(db: D1Database, form: FormData) {
  const template = String(form.get('template') ?? '');
  if (!Object.hasOwn(templates, template)) throw new CatalogError('Escolha um modelo da loja.');
  await store(db, { ...await stored(db), template: template as Template });
}

export async function saveSeal(db: D1Database, form: FormData) {
  await store(db, { ...await stored(db), seal: form.get('seal') === '1' });
}

export async function saveWhatsappButton(db: D1Database, form: FormData) {
  await store(db, { ...await stored(db), whatsappButton: form.get('whatsapp_button') === '1' });
}

/** Liga ou desliga uma opção de vitrine de Aparência (o campo do formulário tem o nome da opção). */
export const showcaseFlags = ['discount', 'related', 'bundle', 'gift', 'lightHeader'] as const;
export type ShowcaseFlag = typeof showcaseFlags[number];
export const isShowcaseFlag = (value: unknown): value is ShowcaseFlag => showcaseFlags.includes(value as ShowcaseFlag);
export async function saveShowcaseFlag(db: D1Database, form: FormData, flag: ShowcaseFlag) {
  await store(db, { ...await stored(db), [flag]: form.get(flag) === '1' });
}

export async function saveFavoritesOption(db: D1Database, form: FormData) {
  await store(db, { ...await stored(db), favorites: form.get('favorites') === '1' });
}

export async function saveInstallments(db: D1Database, form: FormData) {
  const enabled = form.get('enabled') === '1';
  const max = Number(form.get('installments') || 0);
  const min = String(form.get('min_installment') ?? '').trim().replace(/\./g, '').replace(',', '.');
  const minCents = min ? Math.round(Number(min) * 100) : 0;
  if (enabled && (!Number.isInteger(max) || max < 2 || max > 24)) throw new CatalogError('Escolha de 2 a 24 parcelas.');
  if (!Number.isFinite(minCents) || minCents < 0 || minCents > 9999999) throw new CatalogError('Informe uma parcela mínima válida.');
  const current = await stored(db);
  await store(db, { ...current, installments: enabled ? max : 0, minInstallment: minCents });
}

/** Parcelas sem juros para um preço: respeita o máximo e a parcela mínima; menos de 2 não mostra. */
export function installmentsFor(price: number, options: Display) {
  if (options.installments < 2) return null;
  const count = Math.min(options.installments, options.minInstallment ? Math.floor(price / options.minInstallment) : options.installments);
  return count >= 2 ? { count, value: Math.ceil(price / count) } : null;
}
