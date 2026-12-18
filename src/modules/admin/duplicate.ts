import type { Product, Variant } from '../catalog/repository.ts';

const price = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');

// Monta o formulário de um produto novo a partir de outro, já preenchido.
// A cópia nasce como rascunho, sem estoque e com os SKUs em branco, porque o SKU é
// único na loja. Fotos, categoria, tags, preços, cores e tamanhos são aproveitados.
export function duplicateForm(product: Product, variants: Variant[], gallery: string[], tags: string[]) {
  const form = new FormData();
  form.set('revision', '0');
  form.set('name', ('Cópia de ' + product.name).slice(0, 120));
  form.set('price', price(product.compare_at_cents ?? product.price_cents));
  form.set('promotion_price', product.compare_at_cents ? price(product.price_cents) : '');
  form.set('status', 'draft');
  form.set('shopee_url', product.shopee_url ?? '');
  form.set('collection_position', '');
  form.set('category_id', product.category_id ?? '');
  for (const tag of tags) form.append('tag', tag);
  form.set('description', product.description);
  form.set('seo_title', '');
  form.set('seo_description', '');
  form.set('personalization_label', product.personalization_label ?? '');
  form.set('personalization_max', String(product.personalization_max ?? 30));
  if (product.personalization_required) form.set('personalization_required', '1');
  const photos = [...new Set([product.cover_id, ...gallery].filter((id): id is string => !!id))];
  if (photos[0]) form.set('cover', photos[0]);
  for (const id of photos) form.append('gallery', id);
  for (const variant of variants.length ? variants : [undefined]) {
    form.append('variant_id', '');
    form.append('sku', '');
    form.append('color', variant?.color ?? '');
    form.append('size', variant?.size ?? '');
    form.append('stock', '0');
  }
  return form;
}
