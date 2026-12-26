import { readHome } from './blocks.ts';

// Bloco Contato: nome e WhatsApp (e, se a loja oferecer, o interesse e uma mensagem curta) viram um lead
// em Vendas › Clientes. Não pede e-mail nem guarda mais nada.
export class ContactError extends Error {}

export async function contactOptions(db: D1Database) {
  return readHome((await db.prepare("SELECT value FROM integration_settings WHERE name='home_blocks'").first<{ value: string }>())?.value);
}

/** WhatsApp brasileiro com DDD (10 ou 11 dígitos), com ou sem o 55 na frente; gravado com o 55, como nos clientes. */
export function contactPhone(raw: string) {
  let digits = raw.replace(/\D/g, '');
  if (digits.length >= 12 && digits.startsWith('55')) digits = digits.slice(2);
  if (!/^[1-9]{2}9?\d{8}$/.test(digits)) throw new ContactError('Informe o WhatsApp com DDD.');
  return '55' + digits;
}

export function readContact(form: FormData, interests: string[]) {
  const name = String(form.get('name') ?? '').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 100) throw new ContactError('Informe seu nome.');
  const phone = contactPhone(String(form.get('phone') ?? ''));
  const interest = String(form.get('interest') ?? '').trim();
  if (interest && !interests.includes(interest)) throw new ContactError('Escolha uma das opções.');
  const message = String(form.get('message') ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (message.length > 300) throw new ContactError('Escreva a mensagem com até 300 caracteres.');
  const notes = ['Formulário de contato da loja', interest && 'Interesse: ' + interest, message && 'Mensagem: ' + message]
    .filter(Boolean).join(' · ');
  return { name, phone, notes };
}

export async function saveContactLead(db: D1Database, lead: ReturnType<typeof readContact>) {
  await db.prepare(`INSERT INTO leads(id,name,email,phone,stage,notes) VALUES(?,?,NULL,?,'novo',?)`)
    .bind(crypto.randomUUID(), lead.name, lead.phone, lead.notes).run();
}
