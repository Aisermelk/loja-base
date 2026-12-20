import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { noticeLink, saveNotice } from '../src/modules/admin/notices.ts';
import { notices } from '../src/modules/shop/notices.ts';
import { orderItems, saveOrder } from '../src/modules/catalog/order.ts';

const directory = new URL('../migrations/', import.meta.url);
const files = readdirSync(directory).filter(name => name.endsWith('.sql')).sort();

function fixture(t, beforeBanners = '') {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  for (const name of files) {
    if (name.startsWith('0031')) sqlite.exec(beforeBanners);
    sqlite.exec(readFileSync(new URL(name, directory), 'utf8'));
  }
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
  };
  return { sqlite, db };
}

const form = values => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

test('o banner antigo vira o primeiro destaque e sai de Aparência', async (t) => {
  const { sqlite } = fixture(t, `
    INSERT INTO media(id,name,mime,bytes) VALUES ('desk','d','image/webp',1),('cel','c','image/webp',1);
    INSERT INTO storefront_highlights(id,title,image_id,position) VALUES ('old','Antigo','desk',0);
    INSERT INTO store_settings(id,name,slogan,instagram,low_stock,banner_id,mobile_banner_id) VALUES (1,'Loja','Frase','',3,'desk','cel');`);
  const first = sqlite.prepare(`SELECT title,image_id,mobile_image_id FROM storefront_highlights
    ORDER BY position, rowid DESC LIMIT 1`).get();
  assert.deepEqual({ ...first }, { title: 'Banner principal', image_id: 'desk', mobile_image_id: 'cel' });
  assert.match(sqlite.prepare("SELECT id FROM storefront_highlights WHERE title='Banner principal'").get().id,
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-a[a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.deepEqual({ ...sqlite.prepare('SELECT banner_id,mobile_banner_id FROM store_settings').get() },
    { banner_id: null, mobile_banner_id: null });
});

test('sem banner antigo, nenhum destaque é criado', async (t) => {
  const { sqlite } = fixture(t);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM storefront_highlights').get().n, 0);
});

test('o link do aviso aceita página da loja ou https', () => {
  assert.equal(noticeLink(''), null);
  assert.equal(noticeLink('/?vitrine=ofertas'), '/?vitrine=ofertas');
  assert.equal(noticeLink('https://exemplo.com.br/promo'), 'https://exemplo.com.br/promo');
  for (const bad of ['//mal.com', 'http://exemplo.com', 'javascript:alert(1)', '/a b', '/\\mal', 'https://u:p@x.com'])
    assert.equal(noticeLink(bad), undefined, bad);
});

test('avisos: criar (novo entra por último), editar, desligar, ordenar e excluir', async (t) => {
  const { db } = fixture(t);
  await saveNotice(db, form({ text: '  Frete   grátis acima de R$ 199 ' }));
  await saveNotice(db, form({ text: 'Troca fácil', link: '/trocas' }));
  let list = await notices(db);
  assert.deepEqual(list.map(item => [item.text, item.link]), [['Frete grátis acima de R$ 199', null], ['Troca fácil', '/trocas']]);
  await saveNotice(db, form({ action: 'toggle', id: list[1].id }));
  assert.deepEqual((await notices(db, true)).map(item => item.text), ['Frete grátis acima de R$ 199']);
  await saveNotice(db, form({ action: 'toggle', id: list[1].id, active: '1' }));
  await saveNotice(db, form({ id: list[0].id, text: 'Frete grátis', link: '' }));
  const before = (await orderItems(db, 'notices')).map(item => item.id);
  await saveOrder(db, 'notices', form({ previous_order: JSON.stringify(before), item_order: JSON.stringify([...before].reverse()) }));
  list = await notices(db, true);
  assert.deepEqual(list.map(item => item.text), ['Troca fácil', 'Frete grátis']);
  await assert.rejects(saveNotice(db, form({ text: 'x'.repeat(121) })), /120/);
  await assert.rejects(saveNotice(db, form({ text: 'Ok', link: 'http://x.com' })), /https/);
  await assert.rejects(saveNotice(db, form({ action: 'delete', id: 'nada' })), /indisponível/);
  await saveNotice(db, form({ action: 'delete', id: list[0].id }));
  assert.equal((await notices(db)).length, 1);
});
