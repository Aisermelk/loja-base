import { CatalogError } from '../catalog/input.ts';
import { value } from './settings.ts';
import { brasiliaToUtc } from '../shop/notices.ts';

/** Link de um aviso: caminho da própria loja ("/produto/...") ou endereço https. */
export function noticeLink(raw: string) {
  if (!raw) return null;
  if (raw.length > 300 || /[\s\\]/.test(raw)) return undefined;
  if (raw.startsWith('/')) return raw.startsWith('//') ? undefined : raw;
  const link = URL.canParse(raw) ? new URL(raw) : null;
  return link && link.protocol === 'https:' && !link.username && !link.password && link.href.length <= 300 ? link.href : undefined;
}

export async function saveNotice(db: D1Database, form: FormData) {
  const id = value(form, 'id');
  const action = form.get('action');
  if (action === 'delete' || action === 'toggle') {
    const result = action === 'delete'
      ? await db.prepare('DELETE FROM store_notices WHERE id=?').bind(id).run()
      : await db.prepare('UPDATE store_notices SET active=? WHERE id=?').bind(form.get('active') === '1' ? 1 : 0, id).run();
    if (!result.meta.changes) throw new CatalogError('Aviso indisponível.');
    return;
  }
  const text = value(form, 'text').replace(/\s+/g, ' ');
  const link = noticeLink(value(form, 'link'));
  if (!text || text.length > 120) throw new CatalogError('Escreva o aviso com até 120 caracteres.');
  if (link === undefined) throw new CatalogError('Use um link da loja (começando com /) ou um endereço https.');
  const endsRaw = value(form, 'ends_at');
  const ends = endsRaw ? brasiliaToUtc(endsRaw) : null;
  if (ends === undefined) throw new CatalogError('Informe a data e a hora de término.');
  if (ends && ends <= new Date().toISOString()) throw new CatalogError('A data de término já passou.');
  const result = id
    ? await db.prepare('UPDATE store_notices SET text=?,link=?,ends_at=? WHERE id=?').bind(text, link, ends, id).run()
    // Aviso novo entra por último; a ordem muda em "Ordenar".
    : await db.prepare(`INSERT INTO store_notices(id,text,link,ends_at,position)
      VALUES(?,?,?,?,(SELECT min(9999, coalesce(max(position), 0) + 1) FROM store_notices))`)
      .bind(crypto.randomUUID(), text, link, ends).run();
  if (!result.meta.changes) throw new CatalogError('Aviso indisponível.');
}
