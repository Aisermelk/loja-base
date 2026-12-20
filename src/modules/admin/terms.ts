import { saveTerm } from '../catalog/taxonomy.ts';
import { deleteImage, discardStagedImages, insertImage, stageImage, thumbSuffix } from './media.ts';

/** Categoria ou tag; uma foto nova (categoria em círculo) vai para a Biblioteca antes de salvar. */
export async function saveTermWithImage(env: Env, form: FormData) {
  const upload = form.get('image_upload');
  const staged = upload && typeof upload !== 'string' && upload.size && form.get('type') === 'categories'
    ? await stageImage(env.MEDIA, upload, form.get('image_upload' + thumbSuffix)) : null;
  if (!staged) return saveTerm(env.DB, form);
  try {
    await insertImage(env.DB, staged).run();
  } catch (error) {
    await discardStagedImages(env, [staged]);
    throw error;
  }
  try {
    await saveTerm(env.DB, form, staged.id);
  } catch (error) {
    await deleteImage(env, staged.id).catch(() => undefined);
    throw error;
  }
}
