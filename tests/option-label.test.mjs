import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixtures/db.mjs';
import { optionLabel } from '../src/modules/catalog/repository.ts';
import { readDraft } from '../src/modules/catalog/input.ts';
import { product } from '../src/modules/shop/catalog.ts';
import { choices } from '../src/modules/shop/cart.ts';

const form = (values, lists = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  for (const [k, vs] of Object.entries(lists)) for (const v of vs) f.append(k, v);
  return f;
};
const rows = (sizes, extra = {}) => ({ sku: sizes.map((_, i) => 'S' + i), color: sizes.map(() => 'Padrão'), size: sizes, stock: sizes.map(() => '1'), ...extra });

test('variações por: só Tamanho (padrão) ou Tipo', () => {
  assert.equal(optionLabel(form({})), null);
  assert.equal(optionLabel(form({ option_label: 'Tipo' })), 'Tipo');
  assert.equal(optionLabel(form({ option_label: 'qualquer' })), null);
});

test('Tipo mantém o texto como escrito; Tamanho continua em maiúsculas', () => {
  assert.deepEqual(readDraft(form({ name: 'X', price: '10' }, rows(['gg', 'p']))).variants.map(v => v.size), ['GG', 'P']);
  assert.deepEqual(readDraft(form({ name: 'X', price: '10', option_label: 'Tipo' }, rows(['Loja', 'Catálogo']))).variants.map(v => v.size), ['Loja', 'Catálogo']);
});

test('Tipo principal vira a primeira variação e usa os preços do produto', () => {
  const draft = readDraft(form({ name: 'X', price: '1500', option_label: 'Tipo', main_type: 'Loja' },
    rows(['antigo', 'Catálogo'], { variant_price: ['99', '600'], variant_promo: ['', ''], variant_monthly: ['9', '49'] })));
  assert.deepEqual(draft.variants.map(v => [v.size, v.price_cents, v.monthly_cents]), [['Loja', null, null], ['Catálogo', 60000, 4900]]);
});

test('preço promocional da variação: cobrado no lugar do normal, que fica riscado', () => {
  const draft = readDraft(form({ name: 'X', price: '10' }, rows(['P'], { variant_price: ['600'], variant_promo: ['500'] })));
  assert.deepEqual([draft.variants[0].price_cents, draft.variants[0].compare_at_cents], [50000, 60000]);
  assert.throws(() => readDraft(form({ name: 'X', price: '10' }, rows(['P'], { variant_price: [''], variant_promo: ['500'] }))), /preço normal da variação/);
  assert.throws(() => readDraft(form({ name: 'X', price: '10' }, rows(['P'], { variant_price: ['500'], variant_promo: ['500'] }))), /menor/);
});

test('produto por Tipo: ordem cadastrada (principal primeiro), riscado por variação e sacola com "Tipo: Loja"', async t => {
  const { sqlite, db } = fixture(t);
  sqlite.exec(`INSERT INTO products(id,name,price_cents,compare_at_cents,status,no_delivery,option_label) VALUES('p','Ezer Moda',150000,180000,'published',1,'Tipo');
    INSERT INTO variants(id,product_id,sku,color,size,stock,price_cents,compare_at_cents) VALUES
      ('11111111-1111-1111-1111-111111111111','p','L','Padrão','Loja',9,NULL,NULL),
      ('22222222-2222-2222-2222-222222222222','p','C','Padrão','Catálogo',9,50000,60000),
      ('33333333-3333-3333-3333-333333333333','p','V','Padrão','Vitrine',9,90000,NULL);`);
  const item = await product(db, 'p');
  assert.deepEqual(item.options.map(o => [o.size, o.price_cents, o.compare_at_cents]),
    [['Loja', 150000, 180000], ['Catálogo', 50000, 60000], ['Vitrine', 90000, null]]);
  const [line] = await choices(db, ['22222222-2222-2222-2222-222222222222']);
  assert.deepEqual([line.option_label, line.price_cents], ['Tipo', 50000]);
});
