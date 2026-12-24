import { deliverOrderNotifications, whatsappContact } from '../src/modules/checkout/notifications.ts';
import { createOrder } from '../src/modules/checkout/orders.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { addresses, changeAddress, orders } from '../src/modules/customer/account.ts';
import { customer, sendReset, resetPassword, resetOwner, adminResetLink, changePassword } from '../src/modules/customer/auth.ts';
import { digest, now, verify, hashPassword } from '../src/modules/customer/credentials.ts';
const randomCode = () => crypto.randomUUID();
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
  const directory = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(directory).filter(name => name.endsWith('.sql')).sort())
    db.exec(readFileSync(new URL(file, directory), 'utf8'));
  db.exec(`INSERT INTO customers(id,name,email,password_hash) VALUES
    ('a','Ana','ana@example.test','old'),('b','Bia','bia@example.test','old')`);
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

test('Link de nova senha por e-mail funciona uma vez, vence em 15 min e encerra as sessões', async (t) => {
  const { db, d1 } = fixture(t);
  const token = digest(randomCode());
  db.prepare('INSERT INTO customer_sessions VALUES(?,?,?)').run(digest(token), 'a', now() + 600);
  const cookies = { get: () => ({ value: token }) };
  assert.equal((await customer(d1, cookies, url)).id, 'a');
  const outbox = [];
  const mail = { from: 'Loja <loja@example.test>', send: async (message) => outbox.push(message) };
  const email = 'ana@example.test';
  await sendReset(d1, mail, 'missing@example.test', 'https://loja.example.test', 'Loja');
  assert.equal(outbox.length, 0);
  await sendReset(d1, mail, email, 'https://loja.example.test', 'Loja');
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].to, email);
  assert.ok(!/[0-9A-F]{4}-[0-9A-F]{4}/.test(outbox[0].text), 'sem código de recuperação');
  const link = new URL(outbox[0].text.match(/https:\/\/\S+/)[0]);
  assert.equal(link.origin + link.pathname, 'https://loja.example.test/conta/');
  assert.equal(link.searchParams.get('aba'), 'redefinir');
  const reset = link.searchParams.get('t');
  const row = () => db.prepare("SELECT * FROM customers WHERE id='a'").get();
  assert.equal(row().reset_hash, digest(reset), 'o banco guarda só o hash do link');
  assert.ok(row().reset_expires > now() && row().reset_expires <= now() + 900);
  assert.equal(await resetOwner(d1, reset), email);
  const password = 'nova senha bem longa';
  await resetPassword(d1, reset, form({ password, confirm: password }));
  assert.equal(await customer(d1, cookies, url), null);
  assert.equal(row().reset_hash, null);
  assert.ok(verify(password, row().password_hash));
  await assert.rejects(resetPassword(d1, reset, form({ password, confirm: password })), AccountError);
  assert.equal(await resetOwner(d1, reset), null);
});

test('Falha no envio desfaz o link, e link vencido não funciona', async (t) => {
  const { db, d1 } = fixture(t);
  const failing = { from: 'x', send: async () => { throw new Error('fora do ar'); } };
  await sendReset(d1, failing, 'ana@example.test', 'https://loja.example.test', 'Loja');
  assert.equal(db.prepare("SELECT reset_hash FROM customers WHERE id='a'").get().reset_hash, null);
  const made = await adminResetLink(d1, 'a', 'https://loja.example.test');
  const reset = new URL(made.link).searchParams.get('t');
  db.prepare("UPDATE customers SET reset_expires=? WHERE id='a'").run(now() - 1);
  const password = 'nova senha bem longa';
  await assert.rejects(resetPassword(d1, reset, form({ password, confirm: password })), AccountError);
});

test('A loja gera pelo painel um link de 24 h para o cliente que esqueceu a senha', async (t) => {
  const { db, d1 } = fixture(t);
  assert.equal(await adminResetLink(d1, 'inexistente', 'https://loja.example.test'), null);
  const made = await adminResetLink(d1, 'b', 'https://loja.example.test');
  assert.equal(made.email, 'bia@example.test');
  const expires = db.prepare("SELECT reset_expires FROM customers WHERE id='b'").get().reset_expires;
  assert.ok(expires > now() + 23 * 3600 && expires <= now() + 24 * 3600);
  const password = 'outra senha bem longa';
  await resetPassword(d1, new URL(made.link).searchParams.get('t'), form({ password, confirm: password }));
  assert.ok(verify(password, db.prepare("SELECT password_hash FROM customers WHERE id='b'").get().password_hash));
});

test('Troca de senha logada não gera código e invalida link pendente', async (t) => {
  const { db, d1 } = fixture(t);
  db.prepare("UPDATE customers SET password_hash=? WHERE id='a'").run(hashPassword('senha atual longa'));
  const made = await adminResetLink(d1, 'a', 'https://loja.example.test');
  const result = await changePassword(d1, 'a', form({ current: 'senha atual longa', password: 'senha nova longa', confirm: 'senha nova longa' }));
  assert.equal(result, undefined);
  assert.equal(db.prepare("SELECT reset_hash FROM customers WHERE id='a'").get().reset_hash, null);
  await assert.rejects(resetPassword(d1, new URL(made.link).searchParams.get('t'), form({ password: 'x'.repeat(12), confirm: 'x'.repeat(12) })), AccountError);
});

test('Senha antiga (scrypt) entra uma última vez e é convertida para o formato leve', async (t) => {
  const { scryptSync, randomBytes } = await import('node:crypto');
  const { signIn } = await import('../src/modules/customer/auth.ts');
  const { hashPassword, passwordRounds } = await import('../src/modules/customer/credentials.ts');
  const { db, d1 } = fixture(t);
  const password = 'senha antiga da ana';
  const salt = randomBytes(16).toString('hex');
  const old = ['scrypt-v1', salt, scryptSync(password, salt, 32, { N: 16384, r: 8, p: 5 }).toString('hex')].join('$');
  db.prepare("UPDATE customers SET password_hash=? WHERE id='a'").run(old);
  const jar = new Map();
  const cookies = { get: (n) => (jar.has(n) ? { value: jar.get(n) } : undefined), set: (n, v) => jar.set(n, v), delete: (n) => jar.delete(n) };
  const login = (pass) => signIn(d1, cookies, url, form({ email: 'ana@example.test', password: pass }), false);
  await assert.rejects(login('senha errada qualquer'), AccountError);
  assert.equal(db.prepare("SELECT password_hash FROM customers WHERE id='a'").get().password_hash, old, 'senha errada não converte');
  const first = await login(password);
  assert.equal(first.account.id, 'a');
  const converted = db.prepare("SELECT password_hash FROM customers WHERE id='a'").get().password_hash;
  assert.ok(converted.startsWith(`pbkdf2-sha256$${passwordRounds}$`), converted.slice(0, 20));
  assert.ok(verify(password, converted));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM customer_sessions WHERE customer_id='a'").get().n, 1, 'a sessão nova fica valendo');
  assert.equal((await customer(d1, cookies, url)).id, 'a');
  const second = await login(password);
  assert.equal(second.account.id, 'a');
  // Novas senhas já usam o formato leve e cabem no limite de CPU.
  let spent = Infinity;
  for (let i = 0; i < 3; i++) { const s = performance.now(); hashPassword('x'.repeat(12)); spent = Math.min(spent, performance.now() - s); }
  assert.ok(spent < 10, `levou ${spent.toFixed(1)} ms`);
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
