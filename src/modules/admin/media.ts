import { CatalogError } from '../catalog/input.ts';

export type Media = { id: string; name: string; mime: string; bytes: number };
export const maxBytes = 5 * 1024 * 1024;
export function detectImage(data: Uint8Array) {
  const at = (offset: number, ...bytes: number[]) => bytes.every((b, i) => data[offset + i] === b);
  if (data.length < 24) return null;
  if (at(0, 137, 80, 78, 71, 13, 10, 26, 10) && at(12, 73, 72, 68, 82)) return 'image/png';
  if (at(0, 255, 216, 255) && at(data.length - 2, 255, 217)) return 'image/jpeg';
  if (at(0, 82, 73, 70, 70) && at(8, 87, 69, 66, 80, 86, 80, 56)) return 'image/webp';
  return null;
}
export async function stageImage(bucket: R2Bucket, file: FormDataEntryValue | null) {
  if (!file || typeof file === 'string' || file.size < 1)
    throw new CatalogError('Escolha um arquivo de imagem.');
  if (file.size > maxBytes) throw new CatalogError('A foto ultrapassa o limite de 5 MB.');
  const data = new Uint8Array(await file.arrayBuffer());
  const mime = detectImage(data);
  if (!mime || mime !== file.type) throw new CatalogError('Envie uma imagem JPG, PNG ou WebP válida.');
  const id = crypto.randomUUID();
  const key = 'catalog/' + id;
  await bucket.put(key, data, { httpMetadata: { contentType: mime } });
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
      if (!saved) await env.MEDIA.delete('catalog/' + image.id);
    } catch {
      console.error('Não foi possível remover uma imagem temporária.');
    }
  }
}

export async function upload(env: Env, form: FormData) {
  const image = await stageImage(env.MEDIA, form.get('image'));
  try {
    await insertImage(env.DB, image).run();
  } catch (error) {
    await discardStagedImages(env, [image]);
    throw error;
  }
}

const productUsesImage = `EXISTS(SELECT 1 FROM products WHERE cover_id=media.id)
  OR EXISTS(SELECT 1 FROM product_images WHERE media_id=media.id)`;

export async function library(db: D1Database) {
  return (await db.prepare(`SELECT *, (${productUsesImage}) AS in_use, EXISTS(SELECT 1 FROM store_settings WHERE banner_id=media.id) AS is_banner,
    EXISTS(SELECT 1 FROM store_settings WHERE mobile_banner_id=media.id) AS is_mobile_banner,
    EXISTS(SELECT 1 FROM store_settings WHERE logo_id=media.id) AS is_logo,
    EXISTS(SELECT 1 FROM storefront_highlights WHERE image_id=media.id) AS is_feature_banner
    FROM media ORDER BY created_at DESC, rowid DESC`).all<Media & { in_use: number; is_banner: number; is_mobile_banner: number; is_logo: number; is_feature_banner: number }>()).results;
}

async function clearDeletedImages(env: Env, ids: string[]) {
  if (!ids.length) return;
  try {
    await env.MEDIA.delete(ids.map(id => 'catalog/' + id));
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
