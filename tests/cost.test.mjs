import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, form } from './fixtures/db.mjs';
import { costInCents } from '../src/modules/catalog/input.ts';
import { finance } from '../src/modules/checkout/finance.ts';

const variant = '12345678-abcd-abcd-abcd-123456789abc';
function store(t, cost) {
  const { sqlite, db } = fixture(t);
  sqlite.exec(`INSERT INTO products(id,name,price_cents,status,cost_cents) VALUES('p','Anel',6990,'published',${cost});
    INSERT INTO variants(id,product_id,sku,color,size,stock) VALUES('${variant}','p','SKU','Ouro','U',10);
    INSERT INTO customers(id,name,email,password_hash) VALUES('a','Ana','a@example.test','x');`);
  let n = 0;
  const order = (quantity, total) => {
    const id = crypto.randomUUID();
    sqlite.prepare(`INSERT INTO orders(id,customer_id,number,status,total_cents,checkout,channel)
      VALUES(?,?,?,'pending',?,?,'vitrine')`).run(id, 'a', String(++n), total,
      JSON.stringify([{ id: variant, quantity, price_cents: 6990 }]));
    return id;
  };
  return { sqlite, db, order };
}

test('custo aceita vazio e zero e recusa formatos inválidos', () => {
  assert.equal(costInCents(''), null);
  assert.equal(costInCents('0'), 0);
  assert.equal(costInCents('25,5'), 2550);
  assert.throws(() => costInCents('1.000,00'), /custo/);
});

test('o custo fica gravado no pedido e o Financeiro soma faturamento e custo dos confirmados', async t => {
  const { sqlite, db, order } = store(t, 2500);
  const paid = order(2, 15980);
  order(1, 7990); // pendente: fica fora do faturamento e do custo
  sqlite.prepare("UPDATE orders SET status='paid' WHERE id=?").run(paid);
  // Mudar o custo depois não altera o pedido já feito.
  sqlite.exec("UPDATE products SET cost_cents=9999");
  const result = await finance(db, new URLSearchParams());
  assert.equal(result.totals.find(row => row.payment_status === 'received').cents, 15980);
  assert.deepEqual({ ...result.cost }, { cents: 5000, missing: 0 });
});

test('pedido de produto sem custo é contado à parte', async t => {
  const { sqlite, db, order } = store(t, 'NULL');
  sqlite.prepare("UPDATE orders SET status='paid' WHERE id=?").run(order(1, 7990));
  const result = await finance(db, new URLSearchParams());
  assert.deepEqual({ ...result.cost }, { cents: 0, missing: 1 });
});
