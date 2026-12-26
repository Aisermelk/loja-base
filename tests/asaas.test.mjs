import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, form } from './fixtures/db.mjs';
import { makeQuote, createOrder, getOrder } from '../src/modules/checkout/orders.ts';
import { asaasLink, syncAsaas, verifyAsaasToken } from '../src/modules/checkout/asaas.ts';
import { expireInfinitePay } from '../src/modules/checkout/infinitepay.ts';
import { activeProvider } from '../src/modules/checkout/providers.ts';
import { checkoutConfiguration, saveAsaas, saveMercadoPago, saveProvider, removeIntegrationKey } from '../src/modules/admin/integrations.ts';
import { now } from '../src/modules/customer/credentials.ts';

const variant = '12345678-abcd-abcd-abcd-123456789abc';
const origin = 'https://example.test';
const asaas = { ASAAS_API_KEY: '$aact_simulated_key_123456', ASAAS_CALLBACK: 'c'.repeat(64), STORE_ORIGIN: origin };
const shippingConfig = { SHIPPING_TOKEN: 'simulated', SHIPPING_ORIGIN: '90000000', SHIPPING_CONTACT: 'shop@example.test',
  SHIPPING_PACKAGE: '{"width":15,"height":3,"length":20,"weight":0.25}' };
const key = 'ab'.repeat(32);

function store(t) {
  const { sqlite, db } = fixture(t);
  sqlite.exec(`INSERT INTO products(id,name,price_cents,status) VALUES('p','Anel',6990,'published');
    INSERT INTO variants(id,product_id,sku,color,size,stock) VALUES('${variant}','p','SKU','Ouro','U',1);
    INSERT INTO customers(id,name,email,password_hash,cart) VALUES('a','Ana','a@example.test','x','${variant}_1');
    INSERT INTO addresses(id,customer_id,recipient,postal_code,street,number,district,city,state) VALUES
      ('aa','a','Ana','90000001','Rua A','10','Centro','Porto Alegre','RS');`);
  return { sqlite, db, env: { DB: db, INTEGRATION_ENCRYPTION_KEY: key } };
}

async function asaasOrder(t) {
  const { sqlite, db, env } = store(t);
  let payload;
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === 'https://api.asaas.com/v3/checkouts') {
      assert.equal(init.headers.access_token, asaas.ASAAS_API_KEY);
      payload = JSON.parse(init.body);
      return Response.json({ id: 'chk-1', link: 'https://asaas.com/checkoutSession/show?id=chk-1' });
    }
    return Response.json([{ id: 1, name: 'PAC', price: '10.00', delivery_time: 4, company: { name: 'Correios' } }]);
  });
  const id = await makeQuote(db, shippingConfig, { id: 'a', cart: variant + '_1' }, 'aa');
  await createOrder(db, { id: 'a', cart: variant + '_1' }, id, '1', null, 'checkout', 'asaas');
  const order = await getOrder(db, 'a', id);
  assert.equal(order.payment_provider, 'asaas');
  const link = await asaasLink(db, asaas, order);
  return { sqlite, db, env, fetch, id, payload, link };
}
const paymentReply = (fields) => async url => {
  assert.equal(url, 'https://api.asaas.com/v3/payments/pay_1');
  return Response.json({ id: 'pay_1', status: 'RECEIVED', value: 79.9, checkoutSession: 'chk-1', ...fields });
};

test('Asaas cria o checkout do pedido com Pix e cartão, vencimento e retorno para a loja', async t => {
  const { db, sqlite, fetch, id, payload, link } = await asaasOrder(t);
  assert.deepEqual(payload.billingTypes, ['PIX', 'CREDIT_CARD']);
  assert.deepEqual(payload.chargeTypes, ['DETACHED']);
  assert.equal(payload.externalReference, id);
  assert.equal(payload.items[0].value, 79.9);
  assert.equal(payload.callback.successUrl, origin + '/checkout/?pedido=' + id);
  assert.ok(payload.minutesToExpire >= 10 && payload.minutesToExpire <= 1440);
  assert.equal(link, 'https://asaas.com/checkoutSession/show?id=chk-1');
  assert.equal(sqlite.prepare('SELECT payment_ref FROM orders').get().payment_ref, 'chk-1');
  // Repetir reaproveita o mesmo link, sem criar outro checkout.
  assert.equal(await asaasLink(db, asaas, await getOrder(db, 'a', id)), link);
  assert.equal(fetch.mock.calls.filter(call => call.arguments[0].endsWith('/checkouts')).length, 1);
});

test('Asaas recusa link fora do domínio do Asaas', async t => {
  const { db } = store(t);
  t.mock.method(globalThis, 'fetch', async url => String(url).endsWith('/checkouts')
    ? Response.json({ id: 'chk-2', link: 'https://golpe.example/pagar' })
    : Response.json([{ id: 1, name: 'PAC', price: '10.00', delivery_time: 4, company: { name: 'Correios' } }]));
  const id = await makeQuote(db, shippingConfig, { id: 'a', cart: variant + '_1' }, 'aa');
  await createOrder(db, { id: 'a', cart: variant + '_1' }, id, '1', null, 'checkout', 'asaas');
  await assert.rejects(asaasLink(db, asaas, await getOrder(db, 'a', id)), /redirect/);
});

test('aviso do Asaas exige o token e confirma consultando a cobrança, baixando o estoque uma vez', async t => {
  const { db, sqlite, fetch, id } = await asaasOrder(t);
  const request = token => new Request(origin + '/api/webhooks/asaas', { method: 'POST', headers: token ? { 'asaas-access-token': token } : {} });
  assert.equal(verifyAsaasToken(request(asaas.ASAAS_CALLBACK), asaas), true);
  assert.equal(verifyAsaasToken(request('x'.repeat(64)), asaas), false);
  assert.equal(verifyAsaasToken(request(), asaas), false);
  // O corpo do aviso pode dizer qualquer coisa: o status e o valor vêm da consulta.
  fetch.mock.mockImplementation(paymentReply({ status: 'PENDING' }));
  await syncAsaas(db, asaas, { event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1', status: 'RECEIVED' } });
  assert.equal((await getOrder(db, 'a', id)).status, 'pending');
  fetch.mock.mockImplementation(paymentReply({}));
  await syncAsaas(db, asaas, { event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1' } });
  await syncAsaas(db, asaas, { event: 'PAYMENT_CONFIRMED', payment: { id: 'pay_1' } });
  assert.equal((await getOrder(db, 'a', id)).status, 'paid');
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM stock_movements').get().n, 1);
  assert.equal(await syncAsaas(db, asaas, { event: 'CHECKOUT_CREATED', payment: { id: 'pay_1' } }), false);
  fetch.mock.mockImplementation(paymentReply({ status: 'REFUNDED' }));
  await syncAsaas(db, asaas, { event: 'PAYMENT_REFUNDED', payment: { id: 'pay_1' } });
  const order = await getOrder(db, 'a', id);
  assert.equal(order.status, 'refunded');
  assert.equal(order.needs_review, 1);
});

test('Asaas com valor diferente ou pago depois do vencimento fica em revisão', async t => {
  const { db, sqlite, fetch, id } = await asaasOrder(t);
  fetch.mock.mockImplementation(paymentReply({ value: 1 }));
  await syncAsaas(db, asaas, { event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1' } });
  assert.equal((await getOrder(db, 'a', id)).status, 'pending');
  assert.equal((await getOrder(db, 'a', id)).needs_review, 1);
  sqlite.prepare('UPDATE orders SET needs_review=0,expires=?').run(now() - 301);
  await expireInfinitePay(db);
  assert.equal((await getOrder(db, 'a', id)).status, 'cancelled');
  fetch.mock.mockImplementation(paymentReply({}));
  await syncAsaas(db, asaas, { event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1' } });
  assert.equal((await getOrder(db, 'a', id)).needs_review, 1);
  assert.equal(sqlite.prepare('SELECT stock FROM variants').get().stock, 1);
});

test('conectar o Asaas cadastra o aviso com token novo, troca o antigo e guarda a chave criptografada', async t => {
  const { sqlite, db, env } = store(t);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([init.method, url, init.body && JSON.parse(init.body)]);
    if (init.method === 'GET') return Response.json({ data: [{ id: 'wh-old', url: origin + '/api/webhooks/asaas' }, { id: 'wh-other', url: 'https://outra.test/x' }] });
    return Response.json({ id: 'wh-new' });
  });
  await assert.rejects(saveAsaas(env, form({ api_key: '$aact_simulated_key_123456' }), 'http://localhost', 'a@b.co'), /HTTPS/);
  await assert.rejects(saveAsaas(env, form({ api_key: '$aact_simulated_key_123456' }), origin, ''), /e-mail/);
  await saveAsaas(env, form({ api_key: '$aact_simulated_key_123456', sandbox: '1' }), origin, 'loja@example.test');
  assert.equal(calls[0][1], 'https://api-sandbox.asaas.com/v3/webhooks?limit=100');
  assert.deepEqual(calls[1].slice(0, 2), ['DELETE', 'https://api-sandbox.asaas.com/v3/webhooks/wh-old']);
  const hook = calls[2][2];
  assert.equal(hook.url, origin + '/api/webhooks/asaas');
  assert.equal(hook.authToken.length, 64);
  assert.ok(hook.events.includes('PAYMENT_RECEIVED'));
  assert.equal(calls.length, 3);
  assert.doesNotMatch(sqlite.prepare("SELECT value FROM integration_settings WHERE name='asaas_key'").get().value, /aact/);
  const config = await checkoutConfiguration(db, env, origin);
  assert.equal(config.ASAAS_API_KEY, '$aact_simulated_key_123456');
  assert.equal(config.ASAAS_CALLBACK, hook.authToken);
  assert.equal(config.ASAAS_SANDBOX, '1');
  // Trocar o ambiente exige a chave do outro ambiente.
  await assert.rejects(saveAsaas(env, form({ api_key: '' }), origin, 'loja@example.test'), /ambiente/);
});

test('Asaas: e-mail dos avisos no próprio pop-up; em branco vale o e-mail de atendimento', async t => {
  const { sqlite, env } = store(t);
  const hooks = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (init.method === 'POST') hooks.push(JSON.parse(init.body).email);
    return Response.json(init.method === 'GET' ? { data: [] } : { id: 'wh' });
  });
  const stored = () => sqlite.prepare("SELECT value FROM integration_settings WHERE name='asaas_email'").get()?.value;
  await assert.rejects(saveAsaas(env, form({ api_key: '$aact_simulated_key_123456', notify_email: 'sem-arroba' }), origin, ''), /avisos do Asaas/);
  await saveAsaas(env, form({ api_key: '$aact_simulated_key_123456', notify_email: 'Avisos@Ezer.test' }), origin, '');
  assert.equal(hooks.at(-1), 'avisos@ezer.test');
  assert.equal(stored(), 'avisos@ezer.test');
  // Nova chave sem e-mail: mantém o salvo, não troca pelo de atendimento.
  await saveAsaas(env, form({ api_key: '$aact_simulated_key_654321' }), origin, 'loja@example.test');
  assert.equal(hooks.at(-1), 'avisos@ezer.test');
  // Trocar o e-mail sem a chave pede a chave (o aviso precisa ser cadastrado de novo).
  await assert.rejects(saveAsaas(env, form({ notify_email: 'outro@ezer.test' }), origin, ''), /cole a chave/);
});

test('Asaas que recusa a chave não salva nada', async t => {
  const { sqlite, env } = store(t);
  t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 401 }));
  await assert.rejects(saveAsaas(env, form({ api_key: '$aact_invalid_key_1234567' }), origin, 'loja@example.test'), /recusou/);
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM integration_settings WHERE name LIKE 'asaas%'").get().n, 0);
});

test('Mercado Pago pelo painel, um banco por vez e desconectar', async t => {
  const { db, env } = store(t);
  await assert.rejects(saveMercadoPago(env, form({ token: 'APP_USR-1234567890123456' }), origin), /assinatura/);
  await saveMercadoPago(env, form({ token: 'APP_USR-1234567890123456', secret: 'segredo-assinatura-123' }), origin);
  let config = await checkoutConfiguration(db, env, origin);
  assert.equal(config.PAYMENT_TOKEN, 'APP_USR-1234567890123456');
  assert.equal(config.PAYMENT_WEBHOOK_SECRET, 'segredo-assinatura-123');
  // Sem escolha, o primeiro banco conectado é o usado.
  assert.equal(activeProvider(config, origin), 'mercado_pago');
  await assert.rejects(saveProvider(env, form({ provider: 'asaas' }), origin), /Conecte o Asaas/);
  await assert.rejects(saveProvider(env, form({ provider: 'outro' }), origin), /banco/);
  assert.equal(await saveProvider(env, form({ provider: 'mercado_pago' }), origin), 'mercado_pago');
  // Lojas antigas: o segredo do Worker vale enquanto não houver chave no painel.
  await removeIntegrationKey(db, 'mercado_pago');
  config = await checkoutConfiguration(db, { ...env, PAYMENT_TOKEN: 'worker-token', PAYMENT_WEBHOOK_SECRET: 'worker-secret' }, origin);
  assert.equal(config.PAYMENT_TOKEN, 'worker-token');
  assert.equal(config.CHECKOUT_PROVIDER, 'mercado_pago');
});
