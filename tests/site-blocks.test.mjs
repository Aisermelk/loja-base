import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, form } from './fixtures/db.mjs';
import { saveBlocks } from '../src/modules/admin/blocks.ts';
import { planFeatures, portfolioLink, siteBlocksAdmin } from '../src/modules/admin/site-blocks.ts';
import { homeBlocks } from '../src/modules/shop/blocks.ts';
import { contactPhone, readContact, saveContactLead, ContactError } from '../src/modules/shop/contact.ts';
import { contacts } from '../src/modules/admin/crm.ts';
import { orderItems, saveOrder } from '../src/modules/catalog/order.ts';

const env = db => ({ DB: db, MEDIA: {} });

test('portfólio, planos e contato: vazios e desligados por padrão', async (t) => {
  const { db } = fixture(t);
  const home = await homeBlocks(db);
  assert.deepEqual([home.portfolio, home.plans, home.options.contact, home.options.contactInterests], [[], [], false, []]);
});

test('portfólio: link https, depoimento com autor, desligar e ordenar', async (t) => {
  const { db } = fixture(t);
  assert.equal(portfolioLink(''), null);
  assert.equal(portfolioLink('https://nimad.com.br'), 'https://nimad.com.br/');
  for (const bad of ['http://nimad.com.br', 'javascript:alert(1)', 'https://a:b@x.com', 'nimad.com.br'])
    assert.throws(() => portfolioLink(bad), /https/);
  await saveBlocks(env(db), form({ action: 'portfolio', name: 'Nimad', url: 'https://nimad.com.br', detail: 'Ezer Moda · Loja',
    quote: 'Vendas pelo site toda semana.', quote_by: 'Proprietária' }));
  await saveBlocks(env(db), form({ action: 'portfolio', name: 'Bendito Seja', url: '', quote: '', quote_by: 'Ninguém' }));
  await assert.rejects(saveBlocks(env(db), form({ action: 'portfolio', name: 'X', url: 'http://x.com' })), /https/);
  let { portfolio } = await siteBlocksAdmin(db);
  assert.deepEqual(portfolio.map(item => [item.name, item.url, item.quote_by]), [['Nimad', 'https://nimad.com.br/', 'Proprietária'], ['Bendito Seja', null, '']]);
  assert.deepEqual((await orderItems(db, 'portfolio')).map(item => item.name), ['Nimad', 'Bendito Seja']);
  await saveOrder(db, 'portfolio', form({ previous_order: JSON.stringify([portfolio[0].id, portfolio[1].id]), item_order: JSON.stringify([portfolio[1].id, portfolio[0].id]) }));
  ({ portfolio } = await siteBlocksAdmin(db));
  assert.deepEqual((await homeBlocks(db)).portfolio.map(item => item.name), ['Bendito Seja', 'Nimad']);
  await saveBlocks(env(db), form({ action: 'portfolio_toggle', id: portfolio.find(item => item.name === 'Nimad').id }));
  assert.deepEqual((await homeBlocks(db)).portfolio.map(item => item.name), ['Bendito Seja']);
  await saveBlocks(env(db), form({ action: 'portfolio_settings', title: 'Lojas no ar', text: 'Lojas reais feitas por nós.' }));
  assert.equal((await homeBlocks(db)).options.portfolioTitle, 'Lojas no ar');
});

test('planos: até 4, um em destaque, itens por linha e link seguro', async (t) => {
  const { db } = fixture(t);
  assert.equal(planFeatures('- Catálogo\n\n✓ WhatsApp\n'), 'Catálogo\nWhatsApp');
  assert.throws(() => planFeatures(Array(11).fill('item').join('\n')), /10 itens/);
  for (const name of ['Catálogo', 'Vitrine', 'Loja', 'Sob medida'])
    await saveBlocks(env(db), form({ action: 'plan', name, price: 'R$ 990', monthly: '+ R$ 79/mês', features: 'Produtos\nWhatsApp', highlight: name === 'Vitrine' ? '1' : '', cta: 'Quero', link: '/produto/x' }));
  await assert.rejects(saveBlocks(env(db), form({ action: 'plan', name: 'Quinto' })), /até 4/);
  let { plans } = await siteBlocksAdmin(db);
  assert.deepEqual(plans.map(item => item.highlight), [0, 1, 0, 0]);
  await saveBlocks(env(db), form({ action: 'plan', id: plans[2].id, name: 'Loja', highlight: '1', link: 'https://wa.me/5551999999999' }));
  ({ plans } = await siteBlocksAdmin(db));
  assert.deepEqual(plans.map(item => item.highlight), [0, 0, 1, 0]);
  await assert.rejects(saveBlocks(env(db), form({ action: 'plan', id: plans[0].id, name: 'Catálogo', link: 'javascript:alert(1)' })), /link/);
  await saveBlocks(env(db), form({ action: 'plan_delete', id: plans[3].id }));
  assert.equal((await homeBlocks(db)).plans.length, 3);
});

test('contato: só nome e WhatsApp viram lead sem e-mail, com interesse válido', async (t) => {
  const { db, sqlite } = fixture(t);
  assert.equal(contactPhone('+55 (51) 99999-1234'), '5551999991234');
  assert.equal(contactPhone('(11) 3333-4444'), '551133334444');
  for (const bad of ['999', '00 99999-1234', '5551999'])
    assert.throws(() => contactPhone(bad), ContactError);
  await saveBlocks(env(db), form({ action: 'contact_settings', title: 'Quero minha loja', text: '', button: 'Me chame', interests: 'Catálogo\nVitrine\nCatálogo' }));
  await saveBlocks(env(db), form({ action: 'contact_toggle', enabled: '1' }));
  const { options } = await homeBlocks(db);
  assert.deepEqual([options.contact, options.contactInterests], [true, ['Catálogo', 'Vitrine']]);
  assert.throws(() => readContact(form({ name: 'Ana', phone: '51999991234', interest: 'Outro' }), options.contactInterests), /opções/);
  assert.throws(() => readContact(form({ name: 'A', phone: '51999991234' }), []), /nome/);
  await saveContactLead(db, readContact(form({ name: ' Ana  Souza ', phone: '51 99999-1234', interest: 'Vitrine', message: 'Tenho\nloja de roupas' }), options.contactInterests));
  await saveContactLead(db, readContact(form({ name: 'Bia', phone: '11 98888-7777' }), options.contactInterests));
  const rows = sqlite.prepare('SELECT name,email,phone,notes FROM leads ORDER BY rowid').all().map(row => ({ ...row }));
  assert.deepEqual(rows, [
    { name: 'Ana Souza', email: null, phone: '5551999991234', notes: 'Formulário de contato da loja · Interesse: Vitrine · Mensagem: Tenho loja de roupas' },
    { name: 'Bia', email: null, phone: '5511988887777', notes: 'Formulário de contato da loja' },
  ]);
  const list = await contacts(db, '', '', Number.MAX_SAFE_INTEGER);
  assert.deepEqual(list.map(item => [item.name, item.email]).sort(), [['Ana Souza', ''], ['Bia', '']]);
});
