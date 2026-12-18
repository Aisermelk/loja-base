import { CatalogError } from '../catalog/input.ts';
import { deleteImage, discardStagedImages, insertImage, stageImage, thumbSuffix } from './media.ts';
import { value } from './settings.ts';

export async function saveHighlight(env: Env, form: FormData) {
  const id = value(form, 'id');
  if (form.get('action') === 'delete') {
    const result = await env.DB.prepare('DELETE FROM storefront_highlights WHERE id=?').bind(id).run();
    if (!result.meta.changes) throw new CatalogError('Destaque indisponível.');
    return;
  }

  if (id && !await env.DB.prepare('SELECT 1 FROM storefront_highlights WHERE id=?').bind(id).first())
    throw new CatalogError('Destaque indisponível.');
  const title = value(form, 'title');
  const position = value(form, 'position') || '0';
  if (!title || title.length > 120 || !/^\d{1,4}$/.test(position))
    throw new CatalogError('Confira o título e a posição do destaque.');
  const product = value(form, 'product_id') || null;
  if (product && !await env.DB.prepare('SELECT 1 FROM products WHERE id=? AND deleted_at IS NULL').bind(product).first())
    throw new CatalogError('Selecione um produto disponível.');
  const upload = form.get('image_upload');
  const staged = upload && (typeof upload === 'string' || upload.size) ? await stageImage(env.MEDIA, upload, form.get('image_upload' + thumbSuffix)) : null;
  try {
    const image = staged?.id ?? (value(form, 'image_id') || null);
    if (!image && !product) throw new CatalogError('Vincule um produto ou adicione uma imagem.');
    if (image && !staged && !await env.DB.prepare('SELECT 1 FROM media WHERE id=?').bind(image).first())
      throw new CatalogError('Selecione uma imagem válida da Biblioteca.');
    const statement = id
      ? env.DB.prepare('UPDATE storefront_highlights SET title=?,image_id=?,product_id=?,position=? WHERE id=?')
      : env.DB.prepare('INSERT INTO storefront_highlights(title,image_id,product_id,position,id) VALUES(?,?,?,?,?)');
    const update = statement.bind(title, image, product, Number(position), id || crypto.randomUUID());
    const result = (await env.DB.batch([...(staged ? [insertImage(env.DB, staged)] : []), update])).at(-1);
    if (!result?.meta.changes) {
      if (staged) await deleteImage(env, staged.id);
      throw new CatalogError('Destaque indisponível.');
    }
  } catch (error) {
    if (staged) await discardStagedImages(env, [staged]);
    throw error;
  }
}
