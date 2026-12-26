import { CatalogError } from '../catalog/input.ts';
import { noticeLink } from '../admin/notices.ts';

// Página inicial como site (desligada por padrão): abertura com título, texto e dois botões, serviços,
// os produtos como "Modelos" em cartões grandes e os blocos (Vantagens, Portfólio, Como funciona, Planos,
// Perguntas, Contato). O menu passa a levar às seções da página; filtros, abas e avisos de loja somem.
export type SiteService = { title: string; text: string };
export type SiteHome = {
  enabled: boolean; kicker: string; title: string; text: string;
  cta: string; ctaLink: string; secondary: string;
  services: SiteService[]; modelsTitle: string; modelsText: string;
  /** Frases curtas abaixo dos botões (até 4), como "Pix e cartão em até 12x". */
  chips: string[];
  /** Cor dos detalhes: a da loja ou o neon (degradê roxo, azul, amarelo e laranja). */
  accent: 'theme' | 'neon';
};
export const defaultSite: SiteHome = {
  enabled: false, kicker: '', title: '', text: '',
  cta: 'Fale com a gente', ctaLink: '/#contato', secondary: 'Ver produtos',
  services: [], modelsTitle: 'Produtos', modelsText: '', chips: [], accent: 'theme',
};
export const maxServices = 3;
/** Seções do menu: só as que existem na página aparecem (o índice diz qual bloco precisa ter conteúdo). */
export const siteSections = [
  ['modelos', 'models'], ['portfolio', 'portfolio'], ['planos', 'plans'], ['como-funciona', 'steps'],
  ['perguntas', 'faq'], ['contato', 'contact'],
] as const;

export function readSite(raw: string | null | undefined): SiteHome {
  if (!raw) return defaultSite;
  try {
    const saved = JSON.parse(raw) as Partial<SiteHome>;
    return { ...defaultSite, ...saved, services: Array.isArray(saved.services) ? saved.services.slice(0, maxServices) : [],
      chips: Array.isArray(saved.chips) ? saved.chips.filter(chip => typeof chip === 'string').slice(0, 4) : [],
      accent: saved.accent === 'neon' ? 'neon' : 'theme' };
  } catch { return defaultSite; }
}

export async function siteHome(db: D1Database) {
  return readSite((await db.prepare("SELECT value FROM integration_settings WHERE name='site_home'").first<{ value: string }>())?.value);
}

const text = (form: FormData, key: string, label: string, max: number) => {
  const value = String(form.get(key) ?? '').replace(/\r\n?/g, '\n').trim();
  if (value.length > max) throw new CatalogError(`Escreva ${label} com até ${max} caracteres.`);
  return value;
};

/** Liga ou desliga (switch) ou salva os textos (formulário completo). */
export async function saveSite(db: D1Database, form: FormData) {
  const current = await siteHome(db);
  let next: SiteHome;
  if (form.get('action') === 'site_toggle') next = { ...current, enabled: form.get('enabled') === '1' };
  else {
    const link = noticeLink(text(form, 'cta_link', 'o link do botão', 300));
    if (link === undefined) throw new CatalogError('Use no botão um link da loja (começando com /) ou um endereço https.');
    const services: SiteService[] = [];
    for (let i = 0; i < maxServices; i++) {
      const title = text(form, 'service_title_' + i, 'o título do serviço', 60);
      const body = text(form, 'service_text_' + i, 'o texto do serviço', 240);
      if (body && !title) throw new CatalogError('Dê um título ao serviço ' + (i + 1) + '.');
      if (title) services.push({ title, text: body });
    }
    next = {
      ...current,
      kicker: text(form, 'kicker', 'a chamada', 40),
      title: text(form, 'title', 'o título', 90),
      text: text(form, 'text', 'o texto de abertura', 400),
      cta: text(form, 'cta', 'o botão principal', 30),
      ctaLink: link ?? '/#contato',
      secondary: text(form, 'secondary', 'o segundo botão', 30),
      services,
      modelsTitle: text(form, 'models_title', 'o título dos produtos', 40) || defaultSite.modelsTitle,
      modelsText: text(form, 'models_text', 'o texto dos produtos', 200),
      chips: text(form, 'chips', 'os destaques', 200).split('\n').map(chip => chip.trim()).filter(Boolean).slice(0, 4),
      accent: form.get('accent') === 'neon' ? 'neon' : 'theme',
    };
    if (next.chips.some(chip => chip.length > 40)) throw new CatalogError('Escreva cada destaque com até 40 caracteres.');
    if (!next.title) throw new CatalogError('Escreva o título da abertura.');
  }
  await db.prepare(`INSERT INTO integration_settings(name,value) VALUES('site_home',?)
    ON CONFLICT(name) DO UPDATE SET value=excluded.value`).bind(JSON.stringify(next)).run();
}

/** Link de demonstração do produto: só https. */
export function demoLink(raw: string) {
  const value = raw.trim();
  if (!value) return null;
  if (value.length > 300 || !URL.canParse(value) || new URL(value).protocol !== 'https:')
    throw new CatalogError('Use no link de demonstração um endereço https (até 300 caracteres).');
  return new URL(value).href;
}
