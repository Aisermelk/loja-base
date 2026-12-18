import test from 'node:test';
import assert from 'node:assert/strict';
import { photoResponse } from '../src/modules/shop/photo-response.ts';

function bucket(objects) {
  return {
    get: async (key) => {
      const item = objects[key];
      if (!item) return null;
      return { body: new Blob([item.body]).stream(), httpEtag: item.etag, httpMetadata: { contentType: item.type } };
    },
  };
}
const id = '12345678-abcd-abcd-abcd-123456789abc';

test('entrega a miniatura quando existe e volta para a foto original quando não', async () => {
  const storage = bucket({
    ['catalog/' + id]: { body: 'grande', etag: '"g"', type: 'image/jpeg' },
    ['thumbs/' + id]: { body: 'mini', etag: '"m"', type: 'image/webp' },
  });
  const small = await photoResponse(storage, new Request('https://loja.test/'), new URL('https://loja.test/fotos/x?t=sm'), id, 'image/jpeg');
  assert.equal(await small.text(), 'mini');
  assert.equal(small.headers.get('Content-Type'), 'image/webp');
  assert.equal(small.headers.get('Cache-Control'), 'private, no-cache');

  const legacy = bucket({ ['catalog/' + id]: { body: 'grande', etag: '"g"', type: 'image/jpeg' } });
  const fallback = await photoResponse(legacy, new Request('https://loja.test/'), new URL('https://loja.test/fotos/x?t=sm'), id, 'image/jpeg');
  assert.equal(await fallback.text(), 'grande');
});

test('responde 304 sem corpo quando o navegador já tem a mesma foto', async () => {
  const storage = bucket({ ['catalog/' + id]: { body: 'grande', etag: '"g"', type: 'image/jpeg' } });
  const request = new Request('https://loja.test/', { headers: { 'If-None-Match': '"g"' } });
  const response = await photoResponse(storage, request, new URL('https://loja.test/fotos/x'), id, 'image/jpeg');
  assert.equal(response.status, 304);
  assert.equal(response.headers.get('ETag'), '"g"');
  assert.equal(await photoResponse(bucket({}), request, new URL('https://loja.test/'), id, 'image/jpeg'), null);
});
