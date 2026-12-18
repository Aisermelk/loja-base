import { photoKey, thumbKey } from '../admin/media.ts';

// Entrega a foto (ou a miniatura, com ?t=sm) com ETag. O navegador guarda a imagem,
// mas pergunta ao servidor a cada visita: a publicação continua sendo conferida e,
// se nada mudou, a resposta é um 304 sem corpo.
export async function photoResponse(bucket: R2Bucket, request: Request, url: URL, id: string, mime: string) {
  const small = url.searchParams.get('t') === 'sm';
  const item = (small ? await bucket.get(thumbKey(id)) : null) ?? await bucket.get(photoKey(id));
  if (!item) return null;
  const headers = new Headers({
    'Content-Type': item.httpMetadata?.contentType ?? mime,
    'Cache-Control': 'private, no-cache',
    ETag: item.httpEtag,
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
  });
  const known = request.headers.get('If-None-Match');
  if (known && known.split(',').some(tag => tag.trim() === item.httpEtag)) {
    item.body.cancel();
    headers.delete('Content-Type');
    return new Response(null, { status: 304, headers });
  }
  return new Response(item.body, { headers });
}
