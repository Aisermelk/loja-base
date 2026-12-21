import { env } from 'cloudflare:workers';
import type { APIRoute } from 'astro';
import { checkoutConfiguration, type IntegrationEnv } from '../../../modules/admin/integrations';
import { syncAsaas, verifyAsaasToken } from '../../../modules/checkout/asaas';

// Aviso do Asaas. Responde 200 também para avisos que não são desta loja, para o Asaas não pausar a fila;
// 401 só para token errado e 503 quando a consulta ao Asaas falha (o Asaas tenta de novo).
export const POST: APIRoute = async ({ url, request }) => {
  const config = await checkoutConfiguration(env.DB, env as Env & IntegrationEnv, url.origin);
  if (!verifyAsaasToken(request, config)) return new Response(null, { status: 401 });
  if (Number(request.headers.get('content-length')) > 65536) return new Response(null, { status: 413 });
  let event: unknown;
  try {
    event = await request.json();
  } catch {
    return new Response(null, { status: 400 });
  }
  try {
    await syncAsaas(env.DB, config, event);
    return new Response(null, { status: 200 });
  } catch {
    console.error('Falha ao confirmar pagamento do Asaas.');
    return new Response(null, { status: 503 });
  }
};
