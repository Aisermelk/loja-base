import { CatalogError } from './input.ts';

export const collectionOrder = 'p.collection_position ASC NULLS LAST, p.created_at DESC, p.rowid DESC';
export const highlightOrder = 'position, rowid DESC';
export const noticeOrder = 'position, rowid DESC';
export const tagOrder = 'position ASC NULLS LAST, name COLLATE NOCASE, id';
export const categoryOrder = 'storefront_position ASC NULLS LAST, is_featured DESC, name COLLATE NOCASE, id';

const queries = {
  products: {
    table: 'products',
    filter: 'WHERE deleted_at IS NULL',
    order: collectionOrder,
    position: 'collection_position',
    revision: ', revision=revision+1',
  },
  categories: {
    table: 'categories',
    filter: 'WHERE parent_id IS ?',
    order: categoryOrder,
    position: 'storefront_position',
    revision: '',
  },
  highlights: {
    table: 'storefront_highlights',
    filter: '',
    order: highlightOrder,
    position: 'position',
    revision: '',
  },
  notices: {
    table: 'store_notices',
    filter: '',
    order: noticeOrder,
    position: 'position',
    revision: '',
  },
  benefits: {
    table: 'store_benefits',
    filter: '',
    order: 'position, rowid',
    position: 'position',
    revision: '',
  },
  ranges: {
    table: 'price_ranges',
    filter: '',
    order: 'position, min_cents, rowid',
    position: 'position',
    revision: '',
  },
  faqs: { table: 'store_faqs', filter: '', order: 'position, rowid', position: 'position', revision: '' },
  steps: { table: 'store_steps', filter: '', order: 'position, rowid', position: 'position', revision: '' },
  reviews: { table: 'store_reviews', filter: '', order: 'position, rowid', position: 'position', revision: '' },
  portfolio: { table: 'store_portfolio', filter: '', order: 'position, rowid', position: 'position', revision: '' },
  plans: { table: 'store_plans', filter: '', order: 'position, rowid', position: 'position', revision: '' },
  pages: {
    table: 'store_pages',
    filter: '',
    order: 'position ASC NULLS LAST, rowid',
    position: 'position',
    revision: '',
  },
  tags: {
    table: 'tags',
    filter: '',
    order: tagOrder,
    position: 'position',
    revision: '',
  },
};
export const orderGroups = Object.keys(queries) as Group[];
export type Group = keyof typeof queries;

export async function orderItems(db: D1Database, group: Group, parent: string | null = null) {
  const { table, filter, order } = queries[group];
  const label = { highlights: 'title', notices: 'text', benefits: 'title', ranges: 'label', pages: 'title', faqs: 'question', steps: 'title', reviews: 'name' }[group as string] ?? 'name';
  const query = db.prepare(`SELECT id,${label} AS name FROM ${table} p ${filter} ORDER BY ${order}`);
  const result = await (group === 'categories' ? query.bind(parent) : query).all<{ id: string; name: string }>();
  return result.results;
}

function readIds(value: FormDataEntryValue | null): string[] {
  if (typeof value === 'string') {
    try {
      const ids: unknown = JSON.parse(value);
      if (Array.isArray(ids) && ids.length >= 2 && ids.length <= 9999 &&
        ids.every(id => typeof id === 'string' && id.length > 0 && id.length <= 120) &&
        new Set(ids).size === ids.length) return ids;
    } catch {
      // Invalid JSON is handled below.
    }
  }
  throw new CatalogError('A ordem enviada é inválida. Abra a lista e tente novamente.');
}

export async function saveOrder(db: D1Database, group: Group, form: FormData, parent: string | null = null) {
  const before = readIds(form.get('previous_order'));
  const ordered = readIds(form.get('item_order'));
  const initial = new Set(before);
  if (ordered.length !== before.length || ordered.some(id => !initial.has(id)))
    throw new CatalogError('A lista de itens mudou. Abra a lista e tente novamente.');

  const { table, filter, order, position, revision } = queries[group];
  const result = await db.prepare(`WITH
    snapshot AS MATERIALIZED (
      SELECT json_group_array(id) AS ids FROM (SELECT id FROM ${table} p ${filter} ORDER BY ${order})
    ),
    positions AS MATERIALIZED (
      SELECT value AS id, CAST(key AS INTEGER)+1 AS new_position FROM json_each(?)
    )
    UPDATE ${table} SET ${position}=positions.new_position${revision}
    FROM positions WHERE ${table}.id=positions.id AND (SELECT ids FROM snapshot)=?`)
    .bind(...(group === 'categories' ? [parent] : []), JSON.stringify(ordered), JSON.stringify(before)).run();
  if (result.meta.changes !== ordered.length)
    throw new CatalogError('A lista ou a ordem mudou. Confira a lista atual antes de salvar novamente.');
}
