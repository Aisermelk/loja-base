// Páginas próprias da loja (Trocas, Guia de tamanhos…): link no rodapé, endereço /pagina/<slug>/.
export type StorePage = { id: string; slug: string; title: string; body: string; position: number | null; active: number; footer_column: 1 | 2 };
/** Nomes das duas colunas de páginas no rodapé (Configurações › Páginas › Colunas do rodapé). */
export type FooterColumns = { first: string; second: string };
export const defaultColumns: FooterColumns = { first: 'Atendimento', second: 'Informações' };

export async function footerColumns(db: D1Database): Promise<FooterColumns> {
  const raw = await db.prepare("SELECT value FROM integration_settings WHERE name='footer_columns'").first<string>('value');
  try { const saved = raw ? JSON.parse(raw) as Partial<FooterColumns> : {}; return { first: saved.first || defaultColumns.first, second: saved.second || defaultColumns.second }; }
  catch { return defaultColumns; }
}
export const pageOrder = 'position ASC NULLS LAST, rowid';

export async function footerPages(db: D1Database) {
  return (await db.prepare(`SELECT slug,title,footer_column FROM store_pages WHERE active=1 ORDER BY ${pageOrder} LIMIT 12`)
    .all<Pick<StorePage, 'slug' | 'title' | 'footer_column'>>()).results;
}

export async function pageBySlug(db: D1Database, slug: string) {
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) return null;
  return db.prepare('SELECT * FROM store_pages WHERE slug=? AND active=1').bind(slug).first<StorePage>();
}

/** Texto simples em blocos: linha com "## " vira subtítulo, linhas com "- " viram lista, o resto são parágrafos. */
export function pageBlocks(body: string) {
  type Block = { kind: 'heading' | 'paragraph'; text: string } | { kind: 'list'; items: string[] };
  const blocks: Block[] = [];
  for (const chunk of body.replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = chunk.split('\n').map(line => line.trim()).filter(Boolean);
    if (!lines.length) continue;
    if (lines.every(line => line.startsWith('- '))) { blocks.push({ kind: 'list', items: lines.map(line => line.slice(2)) }); continue; }
    if (lines[0]!.startsWith('## ')) {
      blocks.push({ kind: 'heading', text: lines[0]!.slice(3) });
      if (lines.length > 1) blocks.push({ kind: 'paragraph', text: lines.slice(1).join('\n') });
      continue;
    }
    blocks.push({ kind: 'paragraph', text: lines.join('\n') });
  }
  return blocks;
}

export function slugify(text: string) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}
