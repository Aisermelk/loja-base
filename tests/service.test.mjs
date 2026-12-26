import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixtures/db.mjs';
import { makeQuote, createOrder, getOrder, noDeliveryAddress } from '../src/modules/checkout/orders.ts';
import { asaasLink, syncAsaas } from '../src/modules/checkout/asaas.ts';
import { updateOrder } from '../src/modules/checkout/admin.ts';
import { nextSteps, statusLabel } from '../src/modules/checkout/status.ts';
import { dueDate, saveSubscriptionSettings, startSubscription, subscriptionSettings } from '../src/modules/checkout/asaas-subscription.ts';

const variant = '12345678-abcd-abcd-abcd-123456789abc';
const other = '12345678-abcd-abcd-abcd-123456789abd';
const origin = 'https://example.test';
const asaas = { ASAAS_API_KEY: '$aact_simulated_key_123456', ASAAS_CALLBACK: 'c'.repeat(64), STORE_ORIGIN: origin };
const user = { id: 'a', name: 'Ana', cart: variant + '_1' };

function store(t, { noDelivery = 1 } = {}) {
  const { sqlite, db } = fixture(t);
  sqlite.exec(`INSERT INTO products(id,name,price_cents,status,no_delivery,monthly_cents) VALUES('p','Loja virtual',150000,'published',${noDelivery},11900);
    INSERT INTO products(id,name,price_cents,status) VALUES('q','Caneca',5000,'published');
    INSERT INTO variants(id,product_id,sku,color,size,stock) VALUES('${variant}','p','LOJA','Padrão','Loja',5),('${other}','q','CAN','Branca','U',5);
    INSERT INTO customers(id,name,email,password_hash,cart) VALUES('a','Ana','a@example.test','x','${variant}_1');`);
  return { sqlite, db };
}

const form = values => { const f = new FormData(); for (const [k, v] of Object.entries(values)) f.set(k, v); return f; };

test('sacola só com produto sem entrega cria o pedido sem endereço e sem frete', async t => {
  const { db, sqlite } = store(t);
  const quote = await makeQuote(db, {}, user, noDeliveryAddress);
  await createOrder(db, user, quote, noDeliveryAddress, null, 'checkout', 'asaas');
  const order = await getOrder(db, 'a', quote);
  assert.equal(order.no_delivery, 1);
  assert.equal(order.shipping_cents, 0);
  assert.equal(order.total_cents, 150000);
  assert.equal(order.delivery_kind, null);
  assert.equal(order.shipping_label, 'Sem entrega');
  assert.equal(sqlite.prepare('SELECT monthly_cents FROM order_items').get().monthly_cents, 11900);
});

test('com um produto que tem entrega, o pedido sem entrega é recusado', async t => {
  const { db } = store(t);
  const mixed = { ...user, cart: variant + '_1~' + other + '_1' };
  db.prepare('UPDATE customers SET cart=? WHERE id=?').bind(mixed.cart, 'a').run();
  await assert.rejects(makeQuote(db, {}, mixed, noDeliveryAddress), /endereço/);
  const { db: db2 } = store(t, { noDelivery: 0 });
  await assert.rejects(makeQuote(db2, {}, user, noDeliveryAddress), /endereço/);
});

test('pedido sem entrega segue Em andamento › Entregue, sem rastreio', () => {
  assert.deepEqual(nextSteps('paid', 'service').map(([s]) => s), ['preparing']);
  assert.deepEqual(nextSteps('preparing', 'service').map(([s]) => s), ['delivered']);
  assert.equal(statusLabel('preparing', 'service'), 'Em andamento');
});

async function paidOrder(t, { installments } = {}) {
  const { db, sqlite } = store(t);
  if (installments) sqlite.prepare("INSERT INTO integration_settings(name,value) VALUES('storefront_display',?)")
    .run(JSON.stringify({ installments }));
  let checkout;
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    checkout = JSON.parse(init.body);
    return Response.json({ id: 'chk-1', link: 'https://asaas.com/checkoutSession/show?id=chk-1' });
  });
  const quote = await makeQuote(db, {}, user, noDeliveryAddress);
  await createOrder(db, user, quote, noDeliveryAddress, null, 'checkout', 'asaas');
  await asaasLink(db, asaas, await getOrder(db, 'a', quote));
  return { db, sqlite, fetch, quote, checkout };
}

test('checkout do Asaas oferece parcelas até 12x e confirma o parcelado pela soma das parcelas', async t => {
  const { db, fetch, quote, checkout } = await paidOrder(t, { installments: 18 });
  assert.deepEqual(checkout.chargeTypes, ['DETACHED', 'INSTALLMENT']);
  assert.deepEqual(checkout.installment, { maxInstallmentCount: 12 });
  fetch.mock.mockImplementation(async url => url.endsWith('/payments/pay_1')
    ? Response.json({ id: 'pay_1', status: 'CONFIRMED', value: 125, checkoutSession: 'chk-1', installment: 'ins_1', customer: 'cus_1' })
    : Response.json({ data: Array.from({ length: 12 }, (_, i) => ({ id: 'pay_' + (i + 1), value: 125, customer: 'cus_1' })) }));
  await syncAsaas(db, asaas, { event: 'PAYMENT_CONFIRMED', payment: { id: 'pay_1' } });
  const order = await getOrder(db, 'a', quote);
  assert.equal(order.status, 'paid');
  assert.equal(order.payment_id, 'asaas:parcelado:ins_1');
  assert.equal(order.needs_review, 0);
});

test('sem parcelas na vitrine, o checkout do Asaas fica à vista', async t => {
  const { checkout } = await paidOrder(t);
  assert.deepEqual(checkout.chargeTypes, ['DETACHED']);
  assert.equal(checkout.installment, undefined);
});

test('cobrança de mensalidade não mexe em pedido', async t => {
  const { db, fetch, quote } = await paidOrder(t);
  fetch.mock.mockImplementation(async () => Response.json({ id: 'pay_9', status: 'RECEIVED', value: 1500, checkoutSession: 'chk-1', subscription: 'sub_1' }));
  assert.equal(await syncAsaas(db, asaas, { event: 'PAYMENT_RECEIVED', payment: { id: 'pay_9' } }), false);
  assert.equal((await getOrder(db, 'a', quote)).status, 'pending');
});

test('mensalidade começa desligada e é criada no Asaas uma vez, ao entregar', async t => {
  const { db, sqlite, fetch, quote } = await paidOrder(t);
  assert.deepEqual(await subscriptionSettings(db), { enabled: false, days: 30 });
  await saveSubscriptionSettings(db, form({ enabled: '1', days: '30' }));
  assert.deepEqual(await subscriptionSettings(db), { enabled: true, days: 30 });
  await assert.rejects(saveSubscriptionSettings(db, form({ enabled: '1', days: '90' })), /60/);
  sqlite.prepare("UPDATE orders SET status='paid',payment_id='asaas:pay_1'").run();
  // Antes de entregar, não cria.
  assert.equal(await startSubscription(db, asaas, quote), null);
  await updateOrder(db, form({ order: quote, status: 'preparing' }));
  await updateOrder(db, form({ order: quote, status: 'delivered' }));
  const calls = [];
  fetch.mock.mockImplementation(async (url, init) => {
    calls.push([init.method, url, init.body && JSON.parse(init.body)]);
    if (url.endsWith('/payments/pay_1')) return Response.json({ id: 'pay_1', customer: 'cus_abc' });
    return Response.json({ id: 'sub_123' });
  });
  assert.equal(await startSubscription(db, asaas, quote, 30), 'sub_123');
  const [, , body] = calls.find(([method]) => method === 'POST');
  assert.equal(body.customer, 'cus_abc');
  assert.equal(body.value, 119);
  assert.equal(body.cycle, 'MONTHLY');
  assert.equal(body.billingType, 'UNDEFINED');
  assert.equal(body.nextDueDate, dueDate(30));
  assert.match(body.externalReference, /^mensalidade:/);
  assert.equal((await getOrder(db, 'a', quote)).subscription_id, 'sub_123');
  // Repetir não cria outra assinatura.
  assert.equal(await startSubscription(db, asaas, quote, 30), null);
  assert.equal(calls.filter(([method]) => method === 'POST').length, 1);
});

test('se o Asaas recusa a assinatura, o pedido fica sem código e dá para tentar de novo', async t => {
  const { db, sqlite, fetch, quote } = await paidOrder(t);
  for (const status of ['paid', 'preparing', 'delivered'])
    sqlite.prepare("UPDATE orders SET status=?,payment_id='asaas:pay_1'").run(status);
  fetch.mock.mockImplementation(async url => url.endsWith('/payments/pay_1')
    ? Response.json({ id: 'pay_1', customer: 'cus_abc' })
    : new Response('{"errors":[{"description":"recusado"}]}', { status: 400 }));
  await assert.rejects(startSubscription(db, asaas, quote), /não criou a mensalidade \(400\)/);
  assert.equal((await getOrder(db, 'a', quote)).subscription_id, null);
});

test('dueDate usa o horário de Brasília', () => {
  assert.equal(dueDate(0, Date.parse('2027-01-01T02:00:00Z')), '2026-12-31');
  assert.equal(dueDate(30, Date.parse('2027-01-01T12:00:00Z')), '2027-01-31');
});

test('criação interrompida libera nova tentativa depois de 10 minutos', async t => {
  const { db, sqlite, fetch, quote } = await paidOrder(t);
  for (const status of ['paid', 'preparing', 'delivered'])
    sqlite.prepare("UPDATE orders SET status=?,payment_id='asaas:pay_1'").run(status);
  sqlite.prepare('UPDATE orders SET subscription_id=?').run('criando:' + Date.now());
  assert.equal(await startSubscription(db, asaas, quote), null);
  sqlite.prepare('UPDATE orders SET subscription_id=?').run('criando:' + (Date.now() - 11 * 60_000));
  fetch.mock.mockImplementation(async url => url.endsWith('/payments/pay_1')
    ? Response.json({ id: 'pay_1', customer: 'cus_abc' }) : Response.json({ id: 'sub_9' }));
  assert.equal(await startSubscription(db, asaas, quote), 'sub_9');
});

test('texto da mensalidade muda com a cobrança automática', async () => {
  const { monthlyNote } = await import('../src/modules/checkout/asaas-subscription.ts');
  assert.equal(monthlyNote(false), 'cobrada à parte');
  assert.match(monthlyNote(true), /Asaas, a partir da entrega/);
});
