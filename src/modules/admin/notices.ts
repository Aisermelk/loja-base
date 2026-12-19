import { CatalogError } from '../catalog/input.ts';
import { value } from './settings.ts';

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
  const position = value(form, 'position') || '0';
  const link = noticeLink(value(form, 'link'));
  if (!text || text.length > 120) throw new CatalogError('Escreva o aviso com até 120 caracteres.');
  if (link === undefined) throw new CatalogError('Use um link da loja (começando com /) ou um endereço https.');
  if (!/^\d{1,4}$/.test(position)) throw new CatalogError('Escolha uma posição de 0 a 9999.');
  const result = id
    ? await db.prepare('UPDATE store_notices SET text=?,link=?,position=? WHERE id=?').bind(text, link, Number(position), id).run()
    : await db.prepare('INSERT INTO store_notices(id,text,link,position) VALUES(?,?,?,?)')
      .bind(crypto.randomUUID(), text, link, Number(position)).run();
  if (!result.meta.changes) throw new CatalogError('Aviso indisponível.');
}
