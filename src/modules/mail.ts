import { CatalogError } from './catalog/input.ts';
import { decryptSetting, encryptSetting, integrationSettings, type IntegrationEnv } from './admin/integrations.ts';

// E-mails transacionais (convites, recuperação de senha) enviados pelo Resend.
// Cada loja usa a própria conta e o próprio domínio; a chave fica criptografada no D1.
export type Message = { to: string; subject: string; text: string; html?: string };
export type Mailer = { from: string; send(message: Message): Promise<void> };
export type MailEnv = IntegrationEnv & { RESEND_API_KEY?: string };
/** Resend central do suporte (domínio do suporte): só para recuperar a senha do painel, nunca para marketing. */
export type PanelMailEnv = MailEnv & { PANEL_RESEND_KEY?: string; PANEL_MAIL_FROM?: string };

const endpoint = 'https://api.resend.com/emails';
const validEmail = (v: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v) && v.length <= 254;

export async function mailSettings(db: D1Database) {
  const fields = await integrationSettings(db, ['resend_key', 'mail_from', 'mail_name']);
  return { keySaved: fields.has('resend_key'), from: fields.get('mail_from') ?? '', name: fields.get('mail_name') ?? '', stored: fields.get('resend_key') };
}

/** Returns a mailer when the store has a Resend key and a sender, otherwise null. */
export async function mailer(db: D1Database, env: MailEnv, fetcher: typeof fetch = fetch): Promise<Mailer | null> {
  const settings = await mailSettings(db);
  const key = env.RESEND_API_KEY ?? (await decryptSetting(env, 'resend_key', settings.stored));
  if (!key || !validEmail(settings.from)) return null;
  const from = settings.name ? `${settings.name.replace(/[<>"]/g, '')} <${settings.from}>` : settings.from;
  return resend(key, from, fetcher);
}

/**
 * E-mail da recuperação de senha do painel: usa o Resend central quando o suporte configurou
 * PANEL_RESEND_KEY e PANEL_MAIL_FROM; senão, o Resend da própria loja (se houver).
 */
export async function panelMailer(db: D1Database, env: PanelMailEnv, storeName: string, fetcher: typeof fetch = fetch): Promise<Mailer | null> {
  const address = env.PANEL_MAIL_FROM ?? '';
  if (env.PANEL_RESEND_KEY && validEmail(address))
    return resend(env.PANEL_RESEND_KEY, `${storeName.replace(/[<>"]/g, '').slice(0, 60) || 'Painel'} <${address}>`, fetcher);
  return mailer(db, env, fetcher);
}

function resend(key: string, from: string, fetcher: typeof fetch): Mailer {
  return {
    from,
    async send(message) {
      const response = await fetcher(endpoint, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [message.to], subject: message.subject, text: message.text, html: message.html }),
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new MailError(response.status, detail.slice(0, 300));
      }
    },
  };
}
export class MailError extends Error {
  readonly status: number;
  readonly detail: string;
  constructor(status: number, detail: string) {
    super('Resend respondeu ' + status);
    this.status = status;
    this.detail = detail;
  }
}

/** Simple HTML version of a message with one button. */
export function linkEmail(title: string, intro: string, label: string, link: string, outro: string) {
  const esc = (v: string) => v.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  return {
    text: `${intro}\n\n${link}\n\n${outro}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#222">
<h2 style="font-weight:600">${esc(title)}</h2><p>${esc(intro)}</p>
<p><a href="${esc(link)}" style="display:inline-block;background:#222;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none">${esc(label)}</a></p>
<p style="font-size:13px;color:#666">${esc(outro)}</p>
<p style="font-size:12px;color:#999;word-break:break-all">${esc(link)}</p></div>`,
  };
}

export async function saveMail(env: Env & MailEnv, form: FormData, fetcher: typeof fetch = fetch) {
  const db = env.DB;
  const from = String(form.get('mail_from') ?? '').trim().toLowerCase();
  const name = String(form.get('mail_name') ?? '').trim().slice(0, 60);
  const key = String(form.get('api_key') ?? '').trim();
  if (!validEmail(from)) throw new CatalogError('Informe o e-mail remetente, por exemplo nao-responda@seudominio.com.br.');
  if (key && !/^re_[\w-]{8,200}$/.test(key)) throw new CatalogError('A chave do Resend começa com "re_". Confira e cole de novo.');
  const save = (n: string, v: string) =>
    db.prepare('INSERT INTO integration_settings(name,value) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value').bind(n, v);
  const changes = [save('mail_from', from), save('mail_name', name)];
  if (key) changes.push(save('resend_key', await encryptSetting(env, 'resend_key', key)));
  await db.batch(changes);
  const to = String(form.get('test_to') ?? '').trim();
  if (form.get('action') === 'mail_test') {
    if (!validEmail(to)) throw new CatalogError('Informe para qual e-mail enviar o teste.');
    const sender = await mailer(db, env, fetcher);
    if (!sender) throw new CatalogError('Cadastre a chave do Resend antes de testar.');
    try {
      await sender.send({ to, subject: 'Teste de envio da loja', text: 'Se você recebeu esta mensagem, o envio de e-mails da loja está funcionando.' });
    } catch (e) {
      const status = e instanceof MailError ? e.status : 0;
      throw new CatalogError(
        status === 401 || status === 403
          ? 'O Resend recusou a chave ou o remetente. Confira a chave e se o domínio do remetente está verificado no Resend.'
          : status === 422
            ? 'O Resend recusou o envio. Confira se o domínio do remetente está verificado.'
            : status === 429
              ? 'Limite de envios do Resend atingido. Tente mais tarde.'
              : 'Não foi possível falar com o Resend. Tente novamente.',
      );
    }
    return 'tested';
  }
  return 'saved';
}

export async function removeMailKey(db: D1Database) {
  await db.prepare("DELETE FROM integration_settings WHERE name='resend_key'").run();
}
