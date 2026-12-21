import type { APIRoute } from 'astro';
import { version } from '../../package.json';

// Versão do loja-base desta loja, para o painel da agência (EZER Admin) saber se está no ar e atualizada.
// Pública e sem dados da loja ou de compradores.
export const GET: APIRoute = () =>
  new Response(JSON.stringify({ app: 'loja-base', version }), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
  });
