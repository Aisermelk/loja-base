import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, form } from './fixtures/db.mjs';
import { saveBlocks } from '../src/modules/admin/blocks.ts';
import { extraBlocksAdmin } from '../src/modules/admin/extra-blocks.ts';
import { homeBlocks } from '../src/modules/shop/blocks.ts';
import { saveNotice } from '../src/modules/admin/notices.ts';
import { brasiliaToUtc, notices, utcToBrasilia } from '../src/modules/shop/notices.ts';
import { templates, saveTemplate, display } from '../src/modules/shop/display.ts';
import { orderItems } from '../src/modules/catalog/order.ts';
import { saveProductWithImages } from '../src/modules/admin/product-images.ts';
import { duplicateForm } from '../src/modules/admin/duplicate.ts';
import { collection, product } from '../src/modules/shop/catalog.ts';

const env = db => ({ DB: db, MEDIA: {} });

test('blocos novos: vazios por padrão', async (t) => {
  const { db } = fixture(t);
  const home = await homeBlocks(db);
  assert.deepEqual([home.faqs, home.steps, home.reviews, home.options.faqWhatsapp, home.options.reviewsScore], [[], [], [], false, '']);
});

test('perguntas frequentes: só uma em destaque, desligar e excluir', async (t) => {
  const { db } = fixture(t);
  await saveBlocks(env(db), form({ action: 'faq', question: 'Em quanto tempo recebo?', answer: 'Em até 10 dias úteis.', featured: '1' }));
  await saveBlocks(env(db), form({ action: 'faq', question: 'Tem garantia?', answer: 'Sim, 12 meses.' }));
  await assert.rejects(saveBlocks(env(db), form({ action: 'faq', question: 'Sem resposta' })), /resposta/);
  let { faqs } = await extraBlocksAdmin(db);
  await saveBlocks(env(db), form({ action: 'faq', id: faqs[1].id, question: 'Tem garantia?', answer: 'Sim, 12 meses.', featured: '1' }));
  ({ faqs } = await extraBlocksAdmin(db));
  assert.deepEqual(faqs.map(item => item.featured), [0, 1]);
  assert.equal((await homeBlocks(db)).faqs[0].question, 'Tem garantia?');
  await saveBlocks(env(db), form({ action: 'faq_toggle', id: faqs[0].id }));
  assert.equal((await homeBlocks(db)).faqs.length, 1);
  await saveBlocks(env(db), form({ action: 'faq_delete', id: faqs[0].id }));
  assert.equal((await extraBlocksAdmin(db)).faqs.length, 1);
  await saveBlocks(env(db), form({ action: 'faq_settings', title: 'Dúvidas', whatsapp: '1' }));
  assert.deepEqual([(await homeBlocks(db)).options.faqTitle, (await homeBlocks(db)).options.faqWhatsapp], ['Dúvidas', true]);
});

test('como comprar: ícone válido, até 6 passos e ordem', async (t) => {
  const { db } = fixture(t);
  await assert.rejects(saveBlocks(env(db), form({ action: 'step', icon: 'x', title: 'A' })), /ícone/);
  for (let i = 1; i <= 6; i++) await saveBlocks(env(db), form({ action: 'step', icon: 'phone', title: 'Passo ' + i }));
  await assert.rejects(saveBlocks(env(db), form({ action: 'step', icon: 'box', title: 'Passo 7' })), /6 passos/);
  assert.deepEqual((await orderItems(db, 'steps')).map(item => item.name).slice(0, 2), ['Passo 1', 'Passo 2']);
});

test('depoimentos: estrelas de 1 a 5 e nota geral opcional', async (t) => {
  const { db } = fixture(t);
  await assert.rejects(saveBlocks(env(db), form({ action: 'review', name: 'Ana', text: 'Ótimo', stars: '6' })), /estrelas/);
  await saveBlocks(env(db), form({ action: 'review', name: 'Ana S.', detail: 'Fone · BH', text: 'Chegou rápido.', stars: '4' }));
  await saveBlocks(env(db), form({ action: 'reviews_settings', title: 'Avaliações', score: '9,1/10', note: 'Média no Reclame Aqui' }));
  const home = await homeBlocks(db);
  assert.deepEqual([home.reviews[0].stars, home.options.reviewsScore, home.options.reviewsNote], [4, '9,1/10', 'Média no Reclame Aqui']);
  await saveBlocks(env(db), form({ action: 'reviews_settings', title: 'Avaliações', score: '', note: 'Sem nota' }));
  assert.equal((await homeBlocks(db)).options.reviewsNote, '');
});

test('aviso com término: contagem e some quando termina', async (t) => {
  const { db, sqlite } = fixture(t);
  assert.equal(brasiliaToUtc('2030-01-05T21:30'), '2030-01-06T00:30:00Z');
  assert.equal(utcToBrasilia('2030-01-06T00:30:00Z'), '2030-01-05T21:30');
  assert.equal(brasiliaToUtc('ontem'), undefined);
  await assert.rejects(saveNotice(db, form({ text: 'Black Friday', ends_at: '2020-01-01T10:00' })), /já passou/);
  await saveNotice(db, form({ text: 'Black Friday', ends_at: '2030-01-05T21:30' }));
  await saveNotice(db, form({ text: 'Frete grátis' }));
  assert.deepEqual((await notices(db, true)).map(item => [item.text, item.ends_at]), [['Black Friday', '2030-01-06T00:30:00Z'], ['Frete grátis', null]]);
  sqlite.exec("UPDATE store_notices SET ends_at='2020-01-01T00:00:00Z' WHERE text='Black Friday'");
  assert.deepEqual((await notices(db, true)).map(item => item.text), ['Frete grátis']);
  assert.equal((await notices(db)).length, 2);
});

test('modelo Eletroeletrônicos e marca do produto (cartão, página, busca e cópia)', async (t) => {
  const { db, sqlite } = fixture(t);
  assert.equal(templates.eletro, 'Eletroeletrônicos');
  await saveTemplate(db, form({ template: 'eletro' }));
  assert.equal((await display(db)).template, 'eletro');
  const photo = '22222222-2222-4222-8222-222222222222';
  sqlite.exec(`INSERT INTO media(id,name,mime,bytes) VALUES('${photo}','foto.webp','image/webp',10)`);
  const values = { cover: photo, name: 'Fone Pulse', price: '299,90', status: 'published', sku: 'FP-1', color: 'Preto', size: 'Único', stock: '2', variant_id: '', brand: '  Sony  ' };
  await assert.rejects(saveProductWithImages({ DB: db }, form({ ...values, brand: 'x'.repeat(61) })), /marca/);
  await saveProductWithImages({ DB: db }, form(values));
  const saved = sqlite.prepare("SELECT * FROM products WHERE name='Fone Pulse'").get();
  assert.equal(saved.brand, 'Sony');
  assert.equal((await product(db, saved.id)).brand, 'Sony');
  const found = await collection(db, new URLSearchParams('q=sony'));
  assert.deepEqual(found.items.map(item => [item.name, item.brand]), [['Fone Pulse', 'Sony']]);
  assert.equal(duplicateForm({ ...saved, units: 2, variants: 1 }, [], [], []).get('brand'), 'Sony');
});

test('loja de demonstração: cada modelo mostra só os produtos do seu ramo', async (t) => {
  const { db, sqlite } = fixture(t);
  const { saveTerm } = await import('../src/modules/catalog/taxonomy.ts');
  const { usedCategories } = await import('../src/modules/catalog/taxonomy.ts');
  const { branchProducts, demoBranches } = await import('../src/modules/shop/demo.ts');
  const photo = '22222222-2222-4222-8222-222222222222';
  sqlite.exec(`INSERT INTO media(id,name,mime,bytes) VALUES('${photo}','foto.webp','image/webp',10)`);
  await saveTerm(db, form({ type: 'categories', name: 'Eletrônicos' }));
  await saveTerm(db, form({ type: 'categories', name: 'Joias' }));
  const cat = name => sqlite.prepare('SELECT id FROM categories WHERE name=?').get(name).id;
  await saveTerm(db, form({ type: 'categories', name: 'Áudio', parent_id: cat('Eletrônicos') }));
  let n = 1;
  for (const [name, category] of [['Fone', 'Áudio'], ['Colar', 'Joias']])
    await saveProductWithImages({ DB: db }, form({ cover: photo, name, price: '10', status: 'published', sku: 'S' + n++, color: 'A', size: 'U', stock: '1', variant_id: '', category_id: cat(category) }));
  const names = async branch => (await collection(db, new URLSearchParams(), branch)).items.map(item => item.name).sort();
  assert.deepEqual(await names(null), ['Colar', 'Fone']);
  assert.deepEqual(await names(demoBranches.eletro), ['Fone']);
  assert.deepEqual(await names(demoBranches.joias), ['Colar']);
  assert.deepEqual((await usedCategories(db, false, demoBranches.eletro)).map(term => term.name).sort(), ['Eletrônicos', 'Áudio'].sort());
  assert.equal(branchProducts("x' OR 1=1 --"), '');
});

test('loja de demonstração: nome, frase e logo da loja Ezer de cada modelo', async () => {
  const { withDemoStore, demoLogo, demoLogoFile } = await import('../src/modules/shop/demo.ts');
  const saved = { name: 'Minha Loja', slogan: 'Frase', instagram: '' };
  assert.equal(withDemoStore(saved, null), saved);
  assert.equal(withDemoStore(saved, 'eletro').name, 'Ezer Eletro');
  assert.equal(withDemoStore(saved, 'padrao').name, 'Ezer Shop');
  assert.equal(demoLogo('joias', true), '/brand/ezer-joias-escura.webp');
  assert.ok(demoLogoFile.test('ezer-moda.webp'));
  assert.ok(!demoLogoFile.test('../ezer-moda.webp') && !demoLogoFile.test('logo.svg'));
  assert.ok(demoLogoFile.test('vitrine-moda-sm.webp') && !demoLogoFile.test('vitrine-x.webp'));
});

test('recusa do banco: registra código e mensagem sem chaves', async () => {
  const { providerError } = await import('../src/modules/checkout/provider-error.ts');
  const logged = [];
  const original = console.error; console.error = message => logged.push(message);
  try {
    const body = JSON.stringify({ message: 'invalid access token', error: 'unauthorized', status: 401, cause: [{ code: 2002, description: 'token APP_USR-1234567890-abcdef inválido' }] });
    const error = await providerError('Mercado Pago', new Response(body, { status: 401 }));
    assert.match(error.message, /^Mercado Pago recusou \(401\): invalid access token \| unauthorized \| 2002 \| token \[oculto\] inválido$/);
    assert.equal(logged[0], error.message);
    const plain = await providerError('Asaas', new Response('', { status: 503 }));
    assert.equal(plain.message, 'Asaas recusou (503)');
  } finally { console.error = original; }
});

test('vitrine: relacionados da mesma categoria, marcas, tamanhos no cartão e opções desligadas', async (t) => {
  const { db, sqlite } = fixture(t);
  const { saveTerm } = await import('../src/modules/catalog/taxonomy.ts');
  const { relatedProducts, brands } = await import('../src/modules/shop/catalog.ts');
  const { display, saveShowcaseFlag } = await import('../src/modules/shop/display.ts');
  const photo = '33333333-3333-4333-8333-333333333333';
  sqlite.exec(`INSERT INTO media(id,name,mime,bytes) VALUES('${photo}','foto.webp','image/webp',10)`);
  for (const name of ['Áudio', 'Relógios']) await saveTerm(db, form({ type: 'categories', name }));
  const cat = name => sqlite.prepare('SELECT id FROM categories WHERE name=?').get(name).id;
  let n = 1;
  for (const [name, category, brand] of [['Fone A', 'Áudio', 'Sonik'], ['Fone B', 'Áudio', 'Sonik'], ['Relógio', 'Relógios', 'Nexo']]) {
    const f = form({ cover: photo, name, price: '10', status: 'published', category_id: cat(category), brand });
    for (const size of ['M', 'P']) { f.append('sku', 'R' + n++); f.append('color', 'Preto'); f.append('size', size); f.append('stock', '2'); f.append('variant_id', ''); }
    await saveProductWithImages({ DB: db }, f);
  }
  const id = name => sqlite.prepare('SELECT id FROM products WHERE name=?').get(name).id;
  const related = await relatedProducts(db, id('Fone A'), cat('Áudio'));
  assert.deepEqual(related.map(p => p.name), ['Fone B', 'Relógio']);
  assert.deepEqual(related[0].card_sizes.split(',').sort(), ['M', 'P']);
  assert.deepEqual(await brands(db), ['Sonik', 'Nexo']);
  const before = await display(db);
  assert.equal(before.discount, false);
  assert.equal(before.related, false);
  await saveShowcaseFlag(db, form({ related: '1' }), 'related');
  assert.equal((await display(db)).related, true);
});

test('coleções: tag com foto vira cartão ou Compre o look; Compre junto pega outra categoria', async (t) => {
  const { db, sqlite } = fixture(t);
  const { saveTerm } = await import('../src/modules/catalog/taxonomy.ts');
  const { homeCollections } = await import('../src/modules/shop/collections.ts');
  const { companionProduct } = await import('../src/modules/shop/catalog.ts');
  const photo = '44444444-4444-4444-8444-444444444444';
  sqlite.exec(`INSERT INTO media(id,name,mime,bytes) VALUES('${photo}','foto.webp','image/webp',10)`);
  await assert.rejects(saveTerm(db, form({ type: 'tags', name: 'Sem foto', home_style: '1' })), /foto/);
  await saveTerm(db, form({ type: 'tags', name: 'Verão', home_style: '1', image_id: photo, blurb: 'Leve e fresco' }));
  await saveTerm(db, form({ type: 'tags', name: 'Look Praia', home_style: '2', image_id: photo }));
  await saveTerm(db, form({ type: 'tags', name: 'Vazia', home_style: '1', image_id: photo }));
  for (const name of ['Vestidos', 'Bolsas']) await saveTerm(db, form({ type: 'categories', name }));
  const cat = name => sqlite.prepare('SELECT id FROM categories WHERE name=?').get(name).id;
  const tag = name => sqlite.prepare('SELECT id FROM tags WHERE name=?').get(name).id;
  let n = 1;
  for (const [name, category] of [['Vestido', 'Vestidos'], ['Vestido 2', 'Vestidos'], ['Bolsa', 'Bolsas']]) {
    const f = form({ cover: photo, name, price: '10', status: 'published', category_id: cat(category) });
    f.append('tag', tag('Verão')); f.append('tag', tag('Look Praia'));
    f.append('sku', 'C' + n++); f.append('color', 'Preto'); f.append('size', 'Único'); f.append('stock', '2'); f.append('variant_id', '');
    await saveProductWithImages({ DB: db }, f);
  }
  const { cards, look } = await homeCollections(db);
  assert.deepEqual(cards.map(c => [c.name, c.blurb]), [['Verão', 'Leve e fresco']]);
  assert.equal(look.name, 'Look Praia');
  assert.equal(look.products.length, 3);
  const id = name => sqlite.prepare('SELECT id FROM products WHERE name=?').get(name).id;
  assert.equal((await companionProduct(db, id('Vestido'), cat('Vestidos'))).name, 'Bolsa');
});
