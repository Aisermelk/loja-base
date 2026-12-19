import { CatalogError } from '../catalog/input.ts';
import { value } from '../admin/settings.ts';

const defaults = {
  origin: '', title: '', description: '', image_id: null as string | null,
  meta_pixel: '', google_tag: '', analytics: '', indexing: 1,
};

export async function optimization(db: D1Database) {
  return await db.prepare('SELECT * FROM store_optimization WHERE id=1').first<typeof defaults>() ?? defaults;
}

// Endereço oficial e indexação ficam em Dados (todos os planos); SEO editável e tags em Recursos › Otimização (Loja).
const ensureRow = (db: D1Database) => db.prepare('INSERT OR IGNORE INTO store_optimization(id) VALUES(1)');

export function parseOrigin(origin: string) {
  const url = URL.canParse(origin) ? new URL(origin) : null;
  if (origin && (!url || url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash ||
    url.username || url.password || url.port || !url.hostname.includes('.')))
    throw new CatalogError('Informe o endereço HTTPS da loja, sem caminhos ou parâmetros.');
  return url?.origin ?? '';
}

export function originUpdate(db: D1Database, origin: string) {
  return [ensureRow(db), db.prepare('UPDATE store_optimization SET origin=? WHERE id=1').bind(origin)];
}

export async function saveSeo(db: D1Database, form: FormData) {
  const { title, description } = searchMetadata(form);
  const image = value(form, 'image_id') || null;
  if (image && !await db.prepare('SELECT id FROM media WHERE id=?').bind(image).first())
    throw new CatalogError('Selecione uma imagem disponível na Biblioteca.');
  await db.batch([ensureRow(db), db.prepare('UPDATE store_optimization SET title=?,description=?,image_id=? WHERE id=1')
    .bind(title, description, image)]);
}

/** "Aparecer no Google": salvo junto com os Dados da loja. */
export function indexingUpdate(db: D1Database, on: boolean) {
  return [ensureRow(db), db.prepare('UPDATE store_optimization SET indexing=? WHERE id=1').bind(Number(on))];
}

export const tagFields = {
  meta_pixel: { label: 'Meta Pixel', hint: 'Somente o ID numérico do Pixel.', pattern: /^\d{8,24}$/, error: 'Informe apenas o ID numérico do Meta Pixel.' },
  google_tag: { label: 'Google Tag Manager', hint: 'ID do contêiner, como GTM-ABC123.', pattern: /^GTM-[A-Z0-9]{4,16}$/, error: 'Informe um ID válido do Google Tag Manager (GTM-…).' },
  analytics: { label: 'Google Analytics 4', hint: 'ID de medição, como G-ABC123.', pattern: /^G-[A-Z0-9]{5,20}$/, error: 'Informe um ID válido do Google Analytics 4 (G-…).' },
} as const;
export type TagField = keyof typeof tagFields;

/** Salva (ou apaga, com valor vazio) um único ID de medição. */
export async function saveTag(db: D1Database, name: string, raw: string) {
  if (!Object.hasOwn(tagFields, name)) throw new CatalogError('Escolha a tag que deseja salvar.');
  const field = tagFields[name as TagField];
  const tag = name === 'meta_pixel' ? raw.trim() : raw.trim().toUpperCase();
  if (tag && !field.pattern.test(tag)) throw new CatalogError(field.error);
  await db.batch([ensureRow(db), db.prepare(`UPDATE store_optimization SET ${name}=? WHERE id=1`).bind(tag)]);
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
