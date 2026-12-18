import { deliverOrderNotifications, whatsappContact } from '../src/modules/checkout/notifications.ts';
import { createOrder } from '../src/modules/checkout/orders.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { addresses, changeAddress, orders } from '../src/modules/customer/account.ts';
import { customer, sendReset, recover } from '../src/modules/customer/auth.ts';
import { codeHash, digest, now, randomCode, verify } from '../src/modules/customer/credentials.ts';
import {
  AccountError,
  emailField,
  newPassword,
  profile,
  addressFields,
} from '../src/modules/customer/fields.ts';
import { mergeBags, reconcile, saveCart } from '../src/modules/shop/cart.ts';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const file of ['0001_catalog', '0002_admin', '0003_gallery', '0004_customers', '0005_checkout', '0007_infinitepay', '0015_guest_checkout', '0018_remove_variants', '0021_purchase_notifications']) {
    db.exec(readFileSync(new URL('../migrations/' + file + '.sql', import.meta.url), 'utf8'));
  }
  db.exec(`INSERT INTO customers(id,name,email,password_hash,recovery_hash) VALUES
    ('a','Ana','ana@example.test','old','unused'),('b','Bia','bia@example.test','old','unused')`);
  const d1 = {
    prepare(sql) {
      const stmt = db.prepare(sql);
      let args = [];
      return {
        bind(...params) {
          args = params;
          return this;
        },
        async first(key) {
          const row = stmt.get(...args);
          return key ? row?.[key] : (row ?? null);
        },
        async all() {
          return { results: stmt.all(...args) };
        },
        async run() {
          return { meta: stmt.run(...args) };
        },
      };
    },
    async batch(queries) {
      return Promise.all(queries.map((q) => q.run()));
    },
  };
  return { db, d1 };
}
function form(fields) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}
const address = {
  recipient: 'Ana',
  postal_code: '90000-000',
  street: 'Rua A',
  number: '23',
  district: 'Centro',
  city: 'Porto Alegre',
  state: 'RS',
};
const url = new URL('https://example.test/conta/');

test('Cadastro normaliza e-mail, telefone e CEP e valida confirmação e UF', () => {
  assert.equal(emailField(form({ email: ' Ana@Example.test ' })), 'ana@example.test');
  assert.deepEqual(profile(form({ name: ' Ana ', phone: '+55 (51) 99999-1234' })), {
    name: 'Ana',
    phone: '5551999991234',
  });
  assert.equal(addressFields(form(address)).postal_code, '90000000');
  assert.throws(() => addressFields(form({ ...address, state: 'XX' })), AccountError);
  assert.throws(() => addressFields(form({ ...address, postal_code: '500' })), AccountError);
  assert.throws(() => newPassword(form({ password: 'curta', confirm: 'curta' })), AccountError);
  assert.throws(() => newPassword(form({ password: randomCode(), confirm: randomCode() })), AccountError);
});

test('Apenas o dono altera endereços e o principal é substituído ao excluir', async (t) => {
  const { d1 } = fixture(t);
  for (const owner of ['a', 'a', 'b']) await changeAddress(d1, owner, form(address), 'save');
  const [first, other] = await addresses(d1, 'a');
  assert.equal(first.is_default, 1);
  assert.equal(other.is_default, 0);
  for (const action of ['save', 'default', 'delete']) {
    await assert.rejects(
      changeAddress(d1, 'b', form({ ...address, id: first.id, street: 'Rua B' }), action),
      AccountError,
    );
  }
  assert.equal((await addresses(d1, 'b'))[0].is_default, 1);
  assert.equal((await addresses(d1, 'a'))[0].street, address.street);
  await changeAddress(d1, 'a', form({ id: other.id }), 'default');
  assert.equal((await addresses(d1, 'a'))[0].id, other.id);
  await changeAddress(d1, 'a', form({ id: other.id }), 'delete');
  assert.equal((await addresses(d1, 'a'))[0].is_default, 1);
});

test('Histórico filtra pedidos e seus itens por comprador', async (t) => {
  const { db, d1 } = fixture(t);
  assert.deepEqual(await orders(d1, 'a'), []);
  db.exec(`INSERT INTO orders(id,customer_id,number,status,total_cents,created_at) VALUES('1','a','BS01','paid',6990,CURRENT_TIMESTAMP),('2','b','BS02','shipped',9000,CURRENT_TIMESTAMP);
    INSERT INTO order_items(id,order_id,name,sku,color,size,quantity,price_cents) VALUES(1,'1','Camiseta','AAA','Preta','P',1,6990),(2,'2','Camisa','BBB','Branca','G',1,9000)`);
  const list = await orders(d1, 'a');
  assert.deepEqual(
    list.map((o) => o.number),
    ['BS01'],
  );
  assert.deepEqual(
    list[0].items.map((i) => i.name),
    ['Camiseta'],
  );
});

test('Código de e-mail só funciona uma vez e revoga sessões e código de reserva', async (t) => {
  const { db, d1 } = fixture(t);
  const token = digest(randomCode()),
    backup = randomCode();
  db.prepare('INSERT INTO customer_sessions VALUES(?,?,?)').run(digest(token), 'a', now() + 600);
  db.prepare('UPDATE customers SET recovery_hash=? WHERE id=?').run(codeHash(backup), 'a');
  const cookies = { get: () => ({ value: token }) };
  assert.equal((await customer(d1, cookies, url)).id, 'a');
  const outbox = [];
  const mail = {
    EMAIL: { send: async (message) => outbox.push(message) },
    MAIL_FROM: 'loja@example.test',
  };
  const email = 'ana@example.test';
  await sendReset(d1, mail, 'missing@example.test');
  await sendReset(d1, {}, email);
  await sendReset(d1, mail, email);
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].to, email);
  const code = outbox[0].text.match(/[0-9A-F]{4}(?:-[0-9A-F]{4}){7}/)[0];
  const row = () => db.prepare("SELECT * FROM customers WHERE id='a'").get();
  assert.equal(row().reset_hash, codeHash(code));
  assert.ok(row().reset_expires > now() && row().reset_expires <= now() + 900);
  const password = randomCode();
  const fields = { email, code, password, confirm: password };
  const next = await recover(d1, form(fields));
  assert.equal(await customer(d1, cookies, url), null);
  assert.equal(row().reset_hash, null);
  assert.equal(row().recovery_hash, codeHash(next));
  assert.ok(verify(password, row().password_hash));
  for (const stale of [backup, code])
    await assert.rejects(recover(d1, form({ ...fields, code: stale })), AccountError);
});

test('Código temporário expirado falha e o de reserva continua válido até o uso', async (t) => {
  const { db, d1 } = fixture(t);
  const backup = randomCode(),
    code = randomCode(),
    password = randomCode();
  db.prepare("UPDATE customers SET recovery_hash=?,reset_hash=?,reset_expires=? WHERE id='a'").run(
    codeHash(backup),
    codeHash(code),
    now() - 1,
  );
  const data = form({ email: 'ana@example.test', code, password, confirm: password });
  await assert.rejects(recover(d1, data), AccountError);
  data.set('code', backup.toLowerCase().replaceAll('-', ''));
  await recover(d1, data);
  await assert.rejects(recover(d1, data), AccountError);
});

test('Sacola soma itens de visitante e limita ao saldo disponível', () => {
  const saved = new Map([['a', 4]]);
  const merged = mergeBags(
    saved,
    new Map([
      ['a', 3],
      ['b', 1],
    ]),
  );
  assert.equal(merged.bag.get('a'), 7);
  const result = reconcile(merged.bag, [{ id: 'a', stock: 6, price_cents: 6990 }]);
  assert.equal(result.adjusted, true);
  assert.equal(result.subtotal, 6 * 6990);
  assert.equal(saved.get('a'), 4);
});

test('Gravação concorrente da sacola preserva a edição mais recente e as outras contas', async (t) => {
  const { db, d1 } = fixture(t);
  const user = { id: 'a', cart: '' };
  const id = crypto.randomUUID();
  assert.ok(await saveCart(d1, {}, url, new Map([[id, 2]]), user));
  assert.equal(await saveCart(d1, {}, url, new Map(), user), false);
  assert.deepEqual(
    db
      .prepare('SELECT cart FROM customers ORDER BY id')
      .all()
      .map((r) => r.cart),
    [id + '_2', ''],
  );
});


test('WhatsApp de pedido pago registra consentimento e evita novos envios quando a confirmação é repetida', async (t) => {
  const { db, d1 } = fixture(t);
  db.exec(`
    INSERT INTO products(id,name,price_cents,status) VALUES('p','Camiseta',6990,'published');
    INSERT INTO variants(id,product_id,sku,color,size,stock) VALUES('v','p','SKU','Preta','M',2);
    INSERT INTO addresses(id,customer_id,recipient,postal_code,street,number,district,city,state)
      VALUES('addr','a','Ana','90000000','Rua A','1','Centro','Porto Alegre','RS');
    UPDATE customers SET cart='fixture' WHERE id='a';
    INSERT INTO checkout_quotes(id,customer_id,expires,cart,address_id,address,items,options)
      SELECT 'pedido','a',unixepoch()+600,'fixture',id,
        json_array(recipient,postal_code,street,number,extra,district,city,state),
        '[{"id":"v","name":"Camiseta","quantity":1,"price_cents":6990}]',
        '[{"id":"pac","label":"PAC","days":3,"cents":1000}]' FROM addresses WHERE id='addr';
  `);
  const submission = form({ whatsapp_opt_in: '1', whatsapp_phone: '(51) 99999-1234' });
  assert.equal(whatsappContact(submission, false), null);
  const phone = whatsappContact(submission, true);
  assert.equal(phone, '5551999991234');
  await createOrder(d1, { id: 'a' }, 'pedido', 'pac', phone);
  assert.equal(db.prepare('SELECT phone FROM order_whatsapp_contacts').get().phone, phone);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM order_notifications').get().n, 0);
  db.exec("UPDATE orders SET status='paid' WHERE id='pedido' AND status='pending'");
  db.exec("UPDATE orders SET status='paid' WHERE id='pedido'");
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM order_notifications').get().n, 2);

  const sent = [];
  const mock = t.mock.method(globalThis, 'fetch', async (_url, init) => {
    sent.push(JSON.parse(init.body));
    return new Response('{}', { status: 200 });
  });
  const config = {
    WHATSAPP_TOKEN: 'test', WHATSAPP_PHONE_NUMBER_ID: '123456',
    WHATSAPP_STORE_TO: '5551999994321', WHATSAPP_STORE_TEMPLATE: 'loja',
    WHATSAPP_BUYER_TEMPLATE: 'comprador', STORE_ORIGIN: 'https://example.test',
  };
  await Promise.all([deliverOrderNotifications(d1, config), deliverOrderNotifications(d1, config)]);
  await deliverOrderNotifications(d1, config);
  assert.equal(mock.mock.callCount(), 2);
  assert.deepEqual(sent.map(message => [message.to, message.template.name]).sort(), [
    ['5551999991234', 'comprador'], ['5551999994321', 'loja'],
  ]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM order_notifications WHERE state='accepted'").get().n, 2);
});

test('senha protegida com PBKDF2 leve, dentro do limite de CPU do plano gratuito', async () => {
  const { hashPassword, passwordRounds } = await import('../src/modules/customer/credentials.ts');
  const password = 'uma senha longa de teste';
  let encoded = '';
  let spent = Infinity;
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    encoded = hashPassword(password);
    spent = Math.min(spent, performance.now() - start);
  }
  assert.match(encoded, new RegExp(`^pbkdf2-sha256\\$${passwordRounds}\\$[a-f0-9]{32}\\$[a-f0-9]{64}$`));
  assert.ok(verify(password, encoded));
  assert.ok(!verify(password + 'x', encoded));
  assert.ok(!verify(password, 'scrypt-v1$00$11'));
  assert.ok(!verify(password, undefined));
  assert.ok(spent < 10, `levou ${spent.toFixed(1)} ms`);
});
