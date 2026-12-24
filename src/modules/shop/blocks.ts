// Extras › Blocos da página inicial: Vantagens, Presentes por valor, bloco Sobre e cadastro de novidades.
export type Benefit = { id: string; icon: BenefitIcon; title: string; text: string; position: number; active: number };
export type PriceRange = { id: string; label: string; min_cents: number; max_cents: number | null; image_id: string | null; position: number };
export type About = { enabled: number; kicker: string; title: string; text: string; cta: string; link: string | null; image_id: string | null; video_id?: string | null };
export type HomeOptions = { rangesTitle: string; newsletter: boolean; newsletterTitle: string; newsletterText: string; benefitsStyle: 'strip' | 'cards' };

export const benefitIcons = {
  truck: 'Entrega', card: 'Cartão', swap: 'Troca', seal: 'Garantia', gift: 'Presente',
  shield: 'Segurança', star: 'Estrela', whatsapp: 'WhatsApp', pin: 'Local', tag: 'Etiqueta',
  sparkle: 'Brilho', moon: 'Lua', diamond: 'Diamante', heart: 'Coração', leaf: 'Folha',
} as const;
export type BenefitIcon = keyof typeof benefitIcons;

export const defaultHome: HomeOptions = {
  rangesTitle: 'Presentes por valor',
  newsletter: false,
  newsletterTitle: 'Receba as novidades',
  newsletterText: 'Lançamentos e ofertas direto no seu e-mail.',
  benefitsStyle: 'strip',
};
export const emptyAbout: About = { enabled: 0, kicker: '', title: '', text: '', cta: '', link: null, image_id: null };
export const benefitOrder = 'position, rowid';
export const rangeOrder = 'position, min_cents, rowid';

export function readHome(value: string | null | undefined): HomeOptions {
  if (!value) return defaultHome;
  try { return { ...defaultHome, ...JSON.parse(value) as Partial<HomeOptions> }; }
  catch { return defaultHome; }
}

/** Tudo o que a página inicial precisa dos blocos, numa ida só ao banco. */
export async function homeBlocks(db: D1Database) {
  const [benefits, ranges, about, options] = await db.batch([
    db.prepare(`SELECT * FROM store_benefits WHERE active=1 ORDER BY ${benefitOrder} LIMIT 8`),
    db.prepare(`SELECT * FROM price_ranges ORDER BY ${rangeOrder} LIMIT 8`),
    db.prepare('SELECT * FROM store_about WHERE id=1 AND enabled=1'),
    db.prepare("SELECT value FROM integration_settings WHERE name='home_blocks'"),
  ]);
  return {
    benefits: (benefits?.results ?? []) as Benefit[],
    ranges: (ranges?.results ?? []) as PriceRange[],
    about: ((about?.results ?? [])[0] as About | undefined) ?? null,
    options: readHome(((options?.results ?? [])[0] as { value: string } | undefined)?.value),
  };
}

/** Endereço da coleção filtrada por faixa de preço (em reais inteiros). */
export function rangeLink(range: Pick<PriceRange, 'min_cents' | 'max_cents'>) {
  const reais = (cents: number) => String(Math.floor(cents / 100));
  return '/?preco=' + reais(range.min_cents) + '-' + (range.max_cents ? reais(range.max_cents) : '') + '#colecao';
}

/** Lê "?preco=100-500" (ou "3000-", sem limite); devolve centavos. */
export function priceFilter(raw: string | null) {
  const match = /^(\d{1,6})-(\d{0,6})$/.exec(raw ?? '');
  if (!match) return null;
  const min = Number(match[1]) * 100;
  const max = match[2] ? Number(match[2]) * 100 : null;
  return max !== null && max <= min ? null : { min, max, raw: raw! };
}
