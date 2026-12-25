import { searchMetadata } from '../shop/optimization.ts';
import { branchCategories } from '../shop/demo.ts';
import { categoryOrder, tagOrder } from './order.ts';
import { CatalogError } from './input.ts';

export type Term = { id: string; name: string; slug: string };
export type Category = Term & { parent_id: string | null; seo_title: string; seo_description: string; is_featured: number; image_id?: string | null };
export type Tag = Term & { badge?: number; position?: number | null };

function groupCategories(rows: Category[]) {
  const children = new Map<string, Category[]>();
  for (const row of rows) {
    if (!row.parent_id) continue;
    if (!children.has(row.parent_id)) children.set(row.parent_id, []);
    children.get(row.parent_id)!.push(row);
  }
  return rows.filter(row => !row.parent_id).flatMap(row => [row, ...(children.get(row.id) ?? [])]);
}

export async function taxonomy(db: D1Database) {
  const [categoryRows, tagRows] = await Promise.all([
    db.prepare(`SELECT * FROM categories ORDER BY ${categoryOrder}`).all<Category>(),
    db.prepare(`SELECT * FROM tags ORDER BY ${tagOrder}`).all<Tag>(),
  ]);
  return { categories: groupCategories(categoryRows.results), tags: tagRows.results };
}

export async function usedCategories(db: D1Database, includeFeatured = false, branch?: string | null) {
  const rows = await db.prepare(`WITH visible AS (
    SELECT c.id,c.parent_id FROM categories c WHERE ((?=1 AND c.is_featured=1) OR EXISTS (
      SELECT 1 FROM products p WHERE p.category_id=c.id AND p.status='published' AND p.deleted_at IS NULL
    ))${branchCategories(branch)}
  )
  SELECT * FROM categories WHERE id IN (SELECT id FROM visible UNION SELECT parent_id FROM visible)
  ORDER BY ${categoryOrder}`).bind(Number(includeFeatured)).all<Category>();
  return groupCategories(rows.results);
}

/** image: foto já gravada na Biblioteca (envio novo); sem ela, vale a escolha da Biblioteca no formulário. */
export async function saveTerm(db: D1Database, form: FormData, image?: string) {
  const type = form.get('type');
  if (type !== 'categories' && type !== 'tags') throw new CatalogError('Selecione categoria ou tag.');
  const name = String(form.get('name') ?? '').trim();
  const slug = name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!slug || name.length > 60) throw new CatalogError('Informe um nome de até 60 caracteres.');
  const id = String(form.get('term_id') ?? '');
  const parent = String(form.get('parent_id') ?? '') || null;
  const picture = image ?? (String(form.get('image_id') ?? '') || null);
  if (picture && !image && !await db.prepare('SELECT 1 FROM media WHERE id=?').bind(picture).first())
    throw new CatalogError('Selecione uma imagem válida da Biblioteca.');
  const badge = Number(form.get('badge') === '1');
  try {
    if (id) {
      const fields = ['name=?', 'slug=?'];
      const args: (string | number | null)[] = [name, slug];
      if (type === 'categories') {
        if (form.has('category_settings') || form.has('seo_title') || form.has('seo_description')) {
          fields.push('seo_title=?', 'seo_description=?');
          args.push(...Object.values(searchMetadata(form, 'seo_')));
        }
        if (form.has('category_settings')) {
          fields.push('is_featured=?', 'image_id=?');
          args.push(Number(form.get('featured_category') === '1'), picture);
        }
        if (form.has('parent_id')) {
          fields.push('storefront_position=CASE WHEN parent_id IS NOT ? THEN NULL ELSE storefront_position END', 'parent_id=?');
          args.push(parent, parent);
        }
      }
      if (type === 'tags' && form.has('tag_settings')) {
        fields.push('badge=?');
        args.push(badge);
      }
      const update = db.prepare(`UPDATE ${type} SET ${fields.join(',')} WHERE id=?`).bind(...args, id);
      const result = await update.run();
      if (!result.meta.changes) throw new CatalogError('Item indisponível.');
    } else {
      const newId = crypto.randomUUID();
      const insert = type === 'categories'
        ? db.prepare('INSERT INTO categories(id,name,slug,is_featured,parent_id,image_id) VALUES(?,?,?,?,?,?)')
          .bind(newId, name, slug, Number(form.get('featured_category') === '1'), parent, picture)
        : db.prepare('INSERT INTO tags(id,name,slug,badge) VALUES(?,?,?,?)').bind(newId, name, slug, badge);
      await insert.run();
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('invalid_category_parent'))
      throw new CatalogError('Escolha uma categoria principal válida. Uma categoria com subcategorias precisa continuar como principal.');
    if (error instanceof Error && error.message.includes('UNIQUE')) throw new CatalogError('Já existe um item com esse nome.');
    throw error;
  }
}
