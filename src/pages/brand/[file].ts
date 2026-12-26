import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { demoLogoFile } from '../../modules/shop/demo';
import logo from '../../brand/logo.svg?raw';
import banner from '../../brand/banner.svg?raw';
import icon from '../../brand/icon.svg?raw';

// Logo, ícone da aba e banner padrão (src/brand/), usados até a lojista enviar os seus pelo painel.
// Saem pelo Worker, como as fotos enviadas, e ficam em cache no navegador por um dia.
const files: Record<string, string> = { 'logo.svg': logo, 'icon.svg': icon, 'banner.svg': banner };

export const GET: APIRoute = async ({ params }) => {
  const file = params.file ?? '';
  // Loja de demonstração: logos das lojas Ezer, guardadas no R2 (demo/).
  if ((env as Env & { TEMPLATE_PREVIEW?: string }).TEMPLATE_PREVIEW === '1' && demoLogoFile.test(file)) {
    const object = await env.MEDIA.get('demo/' + file);
    if (!object) return new Response(null, { status: 404 });
    return new Response(object.body, { headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=86400' } });
  }
  const body = files[file];
  if (!body) return new Response(null, { status: 404 });
  return new Response(body, { headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' } });
};
