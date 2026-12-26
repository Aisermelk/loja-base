import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixtures/db.mjs';
import { optionLabel } from '../src/modules/catalog/repository.ts';
import { product } from '../src/modules/shop/catalog.ts';
import { choices } from '../src/modules/shop/cart.ts';

const form = values => { const f = new FormData(); for (const [k, v] of Object.entries(values)) f.set(k, v); return f; };

test('nome da escolha: vazio volta para Tamanho, espaços somem, até 20 letras', () => {
  assert.equal(optionLabel(form({})), null);
  assert.equal(optionLabel(form({ option_label: '  Plano   da  loja ' })), 'Plano da loja');
  assert.throws(() => optionLabel(form({ option_label: 'x'.repeat(21) })), /20/);
});

test('produto com nome da escolha mantém a ordem cadastrada (Loja primeiro) e a sacola mostra "Plano: Loja"', async t => {
  const { sqlite, db } = fixture(t);
  sqlite.exec(`INSERT INTO products(id,name,price_cents,status,no_delivery,option_label) VALUES('p','Ezer Moda',150000,'published',1,'Plano');
    INSERT INTO variants(id,product_id,sku,color,size,stock) VALUES
      ('11111111-1111-1111-1111-111111111111','p','L','Padrão','Loja',9),
      ('22222222-2222-2222-2222-222222222222','p','C','Padrão','Catálogo',9),
      ('33333333-3333-3333-3333-333333333333','p','V','Padrão','Vitrine',9);`);
  const item = await product(db, 'p');
  assert.equal(item.option_label, 'Plano');
  assert.deepEqual(item.options.map(o => o.size), ['Loja', 'Catálogo', 'Vitrine']);
  const [line] = await choices(db, ['11111111-1111-1111-1111-111111111111']);
  assert.equal(line.option_label, 'Plano');
});
