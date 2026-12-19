import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { crc16, pixKey, pixPayload } from '../src/modules/checkout/pix.ts';
import { cartCoupon, couponDiscount, removeCoupon, saveCoupon } from '../src/modules/shop/coupons.ts';
import { makeQuote, createOrder, orderByToken, pickupAddress } from '../src/modules/checkout/orders.ts';
import { districtKey, quoteDelivery, removeDistrict, saveDeliveryMode, saveDistrict, savePickup, saveStateTable } from '../src/modules/checkout/delivery.ts';
import { updateOrder } from '../src/modules/checkout/admin.ts';
import { saveMode, storeMode } from '../src/modules/admin/mode.ts';
import { nextSteps, statusLabel } from '../src/modules/checkout/status.ts';
import { orderSummary, parseMessages, defaultMessages } from '../src/modules/checkout/whatsapp-order.ts';

const variant = '12345678-abcd-abcd-abcd-123456789abc';

function fixture(t, stock = 2) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const directory = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(directory).filter(name => name.endsWith('.sql')).sort())
    sqlite.exec(readFileSync(new URL(name, directory), 'utf8'));
  sqlite.exec(`INSERT INTO products(id,name,price_cents,status) VALUES('p','Camiseta',5000,'published');
    INSERT INTO variants(id,product_id,sku,color,size,stock) VALUES('${variant}','p','SKU','Preta','M',${stock});
    INSERT INTO customers(id,name,email,password_hash,cart) VALUES
      ('a','Ana','a@example.test','x','${variant}_1'),('b','Bia','b@example.test','x','${variant}_1');
    INSERT INTO addresses(id,customer_id,recipient,postal_code,street,number,district,city,state) VALUES
      ('aa','a','Ana','','Rua A','10','Jardim Botânico','Porto Alegre','RS'),
      ('bb','b','Bia','90000002','Rua B','20','Centro','Porto Alegre','RS');`);
  const db = {
    prepare(sql) {
      const query = sqlite.prepare(sql);
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        first(key) { const row = query.get(...values) ?? null; return key ? row?.[key] : row; },
        all() { return { results: query.all(...values) }; },
        run() { return { meta: query.run(...values) }; },
      };
    },
    batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const result = statements.map(statement => statement.run());
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const user = (id, quantity = 1) => ({ id, name: id === 'a' ? 'Ana' : 'Bia', cart: variant + '_' + quantity });
  const stockRow = () => ({ ...sqlite.prepare('SELECT stock,reserved FROM variants').get() });
  return { sqlite, db, user, stockRow };
}

const form = values => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) {
    if (Array.isArray(value)) value.forEach(item => data.append(key, item));
    else data.set(key, value);
  }
  return data;
};

test('Pix copia e cola segue o BR Code do Banco Central', () => {
  assert.equal(crc16('123456789'), '29B1');
  // Exemplo do manual do BR Code (chave aleatória, sem valor).
  const example = '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***6304';
  assert.equal(crc16(example), '1D3D');
  assert.equal(pixKey('123.456.789-01'), '12345678901');
  assert.equal(pixKey('(51) 99999-1234'), '+5551999991234');
  assert.equal(pixKey('Loja@Example.test'), 'loja@example.test');
  const payload = pixPayload({ key: 'loja@example.test', name: 'José da Silva Comércio Ltda ME', city: 'São Paulo', cents: 12345, reference: 'ABC-123' });
  assert.match(payload, /5406123\.45/);
  assert.match(payload, /5925Jose da Silva Comercio Lt/);
  assert.match(payload, /6009Sao Paulo/);
  assert.match(payload, /62100506ABC123/);
  assert.equal(payload.slice(-4), crc16(payload.slice(0, -4)));
});

test('cupom: maior desconto vence, código menor mantém o automático e usos contam ao pagar', async t => {
  const { db, sqlite } = fixture(t);
  await saveCoupon(db, form({ type: 'auto', label: 'Semana', kind: 'percent', amount: '15', min: '40,00', active: '1' }));
  await saveCoupon(db, form({ type: 'code', code: 'boas5', kind: 'fixed', amount: '5,00', max_uses: '1', active: '1' }));
  await saveCoupon(db, form({ type: 'code', code: 'BIG', kind: 'percent', amount: '50', active: '1' }));
  await assert.rejects(saveCoupon(db, form({ type: 'code', code: 'BOAS5', kind: 'percent', amount: '5', active: '1' })), /Já existe/);
  assert.equal(couponDiscount({ kind: 'percent', amount: 15 }, 999), 149);
  assert.equal(couponDiscount({ kind: 'fixed', amount: 9000 }, 5000), 5000);

  const nudge = await cartCoupon(db, '', 3000);
  assert.equal(nudge.coupon, null);
  assert.match(nudge.nudge, /Faltam R\$\s?10,00/);
  const automatic = await cartCoupon(db, 'BOAS5', 5000);
  assert.equal(automatic.coupon.label, 'Semana');
  assert.equal(automatic.coupon.discount_cents, 750);
  assert.match(automatic.message, /Mantivemos a promoção/);
  const typed = await cartCoupon(db, 'BIG', 5000);
  assert.equal(typed.coupon.code, 'BIG');
  assert.equal(typed.coupon.discount_cents, 2500);
  assert.match((await cartCoupon(db, 'NADA', 5000)).message, /não encontrado/);

  sqlite.exec("UPDATE coupons SET active=0 WHERE label='Semana'");
  const quote = await makeQuote(db, {}, { id: 'b', name: 'Bia', cart: variant + '_1' }, pickupAddress, 'BOAS5').catch(error => error);
  assert.match(quote.message, /retirada/);
  await savePickup(db, form({ enabled: '1', address: 'Rua da Loja, 1', hours: '9h às 18h' }));
  const id = await makeQuote(db, {}, { id: 'b', name: 'Bia', cart: variant + '_1' }, pickupAddress, 'BOAS5');
  const order = await createOrder(db, { id: 'b', name: 'Bia', cart: variant + '_1' }, id, 'retirada', null, 'vitrine');
  const row = sqlite.prepare('SELECT total_cents,discount_cents,coupon_code,delivery_kind FROM orders WHERE id=?').get(order.id);
  assert.deepEqual({ ...row }, { total_cents: 4500, discount_cents: 500, coupon_code: 'BOAS5', delivery_kind: 'pickup' });
  assert.deepEqual({ ...sqlite.prepare("SELECT used,reserved FROM coupons WHERE code='BOAS5'").get() }, { used: 0, reserved: 1 });
  // Esgotado: o único uso já está reservado.
  assert.match((await cartCoupon(db, 'BOAS5', 5000)).message, /esgotou/);
  await updateOrder(db, form({ order: order.id, status: 'paid' }));
  assert.deepEqual({ ...sqlite.prepare("SELECT used,reserved FROM coupons WHERE code='BOAS5'").get() }, { used: 1, reserved: 0 });
  await assert.rejects(removeCoupon(db, form({ coupon_id: sqlite.prepare("SELECT id FROM coupons WHERE code='BOAS5'").get().id })), /Pause/);
  await updateOrder(db, form({ order: order.id, status: 'cancelled' }));
  assert.deepEqual({ ...sqlite.prepare("SELECT used,reserved FROM coupons WHERE code='BOAS5'").get() }, { used: 0, reserved: 0 });
});

test('pedido da vitrine não reserva, baixa ao marcar pago, devolve ao cancelar e recusa sem estoque', async t => {
  const { db, sqlite, user, stockRow } = fixture(t, 1);
  await savePickup(db, form({ enabled: '1', address: 'Rua da Loja, 1' }));
  const a = await makeQuote(db, {}, user('a'), pickupAddress);
  const b = await makeQuote(db, {}, user('b'), pickupAddress);
  const first = await createOrder(db, user('a'), a, 'retirada', null, 'vitrine');
  assert.match(first.token, /^[a-f0-9]{48}$/);
  assert.equal((await orderByToken(db, first.token)).id, a);
  assert.equal(await orderByToken(db, 'f'.repeat(48)), null);
  assert.deepEqual(stockRow(), { stock: 1, reserved: 0 });
  // Sem reserva, outro comprador ainda consegue pedir a última unidade; o primeiro a ser pago leva.
  const second = await createOrder(db, user('b'), b, 'retirada', null, 'vitrine');
  const row = sqlite.prepare('SELECT channel,expires,status,delivery_address FROM orders WHERE id=?').get(a);
  assert.equal(row.channel, 'vitrine');
  assert.equal(row.expires, null);
  assert.equal(JSON.parse(row.delivery_address)[2], 'Rua da Loja, 1');
  await updateOrder(db, form({ order: a, status: 'paid' }));
  assert.deepEqual(stockRow(), { stock: 0, reserved: 0 });
  await assert.rejects(updateOrder(db, form({ order: second.id, status: 'paid' })), /Estoque insuficiente/);
  await assert.rejects(updateOrder(db, form({ order: a, status: 'shipped' })), /status/);
  await updateOrder(db, form({ order: a, status: 'preparing' }));
  assert.equal(statusLabel('preparing', 'pickup'), 'Pronto para retirar');
  await updateOrder(db, form({ order: a, status: 'cancelled' }));
  assert.deepEqual(stockRow(), { stock: 1, reserved: 0 });
  // Agora sem estoque na criação: o pedido é recusado.
  sqlite.exec(`INSERT INTO stock_movements(request_id,variant_id,delta,reason) VALUES('zera','${variant}',-1,'Ajuste')`);
  sqlite.exec(`UPDATE customers SET cart='${variant}_1' WHERE id='a'`);
  await assert.rejects(makeQuote(db, {}, user('a'), pickupAddress), /disponibilidade/);
});

test('entrega local usa o bairro sem CEP; nacional por tabela só nos estados marcados', async t => {
  const { db, user } = fixture(t);
  await assert.rejects(saveDeliveryMode(db, form({ mode: 'local' })), /bairro/);
  await saveDistrict(db, form({ name: 'Jardim  Botanico', price: '8,50', eta: 'Mesmo dia' }));
  await assert.rejects(saveDistrict(db, form({ name: 'jardim botânico', price: '1' })), /já está na lista/);
  assert.equal(districtKey('Jardim Botânico'), districtKey('jardim botanico'));
  await saveDeliveryMode(db, form({ mode: 'local' }));
  const local = await makeQuote(db, {}, user('a'), 'aa');
  const options = JSON.parse((await db.prepare('SELECT options FROM checkout_quotes WHERE id=?').bind(local).first()).options);
  assert.deepEqual(options.map(option => [option.kind, option.cents, option.eta]), [['local', 850, 'Mesmo dia']]);
  await assert.rejects(makeQuote(db, {}, user('b'), 'bb'), /Ainda não entregamos no bairro Centro/);
  const district = (await db.prepare('SELECT id FROM delivery_districts').first()).id;
  await assert.rejects(removeDistrict(db, form({ district_id: district })), /pelo menos um bairro/);
  const order = await createOrder(db, user('a'), local, options[0].id, null, 'vitrine');
  assert.deepEqual(nextSteps('paid', 'local'), [['shipped', 'Saiu para entrega']]);
  await updateOrder(db, form({ order: order.id, status: 'paid' }));
  await updateOrder(db, form({ order: order.id, status: 'shipped' }));
  assert.equal(statusLabel('shipped', 'local'), 'Saiu para entrega');

  await assert.rejects(saveStateTable(db, form({ state: ['SP'] })), /valor para SP/);
  await saveStateTable(db, form({ state: ['SP'], price_SP: '20', price_RS: '5' }));
  await saveDeliveryMode(db, form({ mode: 'fixed' }));
  const rows = await db.prepare('SELECT state,cents,days FROM state_freight').all();
  assert.deepEqual(rows.results.map(row => ({ ...row })), [{ state: 'SP', cents: 2000, days: null }]);
  assert.deepEqual(await quoteDelivery(db, {}, { postal_code: '90000002', state: 'RS', district: 'Centro' }, []), []);
  await savePickup(db, form({ enabled: '1', address: 'Rua da Loja, 1' }));
  const withPickup = await quoteDelivery(db, {}, { postal_code: '01000000', state: 'SP', district: 'Sé' }, []);
  assert.deepEqual(withPickup.map(option => option.kind), ['national', 'pickup']);
});

test('modelo exige confirmação com pedidos em andamento e mensagens do WhatsApp têm limite', async t => {
  const { db, user } = fixture(t);
  assert.equal(await storeMode(db), 'loja');
  await saveMode(db, form({ mode: 'vitrine' }));
  assert.equal(await storeMode(db), 'vitrine');
  await savePickup(db, form({ enabled: '1', address: 'Rua da Loja, 1' }));
  const quote = await makeQuote(db, {}, user('a'), pickupAddress);
  await createOrder(db, user('a'), quote, 'retirada', null, 'vitrine');
  await assert.rejects(saveMode(db, form({ mode: 'loja' })), /confirmação/);
  await saveMode(db, form({ mode: 'loja', confirm: '1' }));
  assert.equal(await storeMode(db), 'loja');

  assert.deepEqual(parseMessages(form({ message_paid: '', message_help: 'Oi!' })), { paid: defaultMessages.paid, help: 'Oi!' });
  assert.throws(() => parseMessages(form({ message_paid: 'x'.repeat(201), message_help: 'Oi' })), /200/);
  const text = orderSummary('Olá!', { number: 'ABC', subtotal_cents: 5000, total_cents: 4500, shipping_cents: 0, discount_cents: 500,
    coupon_code: 'BOAS5', shipping_label: 'Retirada no local', delivery_address: '["Ana","","Rua da Loja, 1","","","","",""]', delivery_kind: 'pickup' },
    [{ name: 'Camiseta', color: 'Preta', size: 'M', quantity: 1, price_cents: 5000, note: '' }], 'Loja', { name: 'Ana', phone: '5551999991234' },
    'https://loja.test/pedido/?t=1');
  assert.match(text, /Cupom BOAS5: −R\$\s?5,00/);
  assert.match(text, /Local: Rua da Loja, 1/);
  assert.match(text, /\(51\) 99999-1234/);
  assert.match(text, /^Olá!/);
  assert.match(text, /ABC/);
  assert.match(text, /https:\/\/loja\.test\/pedido\/\?t=1/);
});
