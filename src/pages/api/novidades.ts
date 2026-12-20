import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { throttle } from '../../modules/customer/auth';
import { readHome } from '../../modules/shop/blocks';

// Cadastro de novidades (Extras › Blocos): grava o e-mail como lead em Vendas › Clientes.
export const POST: APIRoute = async ({ request, redirect, locals }) => {
  const json = request.headers.get('Accept')?.includes('application/json');
  const answer = (message: string, status = 200) => json
    ? Response.json({ message }, { status, headers: { 'Cache-Control': 'no-store' } })
    : redirect('/?novidades=' + (status === 200 ? 'ok' : 'erro') + '#news-title', 303);
  const options = readHome((await env.DB.prepare("SELECT value FROM integration_settings WHERE name='home_blocks'")
    .first<{ value: string }>())?.value);
  if (!options.newsletter || locals.mode === 'catalogo') return answer('Cadastro indisponível.', 404);
  const form = await request.formData().catch(() => null);
  const email = String(form?.get('email') ?? '').trim().toLowerCase();
  // Campo escondido: robôs preenchem, pessoas não.
  if (form?.get('site')) return answer('Cadastro recebido. Obrigado!');
  if (email.length > 254 || !/^[a-z0-9._+%-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email))
    return answer('Informe um e-mail válido.', 400);
  if (!await throttle(env.DB, request, 'newsletter', email))
    return answer('Muitas tentativas. Tente de novo em alguns minutos.', 429);
  await env.DB.prepare(`INSERT INTO leads(id,name,email,phone,stage,notes) VALUES(?,?,?,'','novo','Cadastro de novidades pela loja')
    ON CONFLICT(email) DO NOTHING`).bind(crypto.randomUUID(), email.split('@')[0]!.slice(0, 100), email).run();
  return answer('Cadastro recebido. Obrigado!');
};
