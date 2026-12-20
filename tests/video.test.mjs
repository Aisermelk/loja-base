import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, form } from './fixtures/db.mjs';
import { saveHighlight } from '../src/modules/admin/highlights.ts';
import { saveBlocks } from '../src/modules/admin/blocks.ts';
import { showcaseHighlights } from '../src/modules/shop/highlights.ts';
import { homeBlocks } from '../src/modules/shop/blocks.ts';

// MP4 mínimo: caixas ftyp, moov e mdat (o servidor só confere a estrutura).
const box = (type, size = 16) => { const b = new Uint8Array(size); new DataView(b.buffer).setUint32(0, size); b.set(new TextEncoder().encode(type), 4); return b; };
const mp4 = () => new File([box('ftyp'), box('moov'), box('mdat')], 'v.mp4', { type: 'video/mp4' });
function bucket() {
  const store = new Map();
  return { store, put: async (key, data) => store.set(key, data), delete: async keys => [keys].flat().forEach(key => store.delete(key)), get: async () => null };
}
const seedImage = sqlite => sqlite.exec(`INSERT INTO media(id,name,mime,bytes) VALUES('11111111-1111-4111-8111-111111111111','capa.webp','image/webp',10)`);
const image = '11111111-1111-4111-8111-111111111111';

test('destaque: vídeo no banner com imagem de capa, trocar e remover', async (t) => {
  const { db, sqlite } = fixture(t);
  seedImage(sqlite);
  const env = { DB: db, MEDIA: bucket() };
  await assert.rejects(saveHighlight(env, form({ title: 'Sem capa', video_upload: mp4(), product_id: '' })), /imagem/);
  assert.equal(env.MEDIA.store.size, 0, 'vídeo recusado não fica no R2');
  await saveHighlight(env, form({ title: 'Coleção', image_id: image, video_upload: mp4() }));
  const [slide] = (await showcaseHighlights(db)).hero;
  assert.ok(slide.video);
  assert.ok(env.MEDIA.store.has('catalog/' + slide.video));
  const id = sqlite.prepare('SELECT id FROM storefront_highlights').get().id;
  await saveHighlight(env, form({ id, title: 'Coleção nova', image_id: image }));
  assert.equal((await showcaseHighlights(db)).hero[0].video, slide.video, 'salvar sem enviar mantém o vídeo');
  await saveHighlight(env, form({ id, title: 'Coleção nova', image_id: image, remove_video: '1' }));
  assert.equal((await showcaseHighlights(db)).hero[0].video, null);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM media_deletions WHERE id=?').get(slide.video).n, 1, 'vídeo antigo entra na fila de remoção');
  await assert.rejects(saveHighlight(env, form({ title: 'Falso', image_id: image, video_upload: new File(['oi'], 'v.mp4', { type: 'video/mp4' }) })), /MP4/);
});

test('sobre: vídeo opcional no lugar da foto', async (t) => {
  const { db } = fixture(t);
  const env = { DB: db, MEDIA: bucket() };
  await saveBlocks(env, form({ action: 'about', title: 'Nossa história', video_upload: mp4() }));
  await saveBlocks(env, form({ action: 'about_toggle', enabled: '1' }));
  const video = (await homeBlocks(db)).about.video_id;
  assert.ok(video);
  await saveBlocks(env, form({ action: 'about', title: 'Nossa história 2' }));
  assert.equal((await homeBlocks(db)).about.video_id, video);
  await saveBlocks(env, form({ action: 'about', title: 'Nossa história 2', remove_video: '1' }));
  assert.equal((await homeBlocks(db)).about.video_id, null);
});
