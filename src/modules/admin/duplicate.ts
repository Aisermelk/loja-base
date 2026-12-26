import type { Product, Variant } from '../catalog/repository.ts';
import { specsOf } from '../catalog/content.ts';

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
  form.set('cost', product.cost_cents == null ? '' : price(product.cost_cents));
  if (product.no_delivery) form.set('no_delivery', '1');
  if (product.demo_url) form.set('demo_url', product.demo_url);
  if (product.option_label) form.set('option_label', product.option_label);
  form.set('monthly', product.monthly_cents ? price(product.monthly_cents) : '');
  form.set('status', 'draft');
  form.set('shopee_url', product.shopee_url ?? '');
  form.set('collection_position', '');
  form.set('category_id', product.category_id ?? '');
  for (const tag of tags) form.append('tag', tag);
  form.set('description', product.description);
  form.set('material', product.material ?? '');
  form.set('brand', product.brand ?? '');
  // Conteúdo extra (descrição curta, ficha técnica, medidas, cuidados, trocas e pacote) também é copiado.
  form.set('summary', product.summary ?? '');
  for (const [name, value] of specsOf(product.specs)) { form.append('spec_name', name); form.append('spec_value', value); }
  for (const key of ['sizes', 'sizes_image_id', 'care', 'returns'] as const) form.set(key, product[key] ?? '');
  for (const key of ['weight_g', 'length_cm', 'width_cm', 'height_cm'] as const) form.set(key, product[key] == null ? '' : String(product[key]));
  form.set('seo_title', '');
  form.set('seo_description', '');
  const photos = [...new Set([product.cover_id, ...gallery].filter((id): id is string => !!id))];
  if (photos[0]) form.set('cover', photos[0]);
  for (const id of photos) form.append('gallery', id);
  for (const variant of variants.length ? variants : [undefined]) {
    form.append('variant_id', '');
    form.append('sku', '');
    form.append('color', variant?.color ?? '');
    form.append('size', variant?.size ?? '');
    form.append('stock', '0');
    form.append('variant_price', variant?.price_cents ? price(variant.compare_at_cents ?? variant.price_cents) : '');
    form.append('variant_promo', variant?.compare_at_cents && variant.price_cents ? price(variant.price_cents) : '');
    form.append('variant_monthly', variant?.monthly_cents ? price(variant.monthly_cents) : '');
  }
  return form;
}
