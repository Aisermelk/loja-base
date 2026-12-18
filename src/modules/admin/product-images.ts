import { CatalogError, maxProductPhotos } from '../catalog/input.ts';
import { saveProduct } from '../catalog/repository.ts';
import { discardStagedImages, insertImage, maxBytes, stageImage, type Media } from './media.ts';

import { discardStagedVideo, maxVideoBytes, stageProductVideo } from './product-video.ts';

export const maxProductFormBytes = maxProductPhotos * maxBytes + maxVideoBytes + 131072;

function hasUpload(entry: FormDataEntryValue | null) {
  return typeof entry === 'string' ? entry !== '' : entry !== null && entry.size > 0;
}

export async function saveProductWithImages(env: Env, form: FormData, id?: string) {
  const coverChoice = String(form.get('cover') ?? '');
  const videoUpload = form.get('video_upload');
  const selected = new Set(form.getAll('gallery').map(String));
  const uploads = form.getAll('image_upload').filter(hasUpload);
  const galleryFiles = form.getAll('gallery_upload').filter(hasUpload);
  let cover = form.get('cover_upload');

  if (coverChoice.startsWith('upload:')) {
    const index = Number(/^upload:(\d+)$/.exec(coverChoice)?.[1]);
    cover = uploads[index] ?? null;
    if (!cover) throw new CatalogError('Selecione uma das fotos escolhidas como capa.');
    uploads.splice(index, 1);
  } else if (!hasUpload(cover) && !coverChoice && !selected.size && uploads.length) {
    cover = uploads.shift() ?? null;
  }
  galleryFiles.push(...uploads);
  const newCover = hasUpload(cover);
  if (!newCover) selected.delete(coverChoice);
  if (selected.size + galleryFiles.length + Number(newCover || !!coverChoice) > maxProductPhotos)
    throw new CatalogError('O produto pode ter até oito fotos, incluindo a capa.');

  const product = new FormData();
  for (const [key, value] of form) {
    if (!['cover_upload', 'gallery_upload', 'image_upload', 'video_upload'].includes(key)) product.append(key, value);
  }
  const staged: Media[] = [];
  let stagedVideo: string | undefined;
  try {
    if (newCover) {
      const image = await stageImage(env.MEDIA, cover);
      staged.push(image);
      product.set('cover', image.id);
    }
    for (const file of galleryFiles) {
      const image = await stageImage(env.MEDIA, file);
      staged.push(image);
      product.append('gallery', image.id);
    }
    if (hasUpload(videoUpload)) stagedVideo = await stageProductVideo(env.MEDIA, videoUpload);
    const video = stagedVideo ?? (form.get('remove_video') === '1' ? null : undefined);
    await saveProduct(env.DB, product, id, staged.map(image => insertImage(env.DB, image)), video);
  } catch (error) {
    await discardStagedImages(env, staged);
    if (stagedVideo) await discardStagedVideo(env, stagedVideo);
    throw error;
  }
}
