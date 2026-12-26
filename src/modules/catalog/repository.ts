import { CatalogError, costInCents, maxProductPhotos, priceInCents, readDraft } from './input.ts';
import { demoLink } from '../shop/site-home.ts';
import { searchMetadata } from '../shop/optimization.ts';
import { collectionOrder } from './order.ts';
import { approvedHttpsLink, socialChannels, value } from '../admin/settings.ts';
import { maxDescription, readContent, type ProductContent } from './content.ts';

export const labels = { draft: 'Rascunho', published: 'Ativo', archived: 'Arquivado' };
export type Product = {
  id: string;
  name: string;
  description: string;
  material?: string;
  brand?: string | null;
  seo_title: string;
  seo_description: string;
  status: keyof typeof labels;
  price_cents: number;
  compare_at_cents: number | null;
  /** Custo (só no painel). */
  cost_cents?: number | null;
  monthly_cents?: number | null;
  no_delivery?: number;
  demo_url?: string | null;
  option_label?: string | null;
  category_id: string | null;
  video_id: string | null;
  revision: number;
  collection_position: number | null;
  shopee_url: string | null;
  cover_id: string | null;
  units: number;
  variants: number;
} & Partial<ProductContent>;
export type Variant = {
  id: string;
  product_id: string;
  name: string;
  sku: string;
  color: string;
  size: string;
  stock: number;
  available: number;
  price_cents?: number | null;
  compare_at_cents?: number | null;
  monthly_cents?: number | null;
};
export type Movement = { sku: string; delta: number; reason: string; created_at: string };

/** Variação por Tamanho (padrão, null) ou por Tipo (planos, modelos, voltagens…). */
export function optionLabel(form: FormData) {
  return form.get('option_label') === 'Tipo' ? 'Tipo' : null;
}

export async function catalog(db: D1Database, storefrontOrder = false) {
  const result = await db
    .prepare(
      `SELECT p.*, SUM(v.stock) units, COUNT(v.id) variants
    FROM products p JOIN variants v ON v.product_id=p.id AND v.removed_at IS NULL
    WHERE p.deleted_at IS NULL
    GROUP BY p.id ORDER BY ${storefrontOrder ? collectionOrder : 'p.updated_at DESC, p.rowid DESC'}`,
    )
    .all<Product>();
  return result.results;
}
export async function inventory(db: D1Database, id?: string, includeArchived = false) {
  const sql = `SELECT v.*, v.stock-v.reserved AS available, p.name FROM variants v JOIN products p ON p.id=v.product_id
    WHERE p.deleted_at IS NULL AND v.removed_at IS NULL AND ${id ? 'p.id=?' : includeArchived ? '1' : "p.status <> 'archived'"} ORDER BY ${id ? 'v.rowid' : 'v.stock, p.name, v.sku'}`;
  // Um produto (editor, duplicar): na ordem em que as variações foram cadastradas; a primeira é a principal.
  const stmt = db.prepare(sql);
  return (await (id ? stmt.bind(id) : stmt).all<Variant>()).results;
}
export async function history(db: D1Database) {
  return (
    await db
      .prepare(
        `SELECT v.sku, m.* FROM stock_movements m JOIN variants v ON v.id=m.variant_id
     ORDER BY m.id DESC LIMIT 12`,
      )
      .all<Movement>()
  ).results;
}

export async function changeStock(db: D1Database, form: FormData) {
  const qty = value(form, 'quantity');
  const kind = value(form, 'kind');
  const reason = value(form, 'reason');
  const requestId = value(form, 'request_id');
  if (!/^[0-9a-f-]{36}$/.test(requestId)) throw new CatalogError('Recarregue a tela de estoque.');
  if (!/^[1-9]\d{0,5}$/.test(qty) || !['in', 'out'].includes(kind) || !reason || reason.length > 160)
    throw new CatalogError('Informe uma quantidade inteira positiva e o motivo da movimentação.');
  try {
    const result = await db
      .prepare(
        `INSERT INTO stock_movements (request_id, variant_id, delta, reason)
      SELECT ?, v.id, ?, ? FROM variants v JOIN products p ON p.id=v.product_id
      WHERE v.id=? AND p.status <> 'archived' AND p.deleted_at IS NULL AND v.removed_at IS NULL`,
      )
      .bind(requestId, Number(qty) * (kind === 'in' ? 1 : -1), reason, value(form, 'variant'))
      .run();
    if (!result.meta.changes) throw new CatalogError('Variação indisponível.');
  } catch (e) {
    if (e instanceof Error && e.message.includes('stock_movements.request_id'))
      throw new CatalogError('Ajuste já registrado. O saldo não foi alterado novamente.');
    if (e instanceof Error && e.message.includes('reserved BETWEEN'))
      throw new CatalogError('A saída excede o saldo disponível após as reservas.');
    if (e instanceof Error && e.message.includes('CHECK constraint'))
      throw new CatalogError('O saldo deve ficar entre 0 e 999999 unidades. Confira a movimentação.');
    throw e;
  }
}

export async function saveProduct(
  db: D1Database,
  form: FormData,
  id?: string,
  imageInserts: D1PreparedStatement[] = [],
  video?: string | null,
) {
  const draft = readDraft(form);
  const promotion = value(form, 'promotion_price');
  const price = promotion ? priceInCents(promotion) : draft.price;
  if (promotion && price >= draft.price)
    throw new CatalogError('O preço promocional deve ser menor que o preço normal.');
  const regularPrice = promotion ? draft.price : null;
  const cost = costInCents(value(form, 'cost'));
  const productId = id ?? crypto.randomUUID();
  const status = value(form, 'status');
  const description = value(form, 'description');
  const material = value(form, 'material').replace(/\s+/g, ' ');
  if (material.length > 120) throw new CatalogError('Escreva o material com até 120 caracteres.');
  const brand = value(form, 'brand').replace(/\s+/g, ' ') || null;
  if (brand && brand.length > 60) throw new CatalogError('Escreva a marca com até 60 caracteres.');
  const seo = searchMetadata(form, 'seo_');
  const cover = value(form, 'cover') || null;
  const category = value(form, 'category_id') || null;
  const shopee = value(form, 'shopee_url');
  const shopeeUrl = shopee ? approvedHttpsLink(shopee, socialChannels.shopee.domains) : null;
  if (shopee && !shopeeUrl) throw new CatalogError('Informe um link HTTPS válido da Shopee.');
  const position = value(form, 'collection_position');
  if (position && !/^[1-9]\d{0,3}$/.test(position))
    throw new CatalogError('Informe uma posição entre 1 e 9999 ou deixe o campo vazio.');
  const collectionPosition = position ? Number(position) : null;
  const tags = [...new Set(form.getAll('tag').map(String))];
  if (tags.length > 20) throw new CatalogError('Selecione até 20 tags por produto.');
  const content = readContent(form);
  if (content.sizes_image_id && !await db.prepare('SELECT 1 FROM media WHERE id=?').bind(content.sizes_image_id).first())
    throw new CatalogError('Selecione uma imagem de medidas da biblioteca.');
  if (!Object.hasOwn(labels, status) || description.length > maxDescription)
    throw new CatalogError('Confira a descrição e a situação.');
  const gallery = [...new Set(form.getAll('gallery').map(String))].filter((key) => key !== cover);
  if (!cover && !gallery.length) throw new CatalogError('Adicione pelo menos uma foto ao produto.');
  if (gallery.length + Number(cover !== null) > maxProductPhotos)
    throw new CatalogError('O produto pode ter até oito fotos, incluindo a capa.');
  if (gallery.some((key) => !/^[a-f0-9-]{36}$/.test(key)))
    throw new CatalogError('Selecione fotos válidas da biblioteca.');
  const current = id ? await inventory(db, id) : [];
  const ids = form.getAll('variant_id').map(String);
  const removed = form.getAll('remove_variant').map(String);
  const supplied = [...ids.filter(Boolean), ...removed];
  if (
    ids.length !== draft.variants.length ||
    (id && !current.length) ||
    current.length !== supplied.length ||
    new Set(supplied).size !== supplied.length ||
    !current.every((v) => supplied.includes(v.id))
  ) {
    throw new CatalogError('As variações mudaram. Reabra o produto para atualizar os dados.');
  }
  const revision = value(form, 'revision');
  if (id && !/^\d+$/.test(revision)) throw new CatalogError('Reabra o produto antes de salvar.');
  const fields = [draft.name, price, status, description, material, cover, regularPrice, category,
    content.summary, content.specs, content.sizes, content.sizes_image_id, content.care, content.returns,
    content.weight_g, content.length_cm, content.width_cm, content.height_cm, brand, draft.monthly,
    Number(form.get('no_delivery') === '1'), demoLink(String(form.get('demo_url') ?? '')), optionLabel(form)];
  const changes = [
    ...imageInserts,
    id
      ? db
          .prepare(
            `UPDATE products SET name=?,price_cents=?,status=?,description=?,material=?,cover_id=?,compare_at_cents=?,category_id=?,
        summary=?,specs=?,sizes=?,sizes_image_id=?,care=?,returns=?,weight_g=?,length_cm=?,width_cm=?,height_cm=?,brand=?,monthly_cents=?,no_delivery=?,demo_url=?,option_label=?,
        seo_title=coalesce(?,seo_title),seo_description=coalesce(?,seo_description),
        video_id=CASE WHEN ? THEN ? ELSE video_id END,
        collection_position=CASE WHEN ? THEN ? ELSE collection_position END,
        shopee_url=CASE WHEN ? THEN ? ELSE shopee_url END,
        cost_cents=CASE WHEN ? THEN ? ELSE cost_cents END,
        updated_at=CURRENT_TIMESTAMP,revision=? WHERE id=?`,
          )
          .bind(...fields, form.has('seo_title') ? seo.title : null, form.has('seo_description') ? seo.description : null, Number(video !== undefined), video ?? null, Number(form.has('collection_position')), collectionPosition, Number(form.has('shopee_url')), shopeeUrl, Number(form.has('cost')), cost, Number(revision) + 1, id)
      : db
          .prepare(
            `INSERT INTO products(name,price_cents,status,description,material,cover_id,compare_at_cents,category_id,
        summary,specs,sizes,sizes_image_id,care,returns,weight_g,length_cm,width_cm,height_cm,brand,monthly_cents,no_delivery,demo_url,option_label,
        seo_title,seo_description,video_id,collection_position,shopee_url,cost_cents,id,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)`,
          )
          .bind(...fields, seo.title, seo.description, video ?? null, collectionPosition, shopeeUrl, cost, productId),
  ];
  if (id) {
    changes.push(db.prepare('DELETE FROM product_images WHERE product_id=?').bind(id));
    changes.push(db.prepare('DELETE FROM product_tags WHERE product_id=?').bind(id));
  }
  if (tags.length) {
    changes.push(db.prepare(`INSERT INTO product_tags(product_id,tag_id)
      SELECT ?,value FROM json_each(?)`).bind(productId, JSON.stringify(tags)));
  }
  if (gallery.length) {
    changes.push(
      db
        .prepare(
          'INSERT INTO product_images(product_id,media_id,position) SELECT ?, value, CAST(key AS INTEGER) FROM json_each(?)',
        )
        .bind(productId, JSON.stringify(gallery)),
    );
  }
  if (removed.length) {
    const ids = JSON.stringify(removed);
    changes.push(
      db.prepare(`DELETE FROM variants WHERE product_id=? AND id IN (SELECT value FROM json_each(?))
        AND NOT EXISTS (SELECT 1 FROM stock_movements WHERE variant_id=variants.id)
        AND NOT EXISTS (SELECT 1 FROM order_items WHERE variant_id=variants.id)`).bind(productId, ids),
      db.prepare(`UPDATE variants SET removed_at=CURRENT_TIMESTAMP
        WHERE product_id=? AND id IN (SELECT value FROM json_each(?))`).bind(productId, ids),
    );
  }
  draft.variants.forEach((v, i) => {
    const variantId = ids[i];
    // Existing balances are changed only through stock movements, never a stale product form.
    changes.push(
      variantId
        ? db
            .prepare('UPDATE variants SET sku=?,color=?,size=?,price_cents=?,compare_at_cents=?,monthly_cents=? WHERE id=? AND product_id=?')
            .bind(v.sku, v.color, v.size, v.price_cents, v.compare_at_cents, v.monthly_cents, variantId, productId)
        : db
            .prepare('INSERT INTO variants (id,product_id,sku,color,size,stock,price_cents,compare_at_cents,monthly_cents) VALUES (?,?,?,?,?,?,?,?,?)')
            .bind(crypto.randomUUID(), productId, v.sku, v.color, v.size, v.stock, v.price_cents, v.compare_at_cents, v.monthly_cents),
    );
  });
  try {
    await db.batch(changes);
  } catch (e) {
    const msg = e instanceof Error ? e.message : '';
    if (msg.includes('stale_product') || msg.includes('deleted_product'))
      throw new CatalogError('Outra edição foi salva. Reabra o produto para continuar.');
    if (msg.includes('UNIQUE constraint'))
      throw new CatalogError('SKU ou combinação já em uso. Verifique as variações.');
    if (msg.includes('FOREIGN KEY'))
      throw new CatalogError('Confira as imagens, a categoria e as tags selecionadas.');
    throw e;
  }
}


export async function removeProduct(db: D1Database, id: string) {
  await db.batch([
    db.prepare(`UPDATE products SET status='archived',deleted_at=CURRENT_TIMESTAMP,
      cover_id=NULL,feature_banner_id=NULL,video_id=NULL,revision=revision+1,updated_at=CURRENT_TIMESTAMP
      WHERE id=? AND deleted_at IS NULL`).bind(id),
    db.prepare('DELETE FROM product_images WHERE product_id=?').bind(id),
    db.prepare('DELETE FROM product_tags WHERE product_id=?').bind(id),
  ]);
}
