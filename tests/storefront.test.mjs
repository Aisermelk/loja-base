import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { defaultDisplay, display, installmentsFor, saveCircles, saveInstallments } from '../src/modules/shop/display.ts';
import { saveTerm, taxonomy } from '../src/modules/catalog/taxonomy.ts';
import { collection } from '../src/modules/shop/catalog.ts';
import { orderItems, saveOrder } from '../src/modules/catalog/order.ts';

const directory = new URL('../migrations/', import.meta.url);
export function fixture(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  for (const name of readdirSync(directory).filter(name => name.endsWith('.sql')).sort())
    sqlite.exec(readFileSync(new URL(name, directory), 'utf8'));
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
      try { const result = statements.map(statement => statement.run()); sqlite.exec('COMMIT'); return result; }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
  return { sqlite, db };
}
export const form = values => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) [value].flat().forEach(item => data.append(key, item));
  return data;
};

test('parcelas: desligadas por padrão, respeitam máximo e parcela mínima', async (t) => {
  const { db } = fixture(t);
  assert.deepEqual(await display(db), defaultDisplay);
  assert.equal(installmentsFor(49900, defaultDisplay), null);
  await saveInstallments(db, form({ enabled: '1', installments: '10', min_installment: '50,00' }));
  const options = await display(db);
  assert.deepEqual(installmentsFor(349000, options), { count: 10, value: 34900 });
  assert.deepEqual(installmentsFor(19900, options), { count: 3, value: 6634 });
  assert.equal(installmentsFor(8000, options), null);
  await assert.rejects(saveInstallments(db, form({ enabled: '1', installments: '1' })), /2 a 24/);
  await saveInstallments(db, form({ installments: '10' }));
  assert.equal((await display(db)).installments, 0);
});

test('categorias em círculo: botão desligado por padrão e foto opcional na categoria', async (t) => {
  const { db, sqlite } = fixture(t);
  assert.equal((await display(db)).circles, false);
  await saveCircles(db, form({ circles: '1' }));
  assert.equal((await display(db)).circles, true);
  await saveCircles(db, form({}));
  assert.equal((await display(db)).circles, false);
  sqlite.exec("INSERT INTO media(id,name,mime,bytes) VALUES('foto','f','image/webp',1)");
  await saveTerm(db, form({ type: 'categories', name: 'Anéis', featured_category: '1', image_id: 'foto' }));
  let [category] = (await taxonomy(db)).categories;
  assert.equal(category.image_id, 'foto');
  await saveTerm(db, form({ type: 'categories', term_id: category.id, name: 'Anéis', category_settings: '1', featured_category: '1', image_id: '' }));
  [category] = (await taxonomy(db)).categories;
  assert.equal(category.image_id, null);
  await assert.rejects(saveTerm(db, form({ type: 'categories', name: 'Brincos', image_id: 'nada' })), /Biblioteca/);
});

test('tags marcadas como etiqueta e material aparecem no cartão', async (t) => {
  const { db, sqlite } = fixture(t);
  await saveTerm(db, form({ type: 'tags', name: 'Novo', badge: '1' }));
  await saveTerm(db, form({ type: 'tags', name: 'Ouro' }));
  const tags = (await taxonomy(db)).tags;
  assert.deepEqual(tags.map(tag => [tag.name, tag.badge]), [['Novo', 1], ['Ouro', 0]]);
  sqlite.exec(`INSERT INTO products(id,name,price_cents,status,material) VALUES('p','Anel',9900,'published','Ouro 18k');
    INSERT INTO variants(id,product_id,sku,color,size,stock) VALUES('v','p','S','Dourado','U',1);
    INSERT INTO product_tags(product_id,tag_id) SELECT 'p', id FROM tags;`);
  const [card] = (await collection(db, new URLSearchParams())).items;
  assert.equal(card.material, 'Ouro 18k');
  assert.equal(card.badges, 'Novo');
  const novo = tags[0];
  await saveTerm(db, form({ type: 'tags', term_id: novo.id, name: 'Novo', tag_settings: '1' }));
  assert.equal((await collection(db, new URLSearchParams())).items[0].badges, null);
});

test('tags podem ser ordenadas e a etiqueta segue essa ordem', async (t) => {
  const { db, sqlite } = fixture(t);
  for (const name of ['Novo', 'Exclusivo', 'Ouro']) await saveTerm(db, form({ type: 'tags', name, badge: name === 'Ouro' ? '' : '1' }));
  const before = (await orderItems(db, 'tags')).map(item => item.name);
  assert.deepEqual(before, ['Exclusivo', 'Novo', 'Ouro']);
  const ids = (await orderItems(db, 'tags')).map(item => item.id);
  await saveOrder(db, 'tags', form({ previous_order: JSON.stringify(ids), item_order: JSON.stringify([ids[2], ids[1], ids[0]]) }));
  assert.deepEqual((await taxonomy(db)).tags.map(tag => tag.name), ['Ouro', 'Novo', 'Exclusivo']);
  sqlite.exec(`INSERT INTO products(id,name,price_cents,status) VALUES('p','Anel',9900,'published');
    INSERT INTO product_tags(product_id,tag_id) SELECT 'p', id FROM tags;`);
  assert.equal((await collection(db, new URLSearchParams())).items[0].badges, 'Novo|Exclusivo');
});
