import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { crc16, payment, pixKey, pixPayload, savePaymentMethod, savePix } from '../src/modules/checkout/pix.ts';
import { cartCoupon, couponDiscount, removeCoupon, saveCoupon } from '../src/modules/shop/coupons.ts';
import { makeQuote, createOrder, orderByToken, pickupAddress } from '../src/modules/checkout/orders.ts';
import { applyFreeShipping, deliverySettings, districtKey, freeShipping, saveFreeShipping, quoteDelivery, removeDistrict, saveDistrict, saveLocalArea, saveLocalEnabled, saveNational, savePickup, saveStateTable } from '../src/modules/checkout/delivery.ts';
import { updateOrder } from '../src/modules/checkout/admin.ts';
import { features, saveMode, storeMode } from '../src/modules/admin/mode.ts';
import { nextSteps, statusLabel } from '../src/modules/checkout/status.ts';
import { cartSummary, orderSummary, parseMessages, defaultMessages } from '../src/modules/checkout/whatsapp-order.ts';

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
  const order = await createOrder(db, { id: 'b', name: 'Bia', cart: variant + '_1' }, id, 'retirada', null, 'pix');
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
  const first = await createOrder(db, user('a'), a, 'retirada', null, 'pix');
  assert.match(first.token, /^[a-f0-9]{48}$/);
  assert.equal((await orderByToken(db, first.token)).id, a);
  assert.equal(await orderByToken(db, 'f'.repeat(48)), null);
  assert.deepEqual(stockRow(), { stock: 1, reserved: 0 });
  // Sem reserva, outro comprador ainda consegue pedir a última unidade; o primeiro a ser pago leva.
  const second = await createOrder(db, user('b'), b, 'retirada', null, 'pix');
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
  await assert.rejects(saveLocalEnabled(db, form({ enabled: '1' })), /cidade/);
  await saveLocalArea(db, form({ city: 'Curitiba', state: 'pr' }));
  await assert.rejects(saveLocalEnabled(db, form({ enabled: '1' })), /bairro/);
  await saveDistrict(db, form({ name: 'Jardim  Botanico', price: '8,50', eta: 'Mesmo dia' }));
  await assert.rejects(saveDistrict(db, form({ name: 'jardim botânico', price: '1' })), /já está na lista/);
  assert.equal(districtKey('Jardim Botânico'), districtKey('jardim botanico'));
  await saveLocalEnabled(db, form({ enabled: '1' }));
  await assert.rejects(saveNational(db, form({ mode: 'fixed' })), /estado/);
  await saveNational(db, form({ mode: 'none' }));
  await assert.rejects(saveLocalEnabled(db, form({})), /pelo menos uma forma/);
  const local = await makeQuote(db, {}, user('a'), 'aa');
  const options = JSON.parse((await db.prepare('SELECT options FROM checkout_quotes WHERE id=?').bind(local).first()).options);
  assert.deepEqual(options.map(option => [option.kind, option.cents, option.eta]), [['local', 850, 'Mesmo dia']]);
  await assert.rejects(makeQuote(db, {}, user('b'), 'bb'), /Ainda não entregamos no bairro Centro/);
  const district = (await db.prepare('SELECT id FROM delivery_districts').first()).id;
  await assert.rejects(removeDistrict(db, form({ district_id: district })), /pelo menos um bairro/);
  const order = await createOrder(db, user('a'), local, options[0].id, null, 'pix');
  assert.deepEqual(nextSteps('paid', 'local'), [['shipped', 'Saiu para entrega']]);
  await updateOrder(db, form({ order: order.id, status: 'paid' }));
  await updateOrder(db, form({ order: order.id, status: 'shipped' }));
  assert.equal(statusLabel('shipped', 'local'), 'Saiu para entrega');

  await assert.rejects(saveStateTable(db, form({ state: ['SP'] })), /valor para SP/);
  await saveStateTable(db, form({ state: ['SP'], price_SP: '20', price_RS: '5' }));
  await saveNational(db, form({ mode: 'fixed' }));
  const rows = await db.prepare('SELECT state,cents,days FROM state_freight').all();
  assert.deepEqual(rows.results.map(row => ({ ...row })), [{ state: 'SP', cents: 2000, days: null }]);
  assert.deepEqual(await quoteDelivery(db, {}, { postal_code: '90000002', state: 'RS', district: 'Centro' }, []), []);
  await savePickup(db, form({ enabled: '1', address: 'Rua da Loja, 1' }));
  const withPickup = await quoteDelivery(db, {}, { postal_code: '01000000', state: 'SP', district: 'Sé' }, []);
  assert.deepEqual(withPickup.map(option => option.kind), ['national', 'pickup']);
  // Local e nacional juntas: no bairro da lista aparecem as duas; fora dele, só a nacional.
  const both = await quoteDelivery(db, {}, { postal_code: '80000000', state: 'SP', district: 'Jardim Botânico' }, []);
  assert.deepEqual(both.map(option => option.kind), ['local', 'national', 'pickup']);
  await saveLocalEnabled(db, form({}));
  await savePickup(db, form({ address: 'Rua da Loja, 1' }));
  await assert.rejects(saveNational(db, form({ mode: 'none' })), /pelo menos uma forma/);
  // Formato antigo: 'local' como forma única vira entrega local ligada e nacional nenhuma.
  await db.prepare("UPDATE integration_settings SET value='local' WHERE name='shipping_mode'").run();
  const legacy = await deliverySettings(db);
  assert.equal(legacy.national, 'none');
  assert.equal(legacy.area.enabled, true);
});

test('modelo exige confirmação com pedidos em andamento e mensagens do WhatsApp têm limite', async t => {
  const { db, user } = fixture(t);
  assert.equal(await storeMode(db), 'loja');
  await saveMode(db, form({ mode: 'vitrine' }));
  assert.equal(await storeMode(db), 'vitrine');
  await savePickup(db, form({ enabled: '1', address: 'Rua da Loja, 1' }));
  const quote = await makeQuote(db, {}, user('a'), pickupAddress);
  await createOrder(db, user('a'), quote, 'retirada', null, 'pix');
  await assert.rejects(saveMode(db, form({ mode: 'loja' })), /confirmação/);
  await saveMode(db, form({ mode: 'loja', confirm: '1' }));
  assert.equal(await storeMode(db), 'loja');

  assert.deepEqual(parseMessages(form({ message_paid: '', message_help: 'Oi!' })), { ...defaultMessages, help: 'Oi!' });
  // Só as frases enviadas mudam; as outras mantêm o que estava salvo.
  assert.deepEqual(parseMessages(form({ message_cart: 'Quero:' }), { ...defaultMessages, help: 'Oi!' }), { ...defaultMessages, help: 'Oi!', cart: 'Quero:' });
  const cart = cartSummary('Quero:', [{ name: 'Camiseta', color: 'Preta', size: 'M', quantity: 2, price_cents: 5000, note: 'Presente' }], 'Loja', 10000, 'https://loja.test');
  assert.match(cart, /^Quero:/);
  assert.match(cart, /Camiseta – M \(Preta\) ×2/);
  assert.match(cart, /Obs\.: Presente/);
  assert.match(cart, /Total: R\$\s?100,00/);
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

test('planos liberam recursos e o pagamento é Pix manual ou checkout, nunca os dois', async t => {
  const { db } = fixture(t);
  assert.deepEqual(features('catalogo'), { orders: false, coupons: false, integrations: false, accounts: false, optimization: false, maps: false, storeMail: false });
  assert.equal(features('vitrine').orders, true);
  assert.equal(features('vitrine').accounts, false);
  assert.equal(features('vitrine').optimization, false);
  assert.equal(features('loja').accounts, true);
  await saveMode(db, form({ mode: 'catalogo' }));
  assert.equal(await storeMode(db), 'catalogo');
  await assert.rejects(saveMode(db, form({ mode: 'premium' })), /Catálogo, Vitrine ou Loja/);

  assert.equal((await payment(db)).method, 'checkout');
  await assert.rejects(savePaymentMethod(db, form({ method: 'pix' })), /chave/);
  await savePix(db, form({ key: 'loja@example.test', name: 'Loja', city: 'Porto Alegre' }));
  await savePaymentMethod(db, form({ method: 'pix' }));
  assert.equal((await payment(db)).method, 'pix');
  await assert.rejects(savePix(db, form({ key: '', name: 'Loja', city: 'Porto Alegre' })), /obrigatórios/);
  await savePaymentMethod(db, form({ method: 'checkout' }));
  assert.equal((await payment(db)).method, 'checkout');
  // Pix antigo ligado (antes da escolha) conta como Pix manual.
  await db.prepare("DELETE FROM integration_settings WHERE name='payment_method'").run();
  await db.prepare(`UPDATE integration_settings SET value='{"enabled":true,"key":"a@b.co","name":"L","city":"C"}' WHERE name='pix'`).run();
  assert.equal((await payment(db)).method, 'pix');
});

test('desconto por quantidade: faixas somam, só a categoria conta, mínimo de peças e aviso de quantas faltam', async t => {
  const { db, sqlite } = fixture(t);
  sqlite.exec(`INSERT INTO categories(id,name,slug) VALUES('over','Oversized','oversized'),('outra','Outra','outra');
    INSERT INTO categories(id,name,slug,parent_id) VALUES('over-p','Oversized Pretas','oversized-pretas','over');
    UPDATE products SET category_id='over-p' WHERE id='p';
    INSERT INTO products(id,name,price_cents,status,category_id) VALUES('q','Boné',4000,'published','outra');`);
  const line = (product, price, quantity) => ({ product_id: product, price_cents: price, quantity });
  const cart = (...items) => ({ items, subtotal: items.reduce((total, item) => total + item.price_cents * item.quantity, 0) });

  await assert.rejects(saveCoupon(db, form({ type: 'auto', label: 'X', kind: 'tiers', active: '1' })), /pelo menos uma faixa/);
  await assert.rejects(saveCoupon(db, form({ type: 'auto', label: 'X', kind: 'tiers', tier_qty_1: '3', tier_price_1: '180', scope: 'category:nada', active: '1' })), /Vale para/);
  await saveCoupon(db, form({ type: 'auto', label: 'Oversized', kind: 'tiers', tier_qty_1: '4', tier_price_1: '225,00',
    tier_qty_2: '3', tier_price_2: '180,00', scope: 'category:over', active: '1' }));
  const saved = sqlite.prepare("SELECT kind,amount,min_items,scope,tiers FROM coupons WHERE label='Oversized'").get();
  assert.deepEqual({ ...saved }, { kind: 'fixed', amount: 18000, min_items: 3, scope: 'category:over', tiers: '[{"qty":3,"price":18000},{"qty":4,"price":22500}]' });

  // 2 camisetas (R$ 69,90) + boné de outra categoria: o boné não conta.
  const two = await cartCoupon(db, '', cart(line('p', 6990, 2), line('q', 4000, 3)));
  assert.equal(two.coupon, null);
  assert.match(two.nudge, /Falta 1 peça para a promoção Oversized/);
  assert.equal((await cartCoupon(db, '', cart(line('p', 6990, 3)))).coupon.discount_cents, 3 * 6990 - 18000);
  assert.equal((await cartCoupon(db, '', cart(line('p', 6990, 4)))).coupon.discount_cents, 4 * 6990 - 22500);
  // 5 peças: 4 na faixa e 1 com preço normal; 7 peças: 4 + 3.
  assert.equal((await cartCoupon(db, '', cart(line('p', 6990, 5)))).coupon.discount_cents, 5 * 6990 - 22500 - 6990);
  assert.equal((await cartCoupon(db, '', cart(line('p', 6990, 7), line('q', 4000, 1)))).coupon.discount_cents, 7 * 6990 - 22500 - 18000);

  // % com mínimo de peças, válido na loja toda; o maior desconto vence.
  await saveCoupon(db, form({ type: 'code', code: 'LEVE2', kind: 'percent', amount: '10', min_items: '2', active: '1' }));
  assert.match((await cartCoupon(db, 'LEVE2', cart(line('q', 4000, 1)))).message, /a partir de 2 peças/);
  const typed = await cartCoupon(db, 'LEVE2', cart(line('q', 4000, 2)));
  assert.equal(typed.coupon.discount_cents, 800);
  const kept = await cartCoupon(db, 'LEVE2', cart(line('p', 6990, 3)));
  assert.equal(kept.coupon.label, 'Oversized');
  assert.match(kept.message, /Mantivemos a promoção/);
});

test('frete grátis a partir de um valor: desligado por padrão, olha o total com cupom e respeita o tipo de entrega', async t => {
  const { db, sqlite } = fixture(t);
  assert.deepEqual(await freeShipping(db), { cents: 0, scope: 'all' });
  await assert.rejects(saveFreeShipping(db, form({ enabled: '1', min: '' })), /a partir de qual valor/);
  await saveFreeShipping(db, form({ enabled: '1', min: '299,00', scope: 'national' }));
  assert.deepEqual(await freeShipping(db), { cents: 29900, scope: 'national' });
  const options = [
    { id: 'local-1', kind: 'local', label: 'Entrega local', cents: 800, days: null },
    { id: 'pac', kind: 'national', label: 'PAC', cents: 2500, days: 5 },
    { id: 'retirada', kind: 'pickup', label: 'Retirada', cents: 0, days: null },
  ];
  const free = await freeShipping(db);
  assert.deepEqual(applyFreeShipping(options, free, 29899).map(o => o.cents), [800, 2500, 0]);
  assert.deepEqual(applyFreeShipping(options, free, 29900).map(o => o.cents), [800, 0, 0]);
  assert.deepEqual(applyFreeShipping(options, { ...free, scope: 'all' }, 30000).map(o => o.cents), [0, 0, 0]);

  // No pedido: tabela por estado de R$ 20; com 7 camisetas de R$ 50 (R$ 350) o frete sai grátis,
  // mas um cupom de 50% derruba os produtos para R$ 175 e o frete volta.
  sqlite.exec("UPDATE variants SET stock=10");
  await saveStateTable(db, form({ state: ['RS'], price_RS: '20' }));
  await saveNational(db, form({ mode: 'fixed' }));
  const user = { id: 'b', name: 'Bia', cart: variant + '_7' };
  const quote = async code => (await db.prepare('SELECT options FROM checkout_quotes WHERE id=?').bind(await makeQuote(db, {}, user, 'bb', code)).first()).options;
  assert.equal(JSON.parse(await quote(''))[0].cents, 0);
  await saveCoupon(db, form({ type: 'code', code: 'METADE', kind: 'percent', amount: '50', active: '1' }));
  assert.equal(JSON.parse(await quote('METADE'))[0].cents, 2000);
  await saveFreeShipping(db, form({}));
  assert.equal((await freeShipping(db)).cents, 0);
});

test('preço da variação vale no pedido e a mensalidade aparece sem entrar no total', async t => {
  const { db, sqlite } = fixture(t);
  sqlite.exec(`UPDATE variants SET price_cents=129000, monthly_cents=11900;`);
  await savePickup(db, form({ enabled: '1', address: 'Rua da Loja, 1', hours: '9h às 18h' }));
  const quote = await makeQuote(db, {}, { id: 'b', name: 'Bia', cart: variant + '_1' }, pickupAddress);
  const order = await createOrder(db, { id: 'b', name: 'Bia', cart: variant + '_1' }, quote, 'retirada', null, 'pix');
  const row = sqlite.prepare('SELECT total_cents FROM orders WHERE id=?').get(order.id);
  assert.equal(row.total_cents, 129000);
  const item = sqlite.prepare('SELECT price_cents,monthly_cents FROM order_items WHERE order_id=?').get(order.id);
  assert.deepEqual({ ...item }, { price_cents: 129000, monthly_cents: 11900 });
  const text = cartSummary('Quero:', [{ name: 'Ezer Moda', color: 'Site', size: 'Catálogo', quantity: 1, price_cents: 129000, monthly_cents: 11900 }], 'EZER', 129000, 'https://ezer.test');
  assert.match(text, /\+ R\$\s?119,00\/mês/);
  assert.match(text, /Mensalidade: R\$\s?119,00\/mês \(cobrada à parte\)/);
  assert.match(text, /Total: R\$\s?1\.290,00/);
});
