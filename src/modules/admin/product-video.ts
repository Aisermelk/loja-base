import { CatalogError } from '../catalog/input.ts';

export const maxVideoBytes = 20 * 1024 * 1024;

export async function stageProductVideo(bucket: R2Bucket, file: FormDataEntryValue | null) {
  if (!file || typeof file === 'string' || file.size > maxVideoBytes || file.type !== 'video/mp4')
    throw new CatalogError('Envie um vídeo MP4 de até 20 MB.');
  const data = await file.arrayBuffer();
  const view = new DataView(data);
  let offset = 0;
  const types = new Set<number>();
  while (offset + 8 <= data.byteLength) {
    const length = view.getUint32(offset) || data.byteLength - offset;
    if (length < 8 || offset + length > data.byteLength) break;
    types.add(view.getUint32(offset + 4));
    offset += length;
  }
  if (offset !== data.byteLength || !types.has(0x66747970) || !types.has(0x6d6f6f76) || !types.has(0x6d646174))
    throw new CatalogError('O arquivo não é um MP4 válido.');
  const id = crypto.randomUUID();
  await bucket.put('catalog/' + id, data, { httpMetadata: { contentType: 'video/mp4' } });
  return id;
}

export async function discardStagedVideo(env: Env, id: string) {
  try {
    const saved = await env.DB.prepare('SELECT 1 FROM products WHERE video_id=?').bind(id).first();
    if (!saved) await env.MEDIA.delete('catalog/' + id);
  } catch {
    console.error('Não foi possível remover um vídeo temporário.');
  }
}
