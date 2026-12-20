import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, form } from './fixtures/db.mjs';
import { blocksAdmin, saveBlocks } from '../src/modules/admin/blocks.ts';
import { homeBlocks, priceFilter, rangeLink } from '../src/modules/shop/blocks.ts';
import { collection } from '../src/modules/shop/catalog.ts';
import { orderItems, saveOrder } from '../src/modules/catalog/order.ts';

const env = db => ({ DB: db, MEDIA: {} });

test('blocos: tudo desligado por padrão', async (t) => {
  const { db } = fixture(t);
  const home = await homeBlocks(db);
  assert.deepEqual([home.benefits, home.ranges, home.about, home.options.newsletter], [[], [], null, false]);
});

test('vantagens: criar no fim, desligar, ordenar e excluir', async (t) => {
  const { db } = fixture(t);
  await saveBlocks(env(db), form({ action: 'benefit', icon: 'truck', title: 'Frete grátis', text: 'Acima de R$ 299' }));
  await saveBlocks(env(db), form({ action: 'benefit', icon: 'card', title: '10x sem juros' }));
  await assert.rejects(saveBlocks(env(db), form({ action: 'benefit', icon: 'x', title: 'A' })), /ícone/);
  let { benefits } = await blocksAdmin(db);
  assert.deepEqual(benefits.map(item => item.title), ['Frete grátis', '10x sem juros']);
  await saveBlocks(env(db), form({ action: 'benefit_toggle', id: benefits[0].id }));
  assert.deepEqual((await homeBlocks(db)).benefits.map(item => item.title), ['10x sem juros']);
  const ids = benefits.map(item => item.id);
  await saveOrder(db, 'benefits', form({ previous_order: JSON.stringify(ids), item_order: JSON.stringify([...ids].reverse()) }), null);
  assert.deepEqual((await orderItems(db, 'benefits')).map(item => item.name), ['10x sem juros', 'Frete grátis']);
  await saveBlocks(env(db), form({ action: 'benefit_delete', id: ids[0] }));
  assert.equal((await blocksAdmin(db)).benefits.length, 1);
});

test('faixas de preço: valores em reais, link e filtro da coleção', async (t) => {
  const { db, sqlite } = fixture(t);
  await saveBlocks(env(db), form({ action: 'range', label: 'Até R$ 500', min: '', max: '500' }));
  await saveBlocks(env(db), form({ action: 'range', label: 'Acima de R$ 1.000', min: '1.000', max: '' }));
  await assert.rejects(saveBlocks(env(db), form({ action: 'range', label: 'X', min: '500', max: '100' })), /maior/);
  const { ranges } = await homeBlocks(db);
  assert.deepEqual(ranges.map(range => [range.min_cents, range.max_cents]), [[0, 50000], [100000, null]]);
  assert.equal(rangeLink(ranges[0]), '/?preco=0-500#colecao');
  assert.equal(rangeLink(ranges[1]), '/?preco=1000-#colecao');
  assert.deepEqual(priceFilter('1000-'), { min: 100000, max: null, raw: '1000-' });
  assert.equal(priceFilter('500-100'), null);
  assert.equal(priceFilter('abc'), null);
  for (const [id, price] of [['a', 30000], ['b', 80000], ['c', 150000]]) {
    sqlite.prepare(`INSERT INTO products(id,name,price_cents,status) VALUES(?,?,?,'published')`).run(id, 'Peça ' + id, price);
  }
  const names = async query => (await collection(db, new URLSearchParams(query))).items.map(item => item.id).sort();
  assert.deepEqual(await names('preco=0-500'), ['a']);
  assert.deepEqual(await names('preco=1000-'), ['c']);
  assert.deepEqual(await names('preco=500-1000'), ['b']);
});

test('sobre e novidades: liga e desliga, link seguro', async (t) => {
  const { db } = fixture(t);
  await assert.rejects(saveBlocks(env(db), form({ action: 'about', title: 'Nossa história', link: 'javascript:alert(1)' })), /link/);
  await saveBlocks(env(db), form({ action: 'about', kicker: 'Desde 1998', title: 'Nossa história', text: 'Joias feitas à mão.', cta: 'Conheça', link: '/pagina/sobre' }));
  assert.equal((await homeBlocks(db)).about, null);
  await saveBlocks(env(db), form({ action: 'about_toggle', enabled: '1' }));
  assert.equal((await homeBlocks(db)).about.title, 'Nossa história');
  await saveBlocks(env(db), form({ action: 'newsletter_toggle', enabled: '1' }));
  await saveBlocks(env(db), form({ action: 'newsletter', title: 'Fique por dentro', text: '' }));
  await saveBlocks(env(db), form({ action: 'ranges_title', title: 'Por valor' }));
  const { options } = await homeBlocks(db);
  assert.deepEqual([options.newsletter, options.newsletterTitle, options.rangesTitle], [true, 'Fique por dentro', 'Por valor']);
});
