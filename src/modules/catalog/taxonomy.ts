import { searchMetadata } from '../shop/optimization.ts';
import { branchCategories } from '../shop/demo.ts';
import { categoryOrder, tagOrder } from './order.ts';
import { CatalogError } from './input.ts';

export type Term = { id: string; name: string; slug: string };
export type Category = Term & { parent_id: string | null; seo_title: string; seo_description: string; is_featured: number; image_id?: string | null };
/** home_style: 0 não aparece, 1 cartão de coleção, 2 Compre o look (foto + produtos da tag). */
export type Tag = Term & { badge?: number; position?: number | null; image_id?: string | null; home_style?: number; blurb?: string };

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
/** Coleção da página inicial na tag: onde aparece, foto e texto curto. Cartão e look precisam de foto. */
function collection(form: FormData, picture: string | null): [number, string | null, string] {
  const style = Number(form.get('home_style') ?? 0);
  if (![0, 1, 2].includes(style)) throw new CatalogError('Escolha onde a coleção aparece.');
  const blurb = String(form.get('blurb') ?? '').trim();
  if (blurb.length > 120) throw new CatalogError('Escreva o texto da coleção com até 120 caracteres.');
  if (style && !picture) throw new CatalogError('Escolha uma foto para a coleção aparecer na página inicial.');
  return [style, picture, blurb];
}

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
        if (form.has('home_style')) {
          fields.push('home_style=?', 'image_id=?', 'blurb=?');
          args.push(...collection(form, picture));
        }
      }
      const update = db.prepare(`UPDATE ${type} SET ${fields.join(',')} WHERE id=?`).bind(...args, id);
      const result = await update.run();
      if (!result.meta.changes) throw new CatalogError('Item indisponível.');
    } else {
      const newId = crypto.randomUUID();
      const insert = type === 'categories'
        ? db.prepare('INSERT INTO categories(id,name,slug,is_featured,parent_id,image_id) VALUES(?,?,?,?,?,?)')
          .bind(newId, name, slug, Number(form.get('featured_category') === '1'), parent, picture)
        : db.prepare('INSERT INTO tags(id,name,slug,badge,home_style,image_id,blurb) VALUES(?,?,?,?,?,?,?)').bind(newId, name, slug, badge, ...collection(form, picture));
      await insert.run();
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('invalid_category_parent'))
      throw new CatalogError('Escolha uma categoria principal válida. Uma categoria com subcategorias precisa continuar como principal.');
    if (error instanceof Error && error.message.includes('UNIQUE')) throw new CatalogError('Já existe um item com esse nome.');
    throw error;
  }
}
