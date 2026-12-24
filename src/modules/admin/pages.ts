import { CatalogError } from '../catalog/input.ts';
import { pageOrder, slugify, type StorePage } from '../shop/pages.ts';
import { value } from './settings.ts';

const reserved = new Set(['admin', 'api', 'conta', 'carrinho', 'checkout', 'pedido', 'produto', 'favoritos', 'fotos', 'videos']);

export async function adminPages(db: D1Database) {
  return (await db.prepare(`SELECT * FROM store_pages ORDER BY ${pageOrder}`).all<StorePage>()).results;
}

export async function savePage(db: D1Database, form: FormData) {
  const action = String(form.get('action') ?? '');
  const id = value(form, 'id');
  const changed = (result: D1Result) => { if (!result.meta.changes) throw new CatalogError('Página indisponível.'); };
  if (action === 'delete') return changed(await db.prepare('DELETE FROM store_pages WHERE id=?').bind(id).run());
  if (action === 'toggle')
    return changed(await db.prepare('UPDATE store_pages SET active=? WHERE id=?').bind(Number(form.get('active') === '1'), id).run());
  if (action === 'columns') {
    const first = value(form, 'first'), second = value(form, 'second');
    if (!first || !second || first.length > 30 || second.length > 30) throw new CatalogError('Dê um nome de até 30 caracteres a cada coluna.');
    await db.prepare(`INSERT INTO integration_settings(name,value) VALUES('footer_columns',?)
      ON CONFLICT(name) DO UPDATE SET value=excluded.value`).bind(JSON.stringify({ first, second })).run();
    return;
  }
  const column = value(form, 'footer_column') === '2' ? 2 : 1;
  const title = value(form, 'title');
  const body = String(form.get('body') ?? '').replace(/\r/g, '').trim();
  const slug = slugify(value(form, 'slug') || title);
  if (!title || title.length > 80) throw new CatalogError('Informe o título (até 80 caracteres).');
  if (body.length > 20000) throw new CatalogError('O texto pode ter até 20 mil caracteres.');
  if (!slug || reserved.has(slug)) throw new CatalogError('Escolha outro endereço para a página.');
  try {
    changed(id
      ? await db.prepare('UPDATE store_pages SET title=?,slug=?,body=?,footer_column=? WHERE id=?').bind(title, slug, body, column, id).run()
      : await db.prepare(`INSERT INTO store_pages(id,slug,title,body,footer_column,position)
        VALUES(?,?,?,?,?,(SELECT min(9999, coalesce(max(position), 0) + 1) FROM store_pages))`).bind(crypto.randomUUID(), slug, title, body, column).run());
  } catch (error) {
    if (error instanceof Error && /UNIQUE/i.test(error.message)) throw new CatalogError('Já existe uma página com o endereço /pagina/' + slug + '/.');
    throw error;
  }
}
