import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, form } from './fixtures/db.mjs';
import { favoritesCookie, maxFavorites, parseFavorites, readFavorites, toggleFavorite } from '../src/modules/shop/favorites.ts';
import { cardsByIds } from '../src/modules/shop/catalog.ts';
import { footerPages, pageBlocks, pageBySlug, slugify } from '../src/modules/shop/pages.ts';
import { savePage } from '../src/modules/admin/pages.ts';
import { orderItems, saveOrder } from '../src/modules/catalog/order.ts';

function jar(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    get: name => store.has(name) ? { value: store.get(name) } : undefined,
    set: (name, value) => store.set(name, value),
    delete: name => store.delete(name),
  };
}
const url = new URL('https://loja.test/');
const seed = sqlite => sqlite.exec(`INSERT INTO products(id,name,price_cents,status) VALUES('a','Anel',9900,'published'),('b','Brinco',5900,'published'),('r','Rascunho',100,'draft');
  INSERT INTO customers(id,name,email,phone,password_hash) VALUES('c1','Ana Lima','ana@exemplo.com','','x');`);

test('favoritos no aparelho: cookie, só produtos publicados, limite', async (t) => {
  const { db, sqlite } = fixture(t);
  seed(sqlite);
  const cookies = jar();
  assert.deepEqual(await toggleFavorite(db, cookies, url, null, 'a'), { on: true, count: 1 });
  assert.deepEqual(await toggleFavorite(db, cookies, url, null, 'b'), { on: true, count: 2 });
  assert.equal(await toggleFavorite(db, cookies, url, null, 'r'), null);
  assert.equal(await toggleFavorite(db, cookies, url, null, '../x'), null);
  assert.equal(cookies.store.get(favoritesCookie), 'b.a');
  assert.deepEqual((await cardsByIds(db, await readFavorites(db, cookies, url, null))).map(card => card.name), ['Brinco', 'Anel']);
  assert.deepEqual(await toggleFavorite(db, cookies, url, null, 'a', true), { on: true, count: 2 });
  assert.deepEqual(await toggleFavorite(db, cookies, url, null, 'a'), { on: false, count: 1 });
  await toggleFavorite(db, cookies, url, null, 'b');
  assert.equal(cookies.store.has(favoritesCookie), false);
  assert.equal(parseFavorites(Array.from({ length: 90 }, (_, i) => 'p' + i).join('.')).length, maxFavorites);
  assert.deepEqual(parseFavorites('{"x":1}'), []);
});

test('favoritos na conta: ao entrar, o aparelho passa para a conta', async (t) => {
  const { db, sqlite } = fixture(t);
  seed(sqlite);
  const cookies = jar({ [favoritesCookie]: 'b' });
  const customer = { id: 'c1', name: 'Ana', email: 'ana@exemplo.com', phone: '', cart: '', favorites: '["a"]' };
  assert.deepEqual(await readFavorites(db, cookies, url, customer), ['a', 'b']);
  assert.equal(cookies.store.has(favoritesCookie), false);
  assert.equal(sqlite.prepare("SELECT favorites FROM customers WHERE id='c1'").get().favorites, '["a","b"]');
  assert.deepEqual(await toggleFavorite(db, cookies, url, customer, 'a'), { on: false, count: 1 });
  assert.equal(sqlite.prepare("SELECT favorites FROM customers WHERE id='c1'").get().favorites, '["b"]');
  assert.equal(cookies.store.has(favoritesCookie), false);
});

test('páginas do rodapé: endereço, ligar/desligar, ordem e texto', async (t) => {
  const { db } = fixture(t);
  assert.equal(slugify('Trocas & Devoluções'), 'trocas-devolucoes');
  await savePage(db, form({ title: 'Trocas & Devoluções', body: 'Até 30 dias.\n\n## Como trocar\nFale conosco.\n\n- Peça sem uso\n- Com etiqueta' }));
  await savePage(db, form({ title: 'Guia de tamanhos', slug: 'tamanhos', body: '' }));
  await assert.rejects(savePage(db, form({ title: 'Outra', slug: 'tamanhos' })), /já existe/i);
  await assert.rejects(savePage(db, form({ title: 'Conta', slug: 'conta' })), /outro endereço/);
  assert.deepEqual((await footerPages(db)).map(page => page.slug), ['trocas-devolucoes', 'tamanhos']);
  const page = await pageBySlug(db, 'trocas-devolucoes');
  assert.deepEqual(pageBlocks(page.body), [
    { kind: 'paragraph', text: 'Até 30 dias.' },
    { kind: 'heading', text: 'Como trocar' },
    { kind: 'paragraph', text: 'Fale conosco.' },
    { kind: 'list', items: ['Peça sem uso', 'Com etiqueta'] },
  ]);
  const ids = (await orderItems(db, 'pages')).map(item => item.id);
  await saveOrder(db, 'pages', form({ previous_order: JSON.stringify(ids), item_order: JSON.stringify([...ids].reverse()) }), null);
  assert.deepEqual((await footerPages(db)).map(page => page.slug), ['tamanhos', 'trocas-devolucoes']);
  await savePage(db, form({ action: 'toggle', id: ids[0] }));
  assert.deepEqual((await footerPages(db)).map(page => page.slug), ['tamanhos']);
  assert.equal(await pageBySlug(db, 'trocas-devolucoes'), null);
});
