import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { now } from '../src/modules/customer/credentials.ts';
import { officialStoreUrl } from '../src/config/store.ts';
import storeConfig from '../loja.config.json' with { type: 'json' };
import { quoteShipping, testCarrierQuote } from '../src/modules/checkout/shipping.ts';
import { labelAgencies, shippingLabelAction } from '../src/modules/checkout/shipping-labels.ts';
import { makeQuote, createOrder, getOrder } from '../src/modules/checkout/orders.ts';
import { saveShippingSettings, shippingSettings } from '../src/modules/checkout/shipping-settings.ts';
import { applyPayment, reconcileExpired, verifiedNotification } from '../src/modules/checkout/mercado-pago.ts';

import { infinitePayLink, confirmInfinitePay, expireInfinitePay, verifyCallback } from '../src/modules/checkout/infinitepay.ts';

const variant = '12345678-abcd-abcd-abcd-123456789abc';
const config = {
  SHIPPING_TOKEN: 'simulated',
  SHIPPING_ORIGIN: '90000000',
  SHIPPING_CONTACT: 'shop@example.test',
  SHIPPING_PACKAGE: '{"width":15,"height":3,"length":20,"weight":0.25}',
};
const status = (id, order, state, amount = 79.90) => ({
  id, external_reference: order, status: state, currency_id: 'BRL', transaction_amount: amount,
});

function fixture(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const directory = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(directory).filter(name => name.endsWith('.sql')).sort())
    sqlite.exec(readFileSync(new URL(name, directory), 'utf8'));
  sqlite.exec(`INSERT INTO products(id,name,price_cents,status) VALUES('p','Camiseta',6990,'published');
    INSERT INTO variants(id,product_id,sku,color,size,stock) VALUES('${variant}','p','SKU','Preta','M',1);
    INSERT INTO customers(id,name,email,password_hash,cart) VALUES
      ('a','Ana','a@example.test','x','${variant}_1'),('b','Bia','b@example.test','x','${variant}_1');
    INSERT INTO addresses(id,customer_id,recipient,postal_code,street,number,district,city,state) VALUES
      ('aa','a','Ana','90000001','Rua A','10','Centro','Porto Alegre','RS'),
      ('bb','b','Bia','90000002','Rua B','20','Centro','Porto Alegre','RS');`);
  const db = {
    prepare(sql) {
      const query = sqlite.prepare(sql);
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        first() { return query.get(...values) ?? null; },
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
  const user = id => ({ id, cart: variant + '_1' });
  const shipping = () => Response.json([
    { id: 1, name: 'PAC', price: '10.00', delivery_time: 4, company: { name: 'Correios' } },
  ]);
  return { sqlite, db, user, shipping };
}

test('criação reserva a última unidade, repetições são seguras e aprovação baixa uma vez', async t => {
  const { sqlite, db, user, shipping } = fixture(t);
  t.mock.method(globalThis, 'fetch', async () => shipping());
  const a = await makeQuote(db, config, user('a'), 'aa');
  const b = await makeQuote(db, config, user('b'), 'bb');
  await assert.rejects(makeQuote(db, config, user('b'), 'aa'), /endereço/);
  const [first, second] = await Promise.allSettled([createOrder(db, user('a'), a, '1'), createOrder(db, user('b'), b, '1')]);
  assert.equal(first.value.id, a);
  assert.equal(first.value.token, null);
  assert.match(second.reason.message, /estoque/);
  assert.equal((await createOrder(db, user('a'), a, '1')).id, a);
  // Número curto em sequência; a tentativa recusada e a repetição não gastam número.
  assert.equal((await getOrder(db, 'a', a)).number, '1001');
  assert.equal(sqlite.prepare('SELECT last FROM order_counter').get().last, 1001);
  assert.equal(await getOrder(db, 'b', a), null);
  assert.deepEqual({ ...sqlite.prepare('SELECT stock,reserved FROM variants').get() }, { stock: 1, reserved: 1 });
  assert.equal(sqlite.prepare("SELECT cart FROM customers WHERE id='a'").get().cart, '');
  assert.equal(sqlite.prepare("SELECT cart FROM customers WHERE id='b'").get().cart, variant + '_1');
  assert.throws(() => sqlite.exec(`INSERT INTO stock_movements(request_id,variant_id,delta,reason)
    VALUES('manual','${variant}',-1,'Ajuste')`), /reserved/);
  sqlite.exec("UPDATE orders SET payment_provider='mercado_pago'");
  await applyPayment(db, status(1, a, 'approved'));
  await applyPayment(db, status(1, a, 'approved'));
  await applyPayment(db, status(1, a, 'pending'));
  assert.equal((await getOrder(db, 'a', a)).status, 'paid');
  assert.deepEqual({ ...sqlite.prepare('SELECT stock,reserved FROM variants').get() }, { stock: 0, reserved: 0 });
  assert.equal(sqlite.prepare('SELECT count(*) n FROM stock_movements').get().n, 1);
});

test('expiração libera estoque e aprovação tardia exige revisão', async t => {
  const { sqlite, db, user, shipping } = fixture(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => shipping());
  const id = await makeQuote(db, config, user('a'), 'aa');
  await createOrder(db, user('a'), id, '1');
  sqlite.exec("UPDATE orders SET payment_provider='mercado_pago'");
  sqlite.prepare('UPDATE orders SET expires=?,payment_claim=?').run(now() - 600, now() - 1200);
  fetch.mock.mockImplementation(async () => Response.json({ paging: { total: 1 }, results: [status(2, id, 'pending')] }));
  await reconcileExpired(db, { PAYMENT_TOKEN: 'simulated' });
  assert.equal((await getOrder(db, 'a', id)).status, 'pending');
  fetch.mock.mockImplementation(async () => Response.json({ paging: { total: 1 }, results: [status(2, id, 'cancelled')] }));
  await reconcileExpired(db, { PAYMENT_TOKEN: 'simulated' });
  assert.equal((await getOrder(db, 'a', id)).status, 'cancelled');
  assert.equal(sqlite.prepare('SELECT reserved FROM variants').get().reserved, 0);
  await applyPayment(db, status(3, id, 'approved'));
  assert.equal((await getOrder(db, 'a', id)).needs_review, 1);
  assert.equal(sqlite.prepare('SELECT stock FROM variants').get().stock, 1);
});

test('cotação vencida, editada ou com preço desatualizado não cria pedido', async t => {
  const { sqlite, db, user, shipping } = fixture(t);
  t.mock.method(globalThis, 'fetch', async () => shipping());
  const expired = await makeQuote(db, config, user('a'), 'aa');
  sqlite.prepare('UPDATE checkout_quotes SET expires=0 WHERE id=?').run(expired);
  await assert.rejects(createOrder(db, user('a'), expired, '1'), /cotação venceu/);
  const edited = await makeQuote(db, config, user('a'), 'aa');
  sqlite.exec("UPDATE addresses SET number='99' WHERE id='aa'");
  await assert.rejects(createOrder(db, user('a'), edited, '1'), /endereço.*mudou/);
  const repriced = await makeQuote(db, config, user('a'), 'aa');
  sqlite.exec("UPDATE products SET price_cents=9999 WHERE id='p'");
  await assert.rejects(createOrder(db, user('a'), repriced, '1'), /preço/);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM orders').get().n, 0);
});

test('webhook valida referência assinada e rejeita alterações', async () => {
  const secret = 'test-secret';
  const timestamp = String(now());
  const data = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', data.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = Buffer.from(await crypto.subtle.sign('HMAC', key,
    data.encode('id:123;request-id:test-request;ts:' + timestamp + ';'))).toString('hex');
  const request = id => new Request('https://example.test/api/webhooks/mercado-pago?data.id=' + id, {
    method: 'POST',
    headers: { 'x-signature': 'ts=' + timestamp + ',v1=' + signature, 'x-request-id': 'test-request' },
  });
  assert.equal(await verifiedNotification(request('123'), secret), '123');
  assert.equal(await verifiedNotification(request('456'), secret), null);
});

test('configuração de frete começa preenchida e alterações do painel valem na próxima cotação', async t => {
  const { db, user, shipping } = fixture(t);
  assert.deepEqual(await shippingSettings(db, {}), {
    postal_code: '71720575', weight_grams: 300, length_cm: 10, width_cm: 10, height_cm: 5,
  });
  assert.equal((await shippingSettings(db, config)).weight_grams, 250);
  const form = new FormData();
  for (const [name, value] of Object.entries({
    postal_code: '80000-001', weight_grams: '450', length_cm: '18', width_cm: '13', height_cm: '0',
  })) form.set(name, value);
  await assert.rejects(saveShippingSettings(db, form), /altura/);
  form.set('height_cm', '6.5');
  await saveShippingSettings(db, form);
  const fetch = t.mock.method(globalThis, 'fetch', async () => shipping());
  await makeQuote(db, config, user('a'), 'aa');
  const payload = JSON.parse(fetch.mock.calls[0].arguments[1].body);
  assert.equal(payload.from.postal_code, '80000001');
  assert.deepEqual(payload.products[0], {
    id: variant, width: 13, height: 6.5, length: 18, weight: 0.45, quantity: 1, insurance_value: 69.90,
  });
});

const infinitePay = {
  INFINITEPAY_API_KEY: 'simulated',
  INFINITEPAY_HANDLE: '$minhaloja',
  INFINITEPAY_WEBHOOK_SECRET: 'synthetic-test-secret-for-callback-only',
  STORE_ORIGIN: 'https://example.test',
};

async function infinitePayOrder(t) {
  const { db, sqlite, user, shipping } = fixture(t);
  let payload;
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === 'https://api.checkout.infinitepay.io/links') {
      assert.equal(init.headers['X-Api-Key'], infinitePay.INFINITEPAY_API_KEY);
      payload = JSON.parse(init.body);
      return Response.json({ url: 'https://checkout.infinitepay.com.br/simulated' });
    }
    return shipping();
  });
  const id = await makeQuote(db, config, user('a'), 'aa');
  await createOrder(db, user('a'), id, '1');
  const order = await getOrder(db, 'a', id);
  assert.equal(order.payment_provider, 'infinitepay');
  await infinitePayLink(db, infinitePay, order);
  return { db, sqlite, fetch, id, payload };
}

test('InfinitePay cria link de uso único com vencimento e autentica o callback do pedido', async t => {
  const { db, fetch, id, payload } = await infinitePayOrder(t);
  assert.equal(payload.handle, 'minhaloja');
  assert.equal(payload.order_nsu, id);
  assert.equal(payload.items[0].price, 7990);
  assert.deepEqual(payload.options.payment_methods_enabled, ['credit_card', 'pix']);
  assert.equal(payload.options.single_payment, true);
  const order = await getOrder(db, 'a', id);
  assert.equal(Date.parse(payload.options.valid_until), order.expires * 1000);
  const callback = new URL(payload.webhook_url);
  assert.equal(verifyCallback(callback, infinitePay), id);
  callback.searchParams.set('pedido', crypto.randomUUID());
  assert.equal(verifyCallback(callback, infinitePay), null);
  assert.equal(await infinitePayLink(db, infinitePay, order), order.payment_url);
  assert.equal(fetch.mock.calls.filter(call => call.arguments[0].endsWith('/links')).length, 1);
});

test('InfinitePay consulta a transação, recusa pagamento falso e aceita taxas sem baixar duas vezes', async t => {
  const { db, sqlite, id, fetch } = await infinitePayOrder(t);
  fetch.mock.mockImplementation(async (url, init) => {
    assert.equal(url, 'https://api.checkout.infinitepay.io/payment_check');
    assert.deepEqual(JSON.parse(init.body), { handle: 'minhaloja', order_nsu: id, transaction_nsu: 'txn-1', slug: 'abc' });
    return Response.json({ success: true, paid: false });
  });
  assert.equal(await confirmInfinitePay(db, infinitePay, id, 'txn-1', 'abc'), false);
  assert.equal((await getOrder(db, 'a', id)).status, 'pending');
  fetch.mock.mockImplementation(async () => Response.json({ success:true, paid:true, amount:7990, paid_amount:8100 }));
  await confirmInfinitePay(db, infinitePay, id, 'txn-1', 'abc');
  await confirmInfinitePay(db, infinitePay, id, 'txn-1', 'abc');
  assert.equal((await getOrder(db, 'a', id)).status, 'paid');
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM stock_movements').get().n, 1);
});

test('InfinitePay sinaliza valor divergente e aprovação tardia sem baixar estoque', async t => {
  const { db, sqlite, id, fetch } = await infinitePayOrder(t);
  fetch.mock.mockImplementation(async () => Response.json({ success:true, paid:true, amount:7890, paid_amount:7990 }));
  await confirmInfinitePay(db, infinitePay, id, 'txn-1', 'abc');
  assert.equal((await getOrder(db, 'a', id)).needs_review, 1);
  assert.equal((await getOrder(db, 'a', id)).status, 'pending');
  // Simulate an operator handling the divergence before expiration.
  sqlite.prepare('UPDATE orders SET needs_review=0,expires=?').run(now() - 301);
  await expireInfinitePay(db);
  assert.equal((await getOrder(db, 'a', id)).status, 'cancelled');
  fetch.mock.mockImplementation(async () => Response.json({ success:true, paid:true, amount:7990, paid_amount:7990 }));
  await confirmInfinitePay(db, infinitePay, id, 'txn-2', 'abc');
  assert.equal((await getOrder(db, 'a', id)).needs_review, 1);
  assert.equal(sqlite.prepare('SELECT stock FROM variants').get().stock, 1);
});


test('frete fixo usa a UF, aceita frete grátis e dispensa credenciais externas', async t => {
  const { db } = fixture(t);
  await db.prepare("INSERT INTO integration_settings VALUES('shipping_mode','fixed')").run();
  await db.prepare("INSERT INTO state_freight VALUES('DF',0,3),('SP',1590,7)").run();
  assert.deepEqual(await quoteShipping(db, {}, '71720575', [], 'DF'), [
    { id:'fixo-DF', label:'Frete fixo · DF', cents:0, days:3, kind:'national' },
  ]);
  assert.equal((await quoteShipping(db, {}, '01001000', [], 'SP'))[0].cents, 1590);
  assert.deepEqual(await quoteShipping(db, {}, '70000001', [], 'GO'), []);
});

test('teste de frete orienta o lojista quando a API recusa a cotação', async t => {
  const { db } = fixture(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('detalhe privado', { status: 401 }));
  assert.match(await testCarrierQuote(db, config, '01311-200'), /HTTP 401.*permissão de cotação/);
  const payload = JSON.parse(fetch.mock.calls[0].arguments[1].body);
  assert.equal(payload.to.postal_code, '01311200');
  fetch.mock.mockImplementation(async () => new Response('detalhe privado', { status: 422 }));
  assert.match(await testCarrierQuote(db, config, '01311200'), /HTTP 422.*peso e as dimensões/);
  await assert.rejects(quoteShipping(db, config, '01311200', []), { message: 'Não foi possível calcular o frete. Tente novamente.' });
});

test('endereços alternativos da loja preservam a rota e os parâmetros no domínio oficial', () => {
  const official = new URL(storeConfig.url);
  for (const hostname of ['www.' + official.hostname, ...storeConfig.aliases]) {
    const destination = officialStoreUrl(new URL('https://' + hostname + '/checkout/?origem=sacola'));
    assert.equal(destination.href, official.origin + '/checkout/?origem=sacola');
  }
  assert.equal(officialStoreUrl(new URL('http://localhost:4321/checkout/')), null);
});

test('etiqueta exige pagamento e confirmação do preço, compra uma vez e salva o rastreio', async t => {
  const { db, sqlite, user, shipping } = fixture(t);
  const providerId = '01234567-abcd-1234-abcd-0123456789ab';
  let purchases = 0;
  let print = false;
  const fetch = t.mock.method(globalThis, 'fetch', async () => shipping());
  const quote = await makeQuote(db, config, user('a'), 'aa');
  const { id: order } = await createOrder(db, user('a'), quote, '1');
  sqlite.prepare("UPDATE orders SET shipping_label='Correios · PAC' WHERE id=?").run(order);
  const form = new FormData();
  for (const [key, value] of Object.entries({
    order, action: 'label_stage', sender_name: 'Loja', sender_document: '12345678901',
    sender_phone: '51999999999', sender_state_register: '1234567', sender_street: 'Rua A',
    sender_number: '10', sender_district: 'Centro', sender_city: 'Porto Alegre', sender_state: 'RS',
    recipient_phone: '51999999998', recipient_cpf: '10987654321', invoice_key: '1'.repeat(44),
    width: '13', height: '6', length: '18', weight: '0.3',
  })) form.set(key, value);
  await assert.rejects(shippingLabelAction(db, config, form), /pedidos pagos/);
  sqlite.prepare("UPDATE orders SET status='paid' WHERE id=?").run(order);
  fetch.mock.mockImplementation(async (url, init) => {
    const path = new URL(url).pathname;
    const payload = init.body ? JSON.parse(init.body) : undefined;
    if (path.endsWith('/shipment/calculate')) {
      assert.equal(payload.volumes[0].weight, 0.3);
      assert.equal(payload.services, '1');
      return Response.json([{ id: 1 }]);
    }
    if (path.endsWith('/cart')) {
      assert.equal(payload.options.invoice.key.length, 44);
      assert.equal(payload.products[0].unitary_value, 69.9);
      return Response.json({ id: providerId, price: 12.5 });
    }
    if (path.endsWith('/cart/' + providerId)) return Response.json({ price: 12.5 });
    if (path.endsWith('/shipment/checkout')) {
      assert.deepEqual(payload.orders, [providerId]);
      purchases++;
      return Response.json({ purchase: { status: 'paid', orders: [{ id: providerId }] } });
    }
    if (path.endsWith('/orders/' + providerId)) return Response.json(print
      ? { status: 'generated', tracking: 'AA123456789BR' } : { status: 'released' });
    if (path.endsWith('/shipment/generate')) {
      print = true;
      return Response.json({ [providerId]: { status: true } });
    }
    assert.equal(path, '/api/v2/me/shipment/print');
    assert.equal(payload.mode, 'private');
    return Response.json({ url: 'https://melhorenvio.com.br/imprimir/teste' });
  });
  await shippingLabelAction(db, config, form);
  form.set('action', 'label_buy');
  form.set('price_cents', '1000');
  await assert.rejects(shippingLabelAction(db, config, form), /valor atualizado/);
  form.set('price_cents', '1250');
  await shippingLabelAction(db, config, form);
  await assert.rejects(shippingLabelAction(db, config, form), /valor atualizado/);
  assert.equal(purchases, 1);
  form.set('action', 'label_print');
  assert.equal(await shippingLabelAction(db, config, form), 'https://melhorenvio.com.br/imprimir/teste');
  assert.equal((await getOrder(db, 'a', order)).tracking, 'AA123456789BR');
  assert.equal((await getOrder(db, 'a', order)).status, 'paid');
});

test('a observação segue da sacola ao pedido e a reserva soma linhas da mesma variação', async t => {
  const { sqlite, db, shipping } = fixture(t);
  t.mock.method(globalThis, 'fetch', async () => shipping());
  const { encodeBag, lineKey } = await import('../src/modules/shop/cart.ts');
  sqlite.exec('UPDATE variants SET stock=3');
  const cart = encodeBag(new Map([[lineKey(variant, 'Para presente'), 1], [variant, 2]]));
  sqlite.prepare("UPDATE customers SET cart=? WHERE id='a'").run(cart);
  const user = { id: 'a', cart };
  const quote = await makeQuote(db, config, user, 'aa');
  await createOrder(db, user, quote, '1');
  const items = sqlite.prepare('SELECT quantity,note FROM order_items ORDER BY id').all().map(row => ({ ...row }));
  assert.deepEqual(items, [{ quantity: 1, note: 'Para presente' }, { quantity: 2, note: '' }]);
  assert.deepEqual({ ...sqlite.prepare('SELECT stock,reserved FROM variants').get() }, { stock: 3, reserved: 3 });
  sqlite.exec("UPDATE orders SET payment_provider='mercado_pago'");
  await applyPayment(db, status(9, quote, 'approved', 219.70));
  assert.deepEqual({ ...sqlite.prepare('SELECT stock,reserved FROM variants').get() }, { stock: 0, reserved: 0 });
});

test('Melhor Envio: Correios só nos serviços marcados; transportadoras só com a opção ligada', async t => {
  const { db, sqlite } = fixture(t);
  t.mock.method(globalThis, 'fetch', async () => Response.json([
    { id: 1, name: 'PAC', price: '20.00', delivery_time: 6, company: { name: 'Correios' } },
    { id: 2, name: 'SEDEX', price: '35.00', delivery_time: 2, company: { name: 'Correios' } },
    { id: 17, name: 'Mini Envios', price: '12.00', delivery_time: 9, company: { name: 'Correios' } },
    { id: 3, name: '.Package', price: '18.50', delivery_time: 5, company: { name: 'Jadlog' } },
    { id: 31, name: 'Express', price: '22.00', delivery_time: 3, company: { name: 'Loggi' } },
    { id: 4, name: 'Erro', price: '1.00', delivery_time: 1, company: { name: 'Azul Cargo' }, error: 'Indisponível' },
  ]));
  const labels = async () => (await quoteShipping(db, config, '01311200', [])).map(option => option.label);
  const set = services => sqlite.prepare(`INSERT INTO integration_settings(name,value) VALUES('shipping_services',?)
    ON CONFLICT(name) DO UPDATE SET value=excluded.value`).run(services);
  // Nada salvo: igual ao painel, só PAC e SEDEX.
  assert.deepEqual(await labels(), ['Correios · PAC', 'Correios · SEDEX']);
  set('PAC,SEDEX');
  assert.deepEqual(await labels(), ['Correios · PAC', 'Correios · SEDEX']);
  set('PAC,SEDEX,TRANSPORTADORAS');
  assert.deepEqual(await labels(), ['Jadlog · .Package', 'Correios · PAC', 'Loggi · Express', 'Correios · SEDEX']);
  set('TRANSPORTADORAS');
  assert.deepEqual(await labels(), ['Jadlog · .Package', 'Loggi · Express']);
});

test('etiqueta de transportadora: guarda o serviço, exige agência quando há e envia a escolhida', async t => {
  const { db, sqlite, user } = fixture(t);
  const providerId = '11234567-abcd-1234-abcd-0123456789ab';
  let cart;
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json([
    { id: 1, name: 'PAC', price: '20.00', delivery_time: 6, company: { name: 'Correios' } },
    { id: 3, name: '.Package', price: '18.50', delivery_time: 5, company: { name: 'Jadlog' } },
  ]));
  sqlite.prepare(`INSERT INTO integration_settings(name,value) VALUES('shipping_services','PAC,TRANSPORTADORAS')`).run();
  const quote = await makeQuote(db, config, user('a'), 'aa');
  const { id: order } = await createOrder(db, user('a'), quote, '3');
  assert.deepEqual({ ...sqlite.prepare('SELECT shipping_label,shipping_service FROM orders WHERE id=?').get(order) },
    { shipping_label: 'Jadlog · .Package', shipping_service: 3 });
  sqlite.prepare("UPDATE orders SET status='paid' WHERE id=?").run(order);
  fetch.mock.mockImplementation(async (url, init) => {
    const { pathname, searchParams } = new URL(url);
    const payload = init.body ? JSON.parse(init.body) : undefined;
    if (pathname.endsWith('/shipment/services/3')) return Response.json({ id: 3, company: { id: 2, name: 'Jadlog' } });
    if (pathname.endsWith('/shipment/agencies')) {
      assert.deepEqual([searchParams.get('company'), searchParams.get('state'), searchParams.get('city')], ['2', 'RS', 'Porto Alegre']);
      return Response.json([{ id: 55, name: 'Jadlog Centro', address: { address: 'Rua B', number: '20', district: 'Centro' } }]);
    }
    if (pathname.endsWith('/shipment/calculate')) {
      assert.equal(payload.services, '3');
      return Response.json([{ id: 3 }]);
    }
    if (pathname.endsWith('/cart')) { cart = payload; return Response.json({ id: providerId, price: 15 }); }
    throw new Error('rota inesperada ' + pathname);
  });
  assert.deepEqual(await labelAgencies(db, config, order, 'RS', 'Porto Alegre'), [{ id: 55, name: 'Jadlog Centro', address: 'Rua B, 20, Centro' }]);
  const form = new FormData();
  for (const [key, value] of Object.entries({
    order, action: 'label_stage', sender_name: 'Loja', sender_document: '12345678000195',
    sender_phone: '51999999999', sender_state_register: '1234567', sender_street: 'Rua A',
    sender_number: '10', sender_district: 'Centro', sender_city: 'Porto Alegre', sender_state: 'RS',
    recipient_phone: '51999999998', recipient_cpf: '10987654321', invoice_key: '1'.repeat(44),
    width: '13', height: '6', length: '18', weight: '0.3',
  })) form.set(key, value);
  await assert.rejects(shippingLabelAction(db, config, form), /agência de postagem/);
  form.set('agency', '999');
  await assert.rejects(shippingLabelAction(db, config, form), /agência de postagem/);
  form.set('agency', '55');
  await shippingLabelAction(db, config, form);
  assert.deepEqual([cart.service, cart.agency], [3, 55]);
  assert.equal(sqlite.prepare('SELECT state FROM shipping_labels WHERE order_id=?').get(order).state, 'staged');
});
