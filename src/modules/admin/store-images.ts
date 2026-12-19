import { CatalogError } from '../catalog/input.ts';
import { discardStagedImages, insertImage, stageImage, thumbSuffix } from './media.ts';
import { defaults, value } from './settings.ts';

// O banner agora vem dos Destaques; Aparência guarda só a logo.
const imageColumns = { logo: 'logo_id' } as const;
export type StoreImageKind = keyof typeof imageColumns;

export async function saveStoreImage(env: Env, form: FormData, kind: StoreImageKind) {
  const column = imageColumns[kind];
  const file = form.get(kind + '_upload');
  const chosen = value(form, kind) || null;
  const image = file && (typeof file === 'string' ? !!file : file.size > 0)
    ? await stageImage(env.MEDIA, file, form.get(kind + '_upload' + thumbSuffix))
    : null;
  try {
    const change = env.DB.prepare(`INSERT INTO store_settings(id,name,slogan,instagram,low_stock,${column})
      VALUES(1,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET ${column}=excluded.${column}`)
      .bind(defaults.name, defaults.slogan, defaults.instagram, defaults.low_stock, image?.id ?? chosen);
    if (image) await env.DB.batch([insertImage(env.DB, image), change]);
    else await change.run();
  } catch (error) {
    if (image) await discardStagedImages(env, [image]);
    if (error instanceof Error && error.message.includes('FOREIGN KEY'))
      throw new CatalogError('Escolha uma foto disponível na biblioteca.');
    throw error;
  }
}
