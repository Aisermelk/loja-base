import { CatalogError } from '../catalog/input.ts';
import { value } from '../admin/settings.ts';

const defaults = {
  origin: '', title: '', description: '', image_id: null as string | null,
  meta_pixel: '', google_tag: '', analytics: '', indexing: 1,
};

export async function optimization(db: D1Database) {
  return await db.prepare('SELECT * FROM store_optimization WHERE id=1').first<typeof defaults>() ?? defaults;
}

export async function saveOptimization(db: D1Database, form: FormData) {
  const origin = value(form, 'origin');
  const url = URL.canParse(origin) ? new URL(origin) : null;
  if (origin && (!url || url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash ||
    url.username || url.password || url.port || !url.hostname.includes('.')))
    throw new CatalogError('Informe o endereço HTTPS da loja, sem caminhos ou parâmetros.');
  const { title, description } = searchMetadata(form);
  const pixel = value(form, 'meta_pixel');
  const tag = value(form, 'google_tag').toUpperCase();
  const analytics = value(form, 'analytics').toUpperCase();
  if (pixel && !/^\d{8,24}$/.test(pixel)) throw new CatalogError('Informe apenas o ID numérico do Meta Pixel.');
  if (tag && !/^GTM-[A-Z0-9]{4,16}$/.test(tag)) throw new CatalogError('Informe um ID válido do Google Tag Manager (GTM-…).');
  if (analytics && !/^G-[A-Z0-9]{5,20}$/.test(analytics)) throw new CatalogError('Informe um ID válido do Google Analytics 4 (G-…).');
  const image = value(form, 'image_id') || null;
  if (image && !await db.prepare('SELECT id FROM media WHERE id=?').bind(image).first())
    throw new CatalogError('Selecione uma imagem disponível na Biblioteca.');
  await db.prepare(`INSERT INTO store_optimization(id,origin,title,description,image_id,meta_pixel,google_tag,analytics,indexing)
    VALUES(1,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET origin=excluded.origin,title=excluded.title,
    description=excluded.description,image_id=excluded.image_id,meta_pixel=excluded.meta_pixel,
    google_tag=excluded.google_tag,analytics=excluded.analytics,indexing=excluded.indexing`)
    .bind(url?.origin ?? '', title, description, image, pixel, tag, analytics, Number(form.has('indexing'))).run();
}

export function canonicalOrigin(config: typeof defaults, url: URL, fallback?: string) {
  return config.origin || (fallback && URL.canParse(fallback) ? new URL(fallback).origin : url.origin);
}

export function searchMetadata(form: FormData, prefix = '') {
  const title = value(form, prefix + 'title');
  const description = value(form, prefix + 'description');
  if (title.length > 70 || description.length > 180) throw new CatalogError('Confira o tamanho do título e da descrição.');
  return { title, description };
}
