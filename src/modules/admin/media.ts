import { CatalogError } from '../catalog/input.ts';

export type Media = { id: string; name: string; mime: string; bytes: number };
export const maxBytes = 5 * 1024 * 1024;
// Miniatura gerada pelo navegador do painel. Fica ao lado da foto original no R2.
export const maxThumbBytes = 1024 * 1024;
export const thumbSuffix = '__thumb';
export const photoKey = (id: string) => 'catalog/' + id;
export const thumbKey = (id: string) => 'thumbs/' + id;
export type Upload = { file: FormDataEntryValue | null; thumb?: FormDataEntryValue | null };

export function hasUpload(entry: FormDataEntryValue | null | undefined): entry is File | string {
  return typeof entry === 'string' ? entry !== '' : !!entry && entry.size > 0;
}

// Junta cada foto à sua miniatura, na mesma ordem em que o navegador as enviou.
// Se a quantidade não bater (navegador antigo, script bloqueado), as fotos seguem sem miniatura.
export function uploadsWithThumbs(form: FormData, name: string): Upload[] {
  const files = form.getAll(name).filter(hasUpload);
  const thumbs = form.getAll(name + thumbSuffix).filter(hasUpload);
  return files.map((file, index) => ({ file, thumb: thumbs.length === files.length ? thumbs[index] : null }));
}
export function detectImage(data: Uint8Array) {
  const at = (offset: number, ...bytes: number[]) => bytes.every((b, i) => data[offset + i] === b);
  if (data.length < 24) return null;
  if (at(0, 137, 80, 78, 71, 13, 10, 26, 10) && at(12, 73, 72, 68, 82)) return 'image/png';
  if (at(0, 255, 216, 255) && at(data.length - 2, 255, 217)) return 'image/jpeg';
  if (at(0, 82, 73, 70, 70) && at(8, 87, 69, 66, 80, 86, 80, 56)) return 'image/webp';
  return null;
}
async function readThumb(thumb: FormDataEntryValue | null | undefined) {
  if (!thumb || typeof thumb === 'string' || thumb.size < 1 || thumb.size > maxThumbBytes) return null;
  const data = new Uint8Array(await thumb.arrayBuffer());
  const mime = detectImage(data);
  return mime && mime === thumb.type ? { data, mime } : null;
}

export async function stageImage(bucket: R2Bucket, file: FormDataEntryValue | null, thumb?: FormDataEntryValue | null) {
  if (!file || typeof file === 'string' || file.size < 1)
    throw new CatalogError('Escolha um arquivo de imagem.');
  if (file.size > maxBytes) throw new CatalogError('A foto ultrapassa o limite de 5 MB.');
  const data = new Uint8Array(await file.arrayBuffer());
  const mime = detectImage(data);
  if (!mime || mime !== file.type) throw new CatalogError('Envie uma imagem JPG, PNG ou WebP válida.');
  const small = await readThumb(thumb);
  const id = crypto.randomUUID();
  await bucket.put(photoKey(id), data, { httpMetadata: { contentType: mime } });
  if (small) {
    try {
      await bucket.put(thumbKey(id), small.data, { httpMetadata: { contentType: small.mime } });
    } catch (error) {
      await bucket.delete(photoKey(id));
      throw error;
    }
  }
  return { id, name: file.name.slice(0, 120), mime, bytes: file.size };
}

export function insertImage(db: D1Database, image: Media) {
  return db.prepare('INSERT INTO media (id,name,mime,bytes) VALUES (?,?,?,?)')
    .bind(image.id, image.name, image.mime, image.bytes);
}

export async function discardStagedImages(env: Env, images: Media[]) {
  for (const image of images) {
    try {
      const saved = await env.DB.prepare('SELECT 1 FROM media WHERE id=?').bind(image.id).first();
      if (!saved) await env.MEDIA.delete([photoKey(image.id), thumbKey(image.id)]);
    } catch {
      console.error('Não foi possível remover uma imagem temporária.');
    }
  }
}

export const maxLibraryUploads = 12;

export async function upload(env: Env, form: FormData) {
  const uploads = uploadsWithThumbs(form, 'image');
  if (!uploads.length) throw new CatalogError('Escolha um arquivo de imagem.');
  if (uploads.length > maxLibraryUploads)
    throw new CatalogError('Envie até ' + maxLibraryUploads + ' imagens por vez.');
  const staged: Media[] = [];
  try {
    for (const item of uploads) staged.push(await stageImage(env.MEDIA, item.file, item.thumb));
    await env.DB.batch(staged.map(image => insertImage(env.DB, image)));
  } catch (error) {
    await discardStagedImages(env, staged);
    throw error;
  }
  return staged.length;
}

const productUsesImage = `EXISTS(SELECT 1 FROM products WHERE cover_id=media.id)
  OR EXISTS(SELECT 1 FROM product_images WHERE media_id=media.id)`;

export async function library(db: D1Database) {
  return (await db.prepare(`SELECT *, (${productUsesImage}) AS in_use,
    EXISTS(SELECT 1 FROM store_settings WHERE logo_id=media.id) AS is_logo,
    EXISTS(SELECT 1 FROM storefront_highlights WHERE image_id=media.id OR mobile_image_id=media.id) AS is_feature_banner,
    (EXISTS(SELECT 1 FROM categories WHERE image_id=media.id) OR EXISTS(SELECT 1 FROM tags WHERE image_id=media.id)) AS is_category,
    (EXISTS(SELECT 1 FROM price_ranges WHERE image_id=media.id) OR EXISTS(SELECT 1 FROM store_about WHERE image_id=media.id)
      OR EXISTS(SELECT 1 FROM store_portfolio WHERE image_id=media.id)) AS is_block
    FROM media ORDER BY created_at DESC, rowid DESC`).all<Media & { in_use: number; is_logo: number; is_feature_banner: number; is_category: number; is_block: number }>()).results;
}

async function clearDeletedImages(env: Env, ids: string[]) {
  if (!ids.length) return;
  try {
    await env.MEDIA.delete(ids.flatMap(id => [photoKey(id), thumbKey(id)]));
    await env.DB.prepare('DELETE FROM media_deletions WHERE id IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(ids)).run();
  } catch {
    console.error('A remoção de imagens no R2 será tentada novamente.');
  }
}

export async function deleteImage(env: Env, id: string) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))
    throw new CatalogError('Selecione uma foto válida.');

  try {
    await env.DB.prepare('DELETE FROM media WHERE id=?').bind(id).run();
  } catch (error) {
    if (error instanceof Error && error.message.includes('media_last_photo'))
      throw new CatalogError('Esta é a última foto de um produto. Adicione outra foto a ele antes de excluir.');
    throw error;
  }
  const queued = await env.DB.prepare('SELECT id FROM media_deletions WHERE id=?').bind(id).first();
  if (queued) await clearDeletedImages(env, [id]);
}

export async function retryMediaDeletions(env: Env) {
  const queued = await env.DB.prepare('SELECT id FROM media_deletions ORDER BY rowid LIMIT 25')
    .all<{ id: string }>();
  await clearDeletedImages(env, queued.results.map(({ id }) => id));
}
