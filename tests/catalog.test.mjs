import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { CatalogError, priceInCents, readDraft } from '../src/modules/catalog/input.ts';

function makeForm() {
  const form = new FormData();
  form.set('name', ' Camiseta ');
  form.set('price', '69,90');
  for (const [size, stock] of [['m', '0'], ['G', '5']]) {
    form.append('sku', 'item-' + size);
    form.append('color', 'Preta');
    form.append('size', size);
    form.append('stock', stock);
  }
  return form;
}

test('valores são convertidos para centavos sem arredondamento', () => {
  assert.equal(priceInCents('69,90'), 6990);
  assert.equal(priceInCents('0.01'), 1);
  assert.equal(priceInCents('99.9'), 9990);
  for (const price of ['0', '-1', '9e3', '1.999', '', '1,00.50']) {
    assert.throws(() => priceInCents(price), CatalogError);
  }
});

test('variações preservam o saldo de cada tamanho', () => {
  const item = readDraft(makeForm());
  assert.equal(item.name, 'Camiseta');
  assert.deepEqual(item.variants, [
    { sku: 'ITEM-M', color: 'preta', size: 'M', kind: '', stock: 0, price_cents: null, compare_at_cents: null, monthly_cents: null },
    { sku: 'ITEM-G', color: 'preta', size: 'G', kind: '', stock: 5, price_cents: null, compare_at_cents: null, monthly_cents: null },
  ]);
  assert.equal(item.monthly, null);
});

test('preço e mensalidade por variação são opcionais e validados', () => {
  const form = makeForm();
  form.set('monthly', '119');
  form.append('variant_price', '1290,00');
  form.append('variant_price', '');
  form.append('variant_monthly', '');
  form.append('variant_monthly', '149,9');
  const item = readDraft(form);
  assert.equal(item.monthly, 11900);
  assert.deepEqual(item.variants.map(v => [v.price_cents, v.monthly_cents]), [[129000, null], [null, 14990]]);
  for (const bad of ['0', '1.290,00', 'abc']) {
    const wrong = makeForm();
    wrong.append('variant_price', bad);
    assert.throws(() => readDraft(wrong), CatalogError);
  }
});

test('rejeita variações incompletas, duplicadas ou com saldo inválido', () => {
  for (const [key, value] of [['sku', 'ITEM-M'], ['size', 'M'], ['stock', '-1'], ['stock', '1.2'], ['stock', '']]) {
    const form = makeForm();
    const first = form.get(key);
    form.set(key, first);
    form.append(key, value);
    assert.throws(() => readDraft(form), CatalogError);
  }
  const form = makeForm();
  form.delete('color');
  assert.throws(() => readDraft(form), CatalogError);
});

test('migração bloqueia estoque negativo, SKU repetido e variações órfãs', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(readFileSync(new URL('../migrations/0001_catalog.sql', import.meta.url), 'utf8'));
    db.exec("INSERT INTO products (id, name, price_cents) VALUES ('1','Modelo',6990)");
    assert.equal(db.prepare('SELECT status FROM products').get().status, 'draft');
    const add = db.prepare('INSERT INTO variants VALUES (?, ?, ?, ?, ?, ?)');
    add.run('1', '1', 'SKU-1', 'preta', 'M', 0);
    assert.throws(() => add.run('2', '1', 'sku-1', 'preta', 'G', 2), /UNIQUE/);
    assert.throws(() => add.run('2', '1', 'SKU-2', 'preta', 'M', 1), /UNIQUE/);
    assert.throws(() => add.run('2', '1', 'SKU-2', 'preta', 'G', -1), /CHECK/);
    assert.throws(() => add.run('2', '2', 'SKU-2', 'preta', 'G', 0), /FOREIGN KEY/);
  } finally {
    db.close();
  }
});
