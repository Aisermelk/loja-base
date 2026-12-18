import { AccountError } from '../customer/fields.ts';
import { money } from '../shop/catalog.ts';

export type WhatsAppConfig = {
  WHATSAPP_TOKEN?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  WHATSAPP_STORE_TO?: string;
  WHATSAPP_STORE_TEMPLATE?: string;
  WHATSAPP_BUYER_TEMPLATE?: string;
  STORE_ORIGIN?: string;
};

const templateName = /^[a-z0-9_]{1,128}$/;
const brazilian = /^55[1-9]\d{9,10}$/;

export function buyerWhatsAppEnabled(config: WhatsAppConfig) {
  return !!config.WHATSAPP_TOKEN && /^\d+$/.test(config.WHATSAPP_PHONE_NUMBER_ID ?? '') &&
    templateName.test(config.WHATSAPP_BUYER_TEMPLATE ?? '') && origin(config.STORE_ORIGIN) !== null;
}

function origin(value?: string) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && value === url.origin ? url.origin : null;
  } catch { return null; }
}

export function whatsappContact(form: FormData, enabled: boolean) {
  if (!enabled || form.get('whatsapp_opt_in') !== '1') return null;
  const raw = String(form.get('whatsapp_phone') ?? '').replace(/[+()\s-]/g, '');
  const phone = raw.length <= 11 ? '55' + raw : raw;
  if (!brazilian.test(phone)) throw new AccountError('Informe um WhatsApp válido com DDD para receber a confirmação.');
  return phone;
}

type Job = {
  order_id: string; recipient: 'store' | 'buyer'; number: string; name: string;
  total_cents: number; phone: string | null; items: string;
};

const textParameter = (text: string) => ({
  type: 'text',
  text: text.replace(/\s+/g, ' ').trim().slice(0, 240),
});

export async function deliverOrderNotifications(db: D1Database, config: WhatsAppConfig) {
  const store = !!config.WHATSAPP_TOKEN && /^\d+$/.test(config.WHATSAPP_PHONE_NUMBER_ID ?? '') &&
    brazilian.test(config.WHATSAPP_STORE_TO ?? '') && templateName.test(config.WHATSAPP_STORE_TEMPLATE ?? '');
  const buyer = buyerWhatsAppEnabled(config);
  const now = Math.floor(Date.now() / 1000);
  await db.batch([
    db.prepare("UPDATE order_notifications SET state='uncertain' WHERE state='sending' AND next_attempt<=?").bind(now),
    db.prepare("UPDATE order_notifications SET state='expired' WHERE state='pending' AND created_at<=?").bind(now - 86400),
  ]);
  if (!store && !buyer) return;
  const jobs = await db.prepare(`SELECT n.order_id,n.recipient,o.number,o.total_cents,c.name,w.phone,
    (SELECT json_group_array(json_object('name',i.name,'quantity',i.quantity)) FROM order_items i WHERE i.order_id=o.id) AS items
    FROM order_notifications n JOIN orders o ON o.id=n.order_id JOIN customers c ON c.id=o.customer_id
    LEFT JOIN order_whatsapp_contacts w ON w.order_id=o.id
    WHERE n.state='pending' AND n.next_attempt<=? AND
      ((?=1 AND n.recipient='store') OR (?=1 AND n.recipient='buyer'))
    ORDER BY n.created_at,n.order_id,n.recipient LIMIT 10`)
    .bind(now, Number(store), Number(buyer)).all<Job>();
  for (const job of jobs.results) {
    const claim = await db.prepare(`UPDATE order_notifications
      SET state='sending',attempts=attempts+1,next_attempt=?
      WHERE order_id=? AND recipient=? AND state='pending' AND next_attempt<=? RETURNING attempts`)
      .bind(now + 600, job.order_id, job.recipient, now).first<{ attempts: number }>();
    if (!claim) continue;
    const internal = job.recipient === 'store';
    const to = internal ? config.WHATSAPP_STORE_TO : job.phone;
    let state = 'failed';
    if (to && brazilian.test(to)) {
      try {
        const lines = JSON.parse(job.items) as { name: string; quantity: number }[];
        const body = internal
          ? [job.number, job.name, lines.map(line => line.quantity + '× ' + line.name).join(', '), money(job.total_cents)]
          : [job.number, money(job.total_cents), new URL('/checkout/?pedido=' + encodeURIComponent(job.order_id), config.STORE_ORIGIN).href];
        const response = await fetch(`https://graph.facebook.com/v23.0/${config.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + config.WHATSAPP_TOKEN, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messaging_product: 'whatsapp', to, type: 'template',
            template: {
              name: internal ? config.WHATSAPP_STORE_TEMPLATE : config.WHATSAPP_BUYER_TEMPLATE,
              language: { code: 'pt_BR' },
              components: [{ type: 'body', parameters: body.map(textParameter) }],
            },
          }),
          signal: AbortSignal.timeout(10000),
        });
        if (response.ok) state = 'accepted';
        else if (response.status === 429 && claim.attempts < 5) state = 'pending';
        else if (response.status >= 500) state = 'uncertain';
      } catch {
        // A timeout may occur after the provider has accepted the message.
        state = 'uncertain';
      }
    }
    await db.prepare(`UPDATE order_notifications SET state=?,next_attempt=?
      WHERE order_id=? AND recipient=? AND state='sending'`)
      .bind(state, state === 'pending' ? now + 300 * claim.attempts : 0, job.order_id, job.recipient).run();
  }
}
