import { CatalogError } from '../catalog/input.ts';
import { value } from './settings.ts';

export const stages = { novo:'Novo', contato:'Em contato', qualificado:'Qualificado', cliente:'Cliente' } as const;

export async function saveContact(db: D1Database, form: FormData) {
  const id = value(form, 'contact_id');
  const notes = value(form, 'notes');
  const stage = value(form, 'stage');
  if (!Object.hasOwn(stages, stage) || notes.length > 2000)
    throw new CatalogError('Confira a etapa e as anotações do contato.');

  if (id && form.get('source') === 'customer') {
    const saved = await db.prepare(`INSERT INTO customer_crm(customer_id,stage,notes)
      SELECT id,?,? FROM customers WHERE id=?
      ON CONFLICT(customer_id) DO UPDATE SET stage=excluded.stage,notes=excluded.notes`).bind(stage,notes,id).run();
    if (!saved.meta.changes) throw new CatalogError('Cliente indisponível.');
    return;
  }
  if (id) {
    const saved = await db.prepare('UPDATE leads SET stage=?,notes=? WHERE id=?').bind(stage,notes,id).run();
    if (!saved.meta.changes) throw new CatalogError('Lead indisponível.');
    return;
  }

  const name = value(form, 'name');
  const email = value(form, 'email').toLowerCase();
  const phone = value(form, 'phone');
  if (name.length < 2 || name.length > 100 || email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || phone.length > 30)
    throw new CatalogError('Informe o nome, o e-mail e, se desejar, o telefone.');
  const saved = await db.prepare(`INSERT OR IGNORE INTO leads(id,name,email,phone,stage,notes)
    SELECT ?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM customers WHERE email=? COLLATE NOCASE)`)
    .bind(crypto.randomUUID(),name,email,phone,stage,notes,email).run();
  if (!saved.meta.changes) throw new CatalogError('Já existe um contato com esse e-mail.');
}

const records = `WITH records AS (
    SELECT c.id,c.name,coalesce(c.guest_email,c.email,'') AS email,c.phone,'customer' AS source,
      coalesce(crm.stage,l.stage,'cliente') AS stage, coalesce(crm.notes,l.notes,'') AS notes,
      (SELECT count(*) FROM orders WHERE customer_id=c.id) AS orders, c.rowid AS position,
      c.guest_email IS NULL AS has_password
    FROM customers c LEFT JOIN customer_crm crm ON crm.customer_id=c.id LEFT JOIN leads l ON l.email=c.email COLLATE NOCASE
    WHERE c.guest_email IS NULL OR EXISTS(SELECT 1 FROM orders WHERE customer_id=c.id)
    UNION ALL
    SELECT l.id,l.name,coalesce(l.email,''),l.phone,'lead',l.stage,l.notes,0,-l.rowid,0
    FROM leads l WHERE NOT EXISTS(SELECT 1 FROM customers c WHERE c.email=l.email COLLATE NOCASE)
  )`;
export type Contact = {
  id:string; name:string; email:string; phone:string; source:'customer' | 'lead';
  stage:keyof typeof stages; notes:string; orders:number; position:number; has_password:number;
};
const matches = `(?='' OR instr(lower(name || ' ' || email || ' ' || coalesce(phone,'')),lower(?))>0)`;

export async function contacts(db: D1Database, query: string, stage: string, before: number) {
  return (await db.prepare(`${records}
  SELECT * FROM records WHERE ${matches}
    AND (?='' OR stage=?) AND (?=0 OR position<?) ORDER BY position DESC LIMIT 31`)
    .bind(query,query,stage,stage,before,before).all<Contact>()).results;
}

/** Quantos contatos há em cada etapa, com a mesma busca da lista. */
export async function contactCounts(db: D1Database, query: string) {
  const rows = (await db.prepare(`${records} SELECT stage,COUNT(*) AS n FROM records WHERE ${matches} GROUP BY stage`)
    .bind(query,query).all<{ stage: string; n: number }>()).results;
  return Object.fromEntries(rows.map(row => [row.stage, row.n])) as Record<string, number>;
}

export async function contact(db: D1Database, id: string) {
  return await db.prepare(`${records} SELECT * FROM records WHERE id=?`).bind(id).first<Contact>();
}

export async function contactOrders(db: D1Database, id: string) {
  return (await db.prepare(`SELECT id,number,status,total_cents,created_at FROM orders
    WHERE customer_id=? ORDER BY created_at DESC,rowid DESC LIMIT 30`).bind(id).all<{
      id:string; number:string; status:string; total_cents:number; created_at:string;
    }>()).results;
}
