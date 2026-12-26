import { CatalogError } from '../catalog/input.ts';
import { blockOrder, readHome, type HomeOptions, type PlanCard, type PortfolioItem } from '../shop/blocks.ts';
import { noticeLink } from './notices.ts';
import { value } from './settings.ts';

// Extras › Blocos: Portfólio, Planos e Contato. Feitos para lojas que vendem serviço (como a EZER),
// valem para qualquer modelo e plano e começam desligados.
type WithImage = (save: (image: string | null) => Promise<void>) => Promise<void>;
const changed = (result: D1Result, label: string) => { if (!result.meta.changes) throw new CatalogError(label + ' indisponível.'); };
const next = (table: string) => `(SELECT min(9999, coalesce(max(position), 0) + 1) FROM ${table})`;
const text = (form: FormData, key: string) => value(form, key).replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim();
const tables = { portfolio: ['store_portfolio', 'Trabalho'], plan: ['store_plans', 'Plano'] } as const;
export const maxPlans = 4;
export const maxInterests = 6;

export const siteActions = /^(portfolio|plan)(_toggle|_delete)?$|^(portfolio|plans|contact)_settings$|^contact_toggle$/;

async function options(db: D1Database) {
  return readHome((await db.prepare("SELECT value FROM integration_settings WHERE name='home_blocks'").first<{ value: string }>())?.value);
}
async function store(db: D1Database, next: HomeOptions) {
  await db.prepare(`INSERT INTO integration_settings(name,value) VALUES('home_blocks',?)
    ON CONFLICT(name) DO UPDATE SET value=excluded.value`).bind(JSON.stringify(next)).run();
}
/** Link público de um trabalho do portfólio: só https, sem usuário e senha. */
export function portfolioLink(raw: string) {
  if (!raw) return null;
  const link = URL.canParse(raw) ? new URL(raw) : null;
  if (!link || link.protocol !== 'https:' || link.username || link.password || link.href.length > 300)
    throw new CatalogError('Use o endereço completo do site, começando com https://.');
  return link.href;
}
/** Lista de itens do plano: uma linha por item, até 10, cada uma com até 80 caracteres. */
export function planFeatures(raw: string) {
  const lines = raw.split('\n').map(line => line.replace(/^[-•✓*]\s*/, '').trim()).filter(Boolean);
  if (lines.length > 10 || lines.some(line => line.length > 80))
    throw new CatalogError('Use até 10 itens no plano, com até 80 caracteres cada.');
  return lines.join('\n');
}

export async function saveSiteBlocks(db: D1Database, form: FormData, action: string, withImage: WithImage) {
  const id = value(form, 'id');
  if (action === 'portfolio_settings' || action === 'plans_settings') {
    const title = value(form, 'title'), intro = value(form, 'text');
    if (!title || title.length > 60 || intro.length > 160) throw new CatalogError('Título até 60 e frase até 160 caracteres.');
    const current = await options(db);
    return store(db, action === 'portfolio_settings'
      ? { ...current, portfolioTitle: title, portfolioText: intro }
      : { ...current, plansTitle: title, plansText: intro });
  }
  if (action === 'contact_toggle') return store(db, { ...await options(db), contact: form.get('enabled') === '1' });
  if (action === 'contact_settings') {
    const title = value(form, 'title'), intro = value(form, 'text'), button = value(form, 'button');
    if (!title || title.length > 60 || intro.length > 160 || !button || button.length > 30)
      throw new CatalogError('Título até 60, frase até 160 e botão até 30 caracteres.');
    const interests = [...new Set(text(form, 'interests').split('\n').map(line => line.trim()).filter(Boolean))];
    if (interests.length > maxInterests || interests.some(line => line.length > 40))
      throw new CatalogError('Use até 6 opções de interesse, com até 40 caracteres cada.');
    return store(db, { ...await options(db), contactTitle: title, contactText: intro, contactButton: button, contactInterests: interests });
  }
  const kind = action.split('_')[0] as keyof typeof tables;
  const [table, label] = tables[kind];
  if (action.endsWith('_delete')) return changed(await db.prepare(`DELETE FROM ${table} WHERE id=?`).bind(id).run(), label);
  if (action.endsWith('_toggle'))
    return changed(await db.prepare(`UPDATE ${table} SET active=? WHERE id=?`).bind(Number(form.get('active') === '1'), id).run(), label);

  if (kind === 'portfolio') {
    const name = value(form, 'name'), detail = value(form, 'detail'), quote = text(form, 'quote'), by = value(form, 'quote_by');
    if (!name || name.length > 60 || detail.length > 60 || quote.length > 280 || by.length > 60)
      throw new CatalogError('Nome até 60, detalhe até 60, depoimento até 280 e autor até 60 caracteres.');
    const url = portfolioLink(value(form, 'url'));
    if (!id && ((await db.prepare('SELECT count(*) n FROM store_portfolio').first<{ n: number }>())?.n ?? 0) >= 24)
      throw new CatalogError('Use até 24 trabalhos.');
    return withImage(async image => changed(id
      ? await db.prepare('UPDATE store_portfolio SET name=?,url=?,image_id=?,detail=?,quote=?,quote_by=? WHERE id=?')
        .bind(name, url, image, detail, quote, quote ? by : '', id).run()
      : await db.prepare(`INSERT INTO store_portfolio(id,name,url,image_id,detail,quote,quote_by,position) VALUES(?,?,?,?,?,?,?,${next(table)})`)
        .bind(crypto.randomUUID(), name, url, image, detail, quote, quote ? by : '').run(), label));
  }
  const name = value(form, 'name'), price = value(form, 'price'), monthly = value(form, 'monthly'), note = value(form, 'note');
  const cta = value(form, 'cta'), highlight = Number(form.get('highlight') === '1');
  if (!name || name.length > 40 || price.length > 30 || monthly.length > 30 || note.length > 120 || cta.length > 30)
    throw new CatalogError('Nome até 40, preço e mensalidade até 30, frase até 120 e botão até 30 caracteres.');
  const features = planFeatures(text(form, 'features'));
  const link = noticeLink(value(form, 'link'));
  if (link === undefined) throw new CatalogError('Use um link da loja (começando com /) ou um endereço https.');
  if (!id && ((await db.prepare('SELECT count(*) n FROM store_plans').first<{ n: number }>())?.n ?? 0) >= maxPlans)
    throw new CatalogError('Use até 4 planos.');
  // Só um plano em destaque ("Mais escolhido"): marcar um tira o destaque dos outros.
  const statements = highlight ? [db.prepare('UPDATE store_plans SET highlight=0 WHERE highlight=1 AND id<>?').bind(id)] : [];
  const save = id
    ? db.prepare('UPDATE store_plans SET name=?,price=?,monthly=?,note=?,features=?,highlight=?,cta=?,link=? WHERE id=?')
      .bind(name, price, monthly, note, features, highlight, cta, link, id)
    : db.prepare(`INSERT INTO store_plans(id,name,price,monthly,note,features,highlight,cta,link,position) VALUES(?,?,?,?,?,?,?,?,?,${next(table)})`)
      .bind(crypto.randomUUID(), name, price, monthly, note, features, highlight, cta, link);
  const results = await db.batch([...statements, save]);
  return changed(results[results.length - 1]!, label);
}

/** Tudo para a tela (inclui o que está desligado). */
export async function siteBlocksAdmin(db: D1Database) {
  const [portfolio, plans] = await db.batch([
    db.prepare(`SELECT * FROM store_portfolio ORDER BY ${blockOrder}`),
    db.prepare(`SELECT * FROM store_plans ORDER BY ${blockOrder}`),
  ]);
  return {
    portfolio: (portfolio?.results ?? []) as PortfolioItem[],
    plans: (plans?.results ?? []) as PlanCard[],
    options: await options(db),
  };
}
