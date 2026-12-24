import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fixture, form } from './fixtures/db.mjs';
import { savePage } from '../src/modules/admin/pages.ts';
import { footerColumns, footerPages } from '../src/modules/shop/pages.ts';
import { saveBlocks } from '../src/modules/admin/blocks.ts';
import { homeBlocks } from '../src/modules/shop/blocks.ts';
import { parseSettings } from '../src/modules/admin/settings.ts';
import { display, saveSeal, saveWhatsappButton } from '../src/modules/shop/display.ts';

test('rodapé: páginas em duas colunas com nomes próprios', async t => {
  const { db } = fixture(t);
  assert.deepEqual(await footerColumns(db), { first: 'Atendimento', second: 'Informações' });
  await savePage(db, form({ title: 'Sobre nós', body: 'Texto', footer_column: '2' }));
  await savePage(db, form({ title: 'Troca fácil', body: 'Texto' }));
  assert.deepEqual((await footerPages(db)).map(page => [page.title, page.footer_column]), [['Sobre nós', 2], ['Troca fácil', 1]]);
  await assert.rejects(savePage(db, form({ action: 'columns', first: '', second: 'Links úteis' })), /nome de até 30/);
  await savePage(db, form({ action: 'columns', first: 'Links úteis', second: 'Informações' }));
  assert.deepEqual(await footerColumns(db), { first: 'Links úteis', second: 'Informações' });
});

test('vantagens: migração mantém as antigas, aceita enfeites e frase maior, estilo Cartões', async t => {
  // Banco antes da 0041 com uma vantagem; depois da migração ela continua lá.
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const directory = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(directory).filter(name => name.endsWith('.sql')).sort()) {
    if (name.startsWith('0041')) sqlite.exec("INSERT INTO store_benefits(id,icon,title,text) VALUES('b1','truck','Frete grátis','Acima de R$ 299')");
    sqlite.exec(readFileSync(new URL(name, directory), 'utf8'));
  }
  assert.deepEqual({ ...sqlite.prepare('SELECT icon,title,text FROM store_benefits').get() }, { icon: 'truck', title: 'Frete grátis', text: 'Acima de R$ 299' });

  const { db } = fixture(t);
  const text = 'Amuletos feitos à mão com amor. Qualidade & garantia em cada peça, com banho de ouro 18k e acabamento de joia.';
  await saveBlocks({ DB: db }, form({ action: 'benefit', icon: 'sparkle', title: 'Acabamento de joia', text }));
  await saveBlocks({ DB: db }, form({ action: 'benefits_style', style: 'cards' }));
  const blocks = await homeBlocks(db);
  assert.equal(blocks.options.benefitsStyle, 'cards');
  assert.deepEqual([blocks.benefits[0].icon, blocks.benefits[0].text], ['sparkle', text]);
  await saveBlocks({ DB: db }, form({ action: 'benefits_style', style: 'strip' }));
  assert.equal((await homeBlocks(db)).options.benefitsStyle, 'strip');
});

test('contatos: Pinterest e endereço da loja; selo e botão do WhatsApp desligados por padrão', async t => {
  const base = { name: 'Nimad', slogan: 'Joias', low_stock: '2' };
  const details = parseSettings(form({ ...base, pinterest: 'https://br.pinterest.com/nimad/', address: '  Av. das Américas,  500  ' })).details;
  assert.equal(details.pinterest, 'https://br.pinterest.com/nimad/');
  assert.equal(details.address, 'Av. das Américas, 500');
  assert.throws(() => parseSettings(form({ ...base, pinterest: 'https://example.com/x' })), /Pinterest/);
  assert.throws(() => parseSettings(form({ ...base, address: 'x'.repeat(201) })), /endereço/);

  const { db } = fixture(t);
  assert.deepEqual([(await display(db)).seal, (await display(db)).whatsappButton], [false, false]);
  await saveSeal(db, form({ seal: '1' }));
  await saveWhatsappButton(db, form({ whatsapp_button: '1' }));
  assert.deepEqual([(await display(db)).seal, (await display(db)).whatsappButton], [true, true]);
});
