import type { APIRoute } from 'astro';
import logo from '../../brand/logo.svg?raw';
import banner from '../../brand/banner.svg?raw';
import icon from '../../brand/icon.svg?raw';

// Logo, ícone da aba e banner padrão (src/brand/), usados até a lojista enviar os seus pelo painel.
// Saem pelo Worker, como as fotos enviadas, e ficam em cache no navegador por um dia.
const files: Record<string, string> = { 'logo.svg': logo, 'icon.svg': icon, 'banner.svg': banner };

export const GET: APIRoute = ({ params }) => {
  const body = files[params.file ?? ''];
  if (!body) return new Response(null, { status: 404 });
  return new Response(body, { headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' } });
};
