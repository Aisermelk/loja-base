import { orderItems, saveOrder } from '../src/modules/catalog/order.ts';
import { saveTerm, usedCategories } from '../src/modules/catalog/taxonomy.ts';
import { showcaseHighlights } from '../src/modules/shop/highlights.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { encodeBag, parseBag, change, reconcile, choices, maxLines } from '../src/modules/shop/cart.ts';
import { sizeOrder, product, collection } from '../src/modules/shop/catalog.ts';

const id = 'ba745e86-b6bd-4651-bdd2-5570be60bfad';
const other = 'db65629f-656c-4516-adfe-6550335b4d8e';
test('a sacola guarda somente códigos e quantidades válidas', () => {
  const bag = new Map([
    [id, 3],
    [other, 8],
  ]);
  assert.deepEqual(parseBag(encodeBag(bag)), bag);
  for (const value of [id + '_0', id + '_1000000', id + '_-1', id + '_2.5', id + '_2_9', 'abc_2'])
    assert.equal(parseBag(value).size, 0);
});
test('inclusão e alteração respeitam o saldo acumulado', () => {
  const bag = new Map();
  assert.equal(change(bag, id, 'set', '1', 2), 'invalid');
  assert.equal(change(bag, id, 'add', '1', 2), 'add');
  assert.equal(change(bag, id, 'add', '2', 2), 'stock');
  assert.equal(change(bag, id, 'set', '0', 2), 'invalid');
  assert.equal(bag.get(id), 1);
  assert.equal(change(bag, id, 'set', '2', 2), 'set');
  assert.equal(bag.get(id), 2);
  assert.equal(change(bag, id, 'remove', '', 0), 'remove');
  assert.equal(bag.size, 0);
  for (let i = 0; i < maxLines; i++) bag.set(crypto.randomUUID(), 1);
  assert.equal(change(bag, id, 'add', '1', 2), 'limit');
});
test('recalcula centavos e ignora itens indisponíveis', () => {
  const bag = new Map([
    [id, 3],
    [other, 1],
  ]);
  const option = { id, stock: 3, price_cents: 6990 };
  assert.equal(reconcile(bag, [option]).subtotal, 20970);
  const result = reconcile(bag, [{ ...option, stock: 2, price_cents: 7590 }]);
  assert.equal(result.subtotal, 15180);
  assert.equal(result.count, 2);
  assert.ok(result.adjusted);
  assert.equal(result.bag.has(other), false);
  assert.equal(reconcile(bag, [{ ...option, stock: 0 }]).items.length, 0);
});
test('numerações seguem a ordem de vestuário', () => {
  assert.deepEqual(['GG', 'P', 'G', 'M', 'PP'].sort(sizeOrder), ['PP', 'P', 'M', 'G', 'GG']);
});

function fixture(t, promotions = false, extra = '') {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const file of ['0001_catalog', '0002_admin', '0003_gallery', '0004_customers', '0005_checkout', '0008_media_deletions', '0009_merchandising', '0010_store_operations', '0011_store_contacts', '0012_optimization', '0013_single_shipping_mode', '0014_product_video', '0015_guest_checkout', '0016_storefront_highlights', '0017_storefront_order', '0018_remove_variants', '0019_category_order', '0020_subcategories', '0023_product_shopee_link', '0024_mobile_banner', '0026_order_notes', '0031_highlight_banners_notices', '0032_storefront_details', '0033_home_blocks', '0034_favorites_pages', '0035_banner_about_video', '0036_product_cost', '0038_highlight_placement', '0040_product_content', '0041_footer_benefit_cards', '0043_electronics_blocks', '0045_variant_prices', '0047_service_checkout', '0048_site_home', '0049_option_label', '0050_variant_promo', '0051_variant_kind']) {
    db.exec(readFileSync(new URL('../migrations/' + file + '.sql', import.meta.url), 'utf8'));
  }
  db.exec(`INSERT INTO products(id,name,status,price_cents) VALUES
    ('a','Camiseta Anjo','published',6990),('b','Privada','draft',100),('c','Antiga','archived',90);
    INSERT INTO media(id,name,mime,bytes) VALUES ('img','foto','image/png',100);
    INSERT INTO product_images VALUES ('a','img',0);
    INSERT INTO variants(id,product_id,sku,color,size,stock) VALUES
      ('${id}','a','SKU-1','preta','M',3),('v2','a','SKU-2','branca','G',1),
      ('v3','a','SKU-3','preta','G',0),('${other}','b','SKU-4','rosa','G',1),
      ('v5','c','SKU-5','azul','GG',5);`);
  if (promotions) {
    db.exec(`UPDATE products SET price_cents=4990, compare_at_cents=6990, is_featured=1 WHERE id='a';
      UPDATE products SET compare_at_cents=200, is_featured=1 WHERE id='b';
      INSERT INTO storefront_highlights(id,title,image_id,product_id) VALUES ('ha','Anjo','img','a'),('hb','Privada','img','b');`);
  }
  db.exec(extra);
  return {
    prepare(sql) {
      const stmt = db.prepare(sql);
      let params = [];
      return {
        bind(...values) {
          params = values;
          return this;
        },
        async first(key) {
          const row = stmt.get(...params);
          return key ? row?.[key] : (row ?? null);
        },
        async run() {
          return { meta: { changes: Number(stmt.run(...params).changes) } };
        },
        async all() {
          return { results: stmt.all(...params) };
        },
      };
    },
  };
}
test('itens ocultos não aparecem nas páginas, na sacola ou nos filtros', async (t) => {
  const db = fixture(t);
  const data = await collection(db, new URLSearchParams());
  assert.deepEqual(
    data.items.map((p) => p.id),
    ['a'],
  );
  assert.equal(data.total, 1);
  assert.deepEqual(data.colors, ['branca', 'preta']);
  assert.equal(data.items[0].cover, 'img');
  assert.deepEqual((await product(db, 'a')).images, ['img']);
  assert.equal(await product(db, 'b'), null);
  assert.equal(await product(db, 'c'), null);
  assert.deepEqual(
    (await choices(db, [id, other, 'v5'])).map((v) => v.id),
    [id],
  );
});
test('a combinação de cor e tamanho precisa existir e ter saldo', async (t) => {
  const db = fixture(t);
  const query = async (q) => (await collection(db, new URLSearchParams(q))).total;
  assert.equal(await query('q=anjo&cor=preta&tamanho=G'), 0);
  assert.equal(await query('q=anjo&cor=branca&tamanho=G'), 1);
  assert.equal(await query('cor=preta&tamanho=M'), 1);
  assert.equal(await query('q=privada'), 0);
  assert.equal(await query("q=' OR 1=1 --"), 0);
});


test('ofertas e destaques exibem apenas produtos ativos e aplicam o preço promocional na sacola', async (t) => {
  const db = fixture(t, true);
  for (const section of ['ofertas', 'destaques']) {
    const result = await collection(db, new URLSearchParams({ vitrine: section }));
    assert.deepEqual(result.items.map((item) => item.id), ['a']);
    assert.equal(result.items[0].compare_at_cents, 6990);
  }
  assert.equal((await product(db, 'a')).price_cents, 4990);
  const bag = parseBag(id + '_2');
  assert.equal(reconcile(bag, await choices(db, [id])).subtotal, 9980);
});


test('a ordem da loja prioriza posições e permite ordenar por data ou preço', async (t) => {
  const db = fixture(t, true, `
    INSERT INTO products(id,name,status,price_cents,created_at,collection_position) VALUES
      ('manual','Primeira','published',9990,'2020-01-01',1),
      ('recent','Nova','published',1990,'2099-01-01',NULL);
    INSERT INTO storefront_highlights(id,title,product_id,position) VALUES ('linked','Produto', 'manual',0);
    UPDATE storefront_highlights SET position=2 WHERE id='ha';
    UPDATE storefront_highlights SET position=3 WHERE id='hb';
    INSERT INTO storefront_highlights(id,title,image_id,position) VALUES ('campaign','Campanha','img',1);
  `);
  const ids = async query => (await collection(db, new URLSearchParams(query))).items.map(item => item.id);
  assert.deepEqual(await ids(''), ['manual', 'recent', 'a']);
  assert.deepEqual(await ids('ordem=recentes'), ['recent', 'a', 'manual']);
  assert.deepEqual(await ids('ordem=menor'), ['recent', 'a', 'manual']);
  assert.deepEqual(await ids('ordem=maior'), ['manual', 'a', 'recent']);
  // Destaque com imagem vira banner (com link ao produto publicado); só com produto vira cartão.
  const { hero, cards } = await showcaseHighlights(db);
  assert.deepEqual(cards.map(card => card.product.id), ['manual']);
  assert.deepEqual(hero.map(slide => [slide.title, slide.image, slide.product]),
    [['Campanha', 'img', null], ['Anjo', 'img', 'a'], ['Privada', 'img', null]]);
});


test('a ordem manual afeta a vitrine e rejeita uma lista desatualizada sem sobrescrever posições', async (t) => {
  const db = fixture(t, false, `
    INSERT INTO categories(id,name,slug,is_featured) VALUES
      ('one','Primeira','primeira',1),('two','Segunda','segunda',0);
    UPDATE products SET category_id='one' WHERE id='a';
    INSERT INTO products(id,name,status,price_cents,category_id) VALUES ('d','Nova','published',1990,'two');
  `);
  const save = async (group, before, after) => {
    const form = new FormData();
    form.set('previous_order', JSON.stringify(before));
    form.set('item_order', JSON.stringify(after));
    return saveOrder(db, group, form);
  };
  const categoryIds = () => usedCategories(db).then(rows => rows.map(item => item.id));
  const productIds = async sort => (await collection(db, new URLSearchParams(sort))).items.map(item => item.id);

  const categories = (await orderItems(db, 'categories')).map(item => item.id);
  assert.deepEqual(categories, ['one','two']);
  await save('categories', categories, ['two','one']);
  assert.deepEqual(await categoryIds(), ['two','one']);
  await assert.rejects(save('categories', categories, ['one','two']), /mudou/);
  await assert.rejects(save('categories', ['two','one'], ['two','inexistente']), /mudou/);
  assert.deepEqual(await categoryIds(), ['two','one']);

  const products = (await orderItems(db, 'products')).map(item => item.id);
  await save('products', products, ['a','d','b','c']);
  assert.deepEqual(await productIds(''), ['a','d']);
  assert.deepEqual(await productIds('ordem=menor'), ['d','a']);
});


test('a ordem dos destaques muda a sequência do carrossel', async (t) => {
  const db = fixture(t, false, `
    INSERT INTO storefront_highlights(id,title,image_id,position) VALUES
      ('a1','Campanha 1','img',0),('a2','Campanha 2','img',0);
  `);
  const items = await orderItems(db, 'highlights');
  assert.deepEqual(items.map(item => item.name), ['Campanha 2', 'Campanha 1']);
  const form = new FormData();
  form.set('previous_order', JSON.stringify(['a2','a1']));
  form.set('item_order', JSON.stringify(['a1','a2']));
  await saveOrder(db, 'highlights', form);
  assert.deepEqual((await showcaseHighlights(db)).hero.map(item => item.title), ['Campanha 1','Campanha 2']);
});


test('subcategorias mantêm a ordem dentro da categoria principal e seus produtos aparecem no filtro da categoria', async (t) => {
  const db = fixture(t, false, `
    INSERT INTO categories(id,name,slug,is_featured) VALUES ('root','Camisetas','camisetas',0);
    INSERT INTO categories(id,name,slug,is_featured,parent_id) VALUES
      ('a1','A','a',1,'root'),('a2','B','b',0,'root');
    UPDATE products SET category_id='a2' WHERE id='a';
  `);
  const form = new FormData();
  form.set('previous_order', JSON.stringify(['a1','a2']));
  form.set('item_order', JSON.stringify(['a2','a1']));
  await saveOrder(db, 'categories', form, 'root');
  assert.deepEqual((await usedCategories(db, true)).map(row => row.id), ['root','a2','a1']);
  assert.deepEqual((await collection(db, new URLSearchParams('categoria=camisetas'))).items.map(row => row.id), ['a']);
  assert.deepEqual((await collection(db, new URLSearchParams('categoria=b'))).items.map(row => row.id), ['a']);
  assert.equal((await collection(db, new URLSearchParams('categoria=a'))).total, 0);
  await assert.rejects(saveOrder(db, 'categories', form), /mudou/);

  const edit = new FormData();
  edit.set('type', 'categories');
  edit.set('term_id', 'root');
  edit.set('name', 'Camisetas');
  edit.set('parent_id', 'a2');
  await assert.rejects(saveTerm(db, edit), /categoria principal válida/);
});

test('a sacola guarda a observação com acentos e símbolos', async () => {
  const { lineKey, splitLine, cleanNote } = await import('../src/modules/shop/cart.ts');
  const bag = new Map([[lineKey(id, 'Embrulhar p/ presente_2 ♥'), 1], [id, 2], [lineKey(id, 'Mãe'), 1]]);
  const encoded = encodeBag(bag);
  assert.doesNotMatch(encoded, /[\s;,]/);
  assert.deepEqual(parseBag(encoded), bag);
  assert.deepEqual(splitLine(lineKey(id, 'Ana')), { id, text: 'Ana' });
  assert.equal(cleanNote('  Ana\n\tMaria  '), 'Ana Maria');
  for (const value of [id + '_1_xyz', id + '_1_t', id + '_1_t!!', id + '_1_tQQ_extra'])
    assert.equal(parseBag(value).size, 0, value);
});

test('linhas com observações diferentes dividem o saldo da mesma variação', async () => {
  const { lineKey } = await import('../src/modules/shop/cart.ts');
  const bag = new Map();
  assert.equal(change(bag, lineKey(id, 'Ana'), 'add', '2', 3), 'add');
  assert.equal(change(bag, lineKey(id, 'Bia'), 'add', '2', 3), 'stock');
  assert.equal(change(bag, lineKey(id, 'Bia'), 'add', '1', 3), 'add');
  assert.equal(change(bag, lineKey(id, 'Ana'), 'set', '3', 3), 'stock');
  assert.equal(change(bag, lineKey(id, 'Bia'), 'remove', '', 0), 'remove');
  assert.equal(bag.size, 1);
});

test('a sacola leva a observação aos itens e respeita o limite do cookie', async () => {
  const { lineKey, maxBagLength } = await import('../src/modules/shop/cart.ts');
  const base = { id, product_id: 'a', name: 'Anel', cover: null, price_cents: 100, color: 'prata', size: '14', stock: 2 };
  const result = reconcile(new Map([[lineKey(id, 'Ana'), 1], [id, 5]]), [base]);
  assert.deepEqual(result.items.map(item => [item.note, item.quantity]), [['Ana', 1], ['', 1]]);
  assert.equal(result.adjusted, true);

  const full = new Map();
  let answer = 'add';
  for (let i = 0; answer === 'add' && i < 60; i++) answer = change(full, lineKey(id, 'x'.repeat(100) + i), 'add', '1', 999);
  assert.equal(answer, 'limit');
  assert.ok(encodeBag(full).length <= maxBagLength);
});
