import { CatalogError } from '../catalog/input.ts';
import { integrationSettings } from '../admin/integrations.ts';
import { value } from '../admin/settings.ts';

// Mensagens que o comprador da vitrine manda para a loja pelo WhatsApp.
// A loja edita só a frase de abertura; o resumo do pedido é sempre o sistema que monta.
export const defaultMessages = {
  paid: 'Olá! Fiz o pagamento via Pix, segue o comprovante.',
  help: 'Olá! Preciso falar com um atendente sobre o meu pedido.',
  cart: 'Olá! Gostaria de fazer este pedido:',
};
export const messageNames: Record<keyof Messages, string> = {
  paid: 'Botão "Já paguei, enviar comprovante"',
  help: 'Botão "Falar com um atendente"',
  cart: 'Botão "Enviar pedido pelo WhatsApp" da sacola',
};
export type Messages = typeof defaultMessages;
export const messageLimit = 200;

export async function orderMessages(db: D1Database): Promise<Messages> {
  const raw = (await integrationSettings(db, ['wa_messages'])).get('wa_messages');
  try {
    const saved = raw ? JSON.parse(raw) as Partial<Messages> : {};
    return { paid: saved.paid || defaultMessages.paid, help: saved.help || defaultMessages.help, cart: saved.cart || defaultMessages.cart };
  } catch {
    return defaultMessages;
  }
}

/** Lê as frases enviadas pelo formulário; as que não vieram mantêm o valor atual. */
export function parseMessages(form: FormData, current: Messages = defaultMessages): Messages {
  const clean = (key: keyof Messages) => form.has('message_' + key)
    ? value(form, 'message_' + key).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ') || defaultMessages[key]
    : current[key];
  const messages = { paid: clean('paid'), help: clean('help'), cart: clean('cart') };
  if (Object.values(messages).some(text => text.length > messageLimit))
    throw new CatalogError('As mensagens do WhatsApp podem ter até ' + messageLimit + ' caracteres.');
  return messages;
}

export function saveMessages(db: D1Database, messages: Messages) {
  return db.prepare(`INSERT INTO integration_settings(name,value) VALUES('wa_messages',?)
    ON CONFLICT(name) DO UPDATE SET value=excluded.value`).bind(JSON.stringify(messages));
}

const brl = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const phoneLabel = (phone: string) =>
  phone.replace(/^55/, '').replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3');

export type MessageOrder = {
  number: string; subtotal_cents: number; discount_cents: number; coupon_code: string | null;
  shipping_label: string; shipping_cents: number; total_cents: number; delivery_address: string; delivery_kind: string | null;
};
export type MessageItem = { name: string; color: string; size: string; quantity: number; price_cents: number; note: string; monthly_cents?: number };
/** " + R$ 119,00/mês" quando o item tem mensalidade (informativa, fora do total). */
const monthlyText = (item: { quantity: number; monthly_cents?: number }) =>
  item.monthly_cents ? ' + ' + brl(item.quantity * item.monthly_cents) + '/mês' : '';
const monthlyTotal = (items: { quantity: number; monthly_cents?: number }[]) => {
  const total = items.reduce((sum, item) => sum + item.quantity * (item.monthly_cents ?? 0), 0);
  return total ? ['Mensalidade: ' + brl(total) + '/mês (cobrada à parte)'] : [];
};

/** Tamanho e tipo (o que houver) e a cor entre parênteses, ex.: "M (preta)" ou "Loja (Padrão)". */
const choiceText = (item: { color: string; size: string; kind?: string }) =>
  [item.size, item.kind].filter(Boolean).join(' ') + ' (' + item.color + ')';

/** Resumo do pedido para o WhatsApp: itens, cupom, entrega, total, comprador e o link do pedido. */
export function orderSummary(intro: string, order: MessageOrder, items: MessageItem[], store: string,
  buyer: { name: string; phone: string }, link: string) {
  const address = (JSON.parse(order.delivery_address) as string[]).slice(1).filter(Boolean).join(', ');
  const lines = [
    intro,
    '',
    'Pedido ' + order.number + ' – ' + store,
    ...items.map(item => '• ' + item.name + ' – ' + choiceText(item) + ' ×' + item.quantity + ' – ' +
      brl(item.quantity * item.price_cents) + monthlyText(item) + (item.note ? '\n  Obs.: ' + item.note : '')),
    'Subtotal: ' + brl(order.subtotal_cents),
    ...(order.discount_cents ? ['Cupom ' + (order.coupon_code ?? '') + ': −' + brl(order.discount_cents)] : []),
    'Entrega: ' + order.shipping_label + ' – ' + (order.shipping_cents ? brl(order.shipping_cents) : 'grátis'),
    ...(address ? [(order.delivery_kind === 'pickup' ? 'Local: ' : 'Endereço: ') + address] : []),
    'Total: ' + brl(order.total_cents),
    ...monthlyTotal(items),
    'Nome: ' + buyer.name + (buyer.phone ? ' – ' + phoneLabel(buyer.phone) : ''),
    '',
    'Ver pedido: ' + link,
  ];
  return lines.join('\n');
}

export const whatsappLink = (phone: string, text: string) => 'https://wa.me/' + phone + '?text=' + encodeURIComponent(text);

export type CartLine = { name: string; color: string; size: string; kind?: string; quantity: number; price_cents: number; note?: string; monthly_cents?: number };

/** Catálogo: a sacola vira uma mensagem para a loja, sem pedido salvo. */
export function cartSummary(intro: string, items: CartLine[], store: string, subtotal: number, link: string) {
  return [
    intro,
    '',
    ...items.map(item => '• ' + item.name + ' – ' + choiceText(item) + ' ×' + item.quantity + ' – ' +
      brl(item.quantity * item.price_cents) + monthlyText(item) + (item.note ? '\n  Obs.: ' + item.note : '')),
    '',
    'Total: ' + brl(subtotal),
    ...monthlyTotal(items),
    store + ' · ' + link,
  ].join('\n');
}
