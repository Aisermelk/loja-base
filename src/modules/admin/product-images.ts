import { CatalogError, maxProductPhotos } from '../catalog/input.ts';
import { saveProduct } from '../catalog/repository.ts';
import {
  discardStagedImages, hasUpload, insertImage, maxBytes, maxThumbBytes, stageImage, thumbSuffix, uploadsWithThumbs,
  type Media, type Upload,
} from './media.ts';

import { discardStagedVideo, maxVideoBytes, stageProductVideo } from './product-video.ts';

export const maxProductFormBytes = maxProductPhotos * (maxBytes + maxThumbBytes) + maxVideoBytes + 131072;
const uploadFields = ['cover_upload', 'gallery_upload', 'image_upload', 'video_upload'];

export async function saveProductWithImages(env: Env, form: FormData, id?: string) {
  const coverChoice = String(form.get('cover') ?? '');
  const videoUpload = form.get('video_upload');
  const selected = new Set(form.getAll('gallery').map(String));
  const uploads = uploadsWithThumbs(form, 'image_upload');
  const galleryFiles = uploadsWithThumbs(form, 'gallery_upload');
  let cover: Upload | null = { file: form.get('cover_upload'), thumb: form.get('cover_upload' + thumbSuffix) };

  if (coverChoice.startsWith('upload:')) {
    const index = Number(/^upload:(\d+)$/.exec(coverChoice)?.[1]);
    cover = uploads[index] ?? null;
    if (!cover) throw new CatalogError('Selecione uma das fotos escolhidas como capa.');
    uploads.splice(index, 1);
  } else if (!hasUpload(cover.file) && !coverChoice && !selected.size && uploads.length) {
    cover = uploads.shift() ?? null;
  }
  galleryFiles.push(...uploads);
  const newCover = !!cover && hasUpload(cover.file);
  if (!newCover) selected.delete(coverChoice);
  if (selected.size + galleryFiles.length + Number(newCover || !!coverChoice) > maxProductPhotos)
    throw new CatalogError('O produto pode ter até oito fotos, incluindo a capa.');

  const product = new FormData();
  for (const [key, value] of form) {
    if (!uploadFields.some(field => key === field || key === field + thumbSuffix)) product.append(key, value);
  }
  const staged: Media[] = [];
  let stagedVideo: string | undefined;
  try {
    if (newCover && cover) {
      const image = await stageImage(env.MEDIA, cover.file, cover.thumb);
      staged.push(image);
      product.set('cover', image.id);
    }
    for (const item of galleryFiles) {
      const image = await stageImage(env.MEDIA, item.file, item.thumb);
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
