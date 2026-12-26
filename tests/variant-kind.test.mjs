import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixtures/db.mjs';
import { readDraft } from '../src/modules/catalog/input.ts';
import { product, variantText } from '../src/modules/shop/catalog.ts';
import { choices } from '../src/modules/shop/cart.ts';

const form = (values, lists = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  for (const [k, vs] of Object.entries(lists)) for (const v of vs) f.append(k, v);
  return f;
};
const rows = (sizes, kinds, extra = {}) => ({ sku: sizes.map((_, i) => 'S' + i), color: sizes.map(() => 'Padrão'), size: sizes, kind: kinds, stock: sizes.map(() => '1'), ...extra });

test('Tamanho e Tipo são campos separados: tamanho em maiúsculas, tipo como foi escrito, um dos dois obrigatório', () => {
  const draft = readDraft(form({ name: 'X', price: '10' }, rows(['gg', '', 'p'], ['', 'Loja', 'Slim'])));
  assert.deepEqual(draft.variants.map(v => [v.size, v.kind]), [['GG', ''], ['', 'Loja'], ['P', 'Slim']]);
  assert.throws(() => readDraft(form({ name: 'X', price: '10' }, rows([''], ['']))), /tamanho ou o tipo/);
  assert.throws(() => readDraft(form({ name: 'X', price: '10' }, rows(['', ''], ['Loja', 'loja']))), /combinação diferente/);
  // Formulário antigo, sem o campo Tipo, continua valendo.
  const old = form({ name: 'X', price: '10' }, { sku: ['A'], color: ['Preta'], size: ['m'], stock: ['1'] });
  assert.deepEqual(readDraft(old).variants.map(v => [v.size, v.kind]), [['M', '']]);
});

test('Tipo da principal vale para a primeira variação, que usa os preços do produto', () => {
  const draft = readDraft(form({ name: 'X', price: '1500', main_type: 'Loja', main_row: '1' },
    rows(['', ''], ['antigo', 'Catálogo'], { variant_price: ['99', '600'], variant_promo: ['', ''], variant_monthly: ['9', '49'] })));
  assert.deepEqual(draft.variants.map(v => [v.kind, v.price_cents, v.monthly_cents]), [['Loja', null, null], ['Catálogo', 60000, 4900]]);
});

test('preço promocional da variação: cobrado no lugar do normal, que fica riscado', () => {
  const draft = readDraft(form({ name: 'X', price: '10' }, rows(['P'], [''], { variant_price: ['600'], variant_promo: ['500'] })));
  assert.deepEqual([draft.variants[0].price_cents, draft.variants[0].compare_at_cents], [50000, 60000]);
  assert.throws(() => readDraft(form({ name: 'X', price: '10' }, rows(['P'], [''], { variant_price: [''], variant_promo: ['500'] }))), /preço normal da variação/);
  assert.throws(() => readDraft(form({ name: 'X', price: '10' }, rows(['P'], [''], { variant_price: ['500'], variant_promo: ['500'] }))), /menor/);
});

test('produto com Tipo: ordem de cadastro, riscado por variação e sacola sem repetir a cor única', async t => {
  const { sqlite, db } = fixture(t);
  sqlite.exec(`INSERT INTO products(id,name,price_cents,compare_at_cents,status,no_delivery) VALUES('p','Ezer Moda',150000,180000,'published',1);
    INSERT INTO variants(id,product_id,sku,color,size,kind,stock,price_cents,compare_at_cents) VALUES
      ('11111111-1111-1111-1111-111111111111','p','L','Padrão','','Loja',9,NULL,NULL),
      ('22222222-2222-2222-2222-222222222222','p','C','Padrão','','Catálogo',9,50000,60000),
      ('33333333-3333-3333-3333-333333333333','p','V','Padrão','','Vitrine',9,90000,NULL);`);
  const item = await product(db, 'p');
  assert.deepEqual(item.options.map(o => [o.kind, o.price_cents, o.compare_at_cents]),
    [['Loja', 150000, 180000], ['Catálogo', 50000, 60000], ['Vitrine', 90000, null]]);
  const [line] = await choices(db, ['22222222-2222-2222-2222-222222222222']);
  assert.equal(variantText(line), 'Catálogo');
  assert.equal(variantText({ color: 'Preta', size: 'M', kind: '' }), 'Preta · M');
});
