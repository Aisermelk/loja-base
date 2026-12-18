import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { supportVerifier, identify, session, acceptsRequest, unix } from '../src/modules/admin/auth.ts';
import { createAccess, revokeAccess, expiryFrom, maxAccesses } from '../src/modules/admin/access.ts';
import { detectImage } from '../src/modules/admin/media.ts';
import { saveProductWithImages } from '../src/modules/admin/product-images.ts';
import { encryptSetting, decryptSetting } from '../src/modules/admin/integrations.ts';
import { parseSettings } from '../src/modules/admin/settings.ts';

function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const migrate = (file) =>
    db.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'));
  migrate('0001_catalog.sql');
  db.exec("INSERT INTO products(id,name,price_cents) VALUES('p','Camiseta',6990)");
  db.exec("INSERT INTO variants VALUES('v','p','A-M','preta','M',4)");
  migrate('0002_admin.sql');
  return db;
}

test('a migração preserva produtos e bloqueia edições antigas', (t) => {
  const db = setup(t);
  assert.equal(db.prepare('SELECT price_cents FROM products').get().price_cents, 6990);
  db.exec('UPDATE products SET revision=1, price_cents=7990');
  assert.throws(() => db.exec('UPDATE products SET revision=1, price_cents=8990'), /stale_product/);
  assert.equal(db.prepare('SELECT price_cents FROM products').get().price_cents, 7990);
});

test('movimentos são atômicos, sem saídas acima do saldo ou reenvio duplicado', (t) => {
  const db = setup(t);
  const move = db.prepare(
    "INSERT INTO stock_movements(request_id,variant_id,delta,reason) VALUES(?,'v',?,'Teste')",
  );
  move.run('a', 2);
  move.run('b', -5);
  assert.throws(() => move.run('b', -1), /UNIQUE/);
  assert.throws(() => move.run('c', -2), /CHECK/);
  assert.equal(db.prepare('SELECT stock FROM variants').get().stock, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM stock_movements').get().n, 2);
});

function d1Of(db) {
  return {
    prepare(sql) {
      const stmt = db.prepare(sql);
      let args = [];
      return {
        bind(...params) { args = params; return this; },
        async first(key) { const row = stmt.get(...args); return key ? row?.[key] : (row ?? null); },
        async all() { return { results: stmt.all(...args) }; },
        async run() { return { meta: stmt.run(...args) }; },
      };
    },
    async batch(queries) { const out = []; for (const q of queries) out.push(await q.run()); return out; },
  };
}
function cookieJar() {
  const jar = new Map();
  return {
    jar,
    get: (name) => (jar.has(name) ? { value: jar.get(name) } : undefined),
    set: (name, value) => jar.set(name, value),
    delete: (name) => jar.delete(name),
  };
}
const fields = (o) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

test('acesso fechado sem chave geral e verificação de e-mail mais chave', async (t) => {
  assert.equal(supportVerifier({}), null);
  assert.equal(supportVerifier({ ADMIN_VERIFIER: 'errado' }), null);
  const db = setup(t);
  db.exec(readFileSync(new URL('../migrations/0027_admin_access.sql', import.meta.url), 'utf8'));
  const d1 = d1Of(db);
  const key = randomBytes(32).toString('base64url');
  const support = createHash('sha256').update('admin@example.test\0' + key).digest('hex');
  assert.equal((await identify(d1, support, 'Admin@example.test', key))?.role, 'support');
  assert.equal(await identify(d1, support, 'outro@example.test', key), null);
  assert.equal(await identify(d1, support, 'admin@example.test', 'senha-curta'), null);
});

test('gerador cria acesso da cliente com prazo, e revogar encerra a sessão na hora', async (t) => {
  const db = setup(t);
  db.exec(readFileSync(new URL('../migrations/0027_admin_access.sql', import.meta.url), 'utf8'));
  const d1 = d1Of(db);
  const url = new URL('https://loja.example.test/admin/');
  const supportKey = randomBytes(32).toString('base64url');
  const support = createHash('sha256').update('eu@example.test\0' + supportKey).digest('hex');

  const made = await createAccess(d1, fields({ label: 'Maria', email: 'Maria@Example.test', days: '30' }));
  assert.match(made.key, /^[\w-]{43}$/);
  assert.equal(made.email, 'maria@example.test');
  const row = db.prepare('SELECT * FROM admin_access').get();
  assert.ok(!JSON.stringify(row).includes(made.key), 'a chave nunca é salva');
  assert.ok(row.expires > unix() + 29 * 86400);

  const who = await identify(d1, support, 'maria@example.test', made.key);
  assert.equal(who?.role, 'client');
  assert.ok(db.prepare('SELECT last_used FROM admin_access').get().last_used);
  const cookies = cookieJar();
  await session(d1, cookies, url, support).start(who.credential);
  assert.equal(await session(d1, cookies, url, support).role(), 'client');

  // A chave geral continua separada e com papel próprio.
  const mine = cookieJar();
  await session(d1, mine, url, support).start((await identify(d1, support, 'eu@example.test', supportKey)).credential);
  assert.equal(await session(d1, mine, url, support).role(), 'support');

  // Vencido: login e sessão param de valer.
  db.exec('UPDATE admin_access SET expires=1');
  assert.equal(await identify(d1, support, 'maria@example.test', made.key), null);
  assert.equal(await session(d1, cookies, url, support).role(), null);

  db.exec('UPDATE admin_access SET expires=NULL');
  assert.equal(await session(d1, cookies, url, support).role(), 'client');
  await revokeAccess(d1, row.id);
  assert.equal(await session(d1, cookies, url, support).role(), null);
  assert.equal(await identify(d1, support, 'maria@example.test', made.key), null);
  assert.equal(await session(d1, mine, url, support).role(), 'support');

  // Trocar a chave geral derruba só as sessões dela.
  const other = createHash('sha256').update('eu@example.test\0' + randomBytes(32).toString('base64url')).digest('hex');
  assert.equal(await session(d1, mine, url, other).role(), null);
});

test('validade do acesso e limite de acessos', async (t) => {
  assert.equal(expiryFrom(fields({ days: '0' })), null);
  assert.equal(expiryFrom(fields({ days: '7' }), 1000), 1000 + 7 * 86400);
  assert.equal(expiryFrom(fields({ days: 'date', until: '2030-01-31' }), 0), Date.parse('2030-01-31T23:59:59-03:00') / 1000);
  assert.throws(() => expiryFrom(fields({ days: 'date', until: '2001-01-01' })), /futura/);
  assert.throws(() => expiryFrom(fields({ days: '-3' })), /inválida/);
  const db = setup(t);
  db.exec(readFileSync(new URL('../migrations/0027_admin_access.sql', import.meta.url), 'utf8'));
  const d1 = d1Of(db);
  await assert.rejects(createAccess(d1, fields({ email: 'nao-e-email' })), /e-mail/);
  for (let i = 0; i < maxAccesses; i++) await createAccess(d1, fields({ email: `c${i}@example.test` }));
  await assert.rejects(createAccess(d1, fields({ email: 'extra@example.test' })), /Limite/);
});

test('envios exigem a mesma origem e HTTPS fora do ambiente local', () => {
  const u = new URL('https://example.test/admin/');
  const req = (origin) => new Request(u, { method: 'POST', headers: { origin } });
  assert.ok(acceptsRequest(u, req(u.origin)));
  assert.ok(!acceptsRequest(u, req('https://outro.example.test')));
  assert.ok(!acceptsRequest(u, new Request(u, { method: 'POST' })));
  assert.ok(!acceptsRequest(new URL('http://example.test'), new Request(u)));
});

test('rejeita SVG e reconhece o cabeçalho da logo PNG', () => {
  assert.equal(detectImage(new TextEncoder().encode('<svg><script>alert(1)</script></svg>')), null);
  assert.equal(
    detectImage(readFileSync(new URL('../tests/fixtures/foto.png', import.meta.url))),
    'image/png',
  );
});

test('valida o limite de estoque e o nome de usuário do Instagram', () => {
  const f = new FormData();
  for (const [k, v] of Object.entries({
    name: 'Loja',
    slogan: 'Frase',
    instagram: '@loja',
    low_stock: '2',
  }))
    f.set(k, v);
  assert.equal(parseSettings(f).instagram, 'loja');
  f.set('low_stock', '-1');
  assert.throws(() => parseSettings(f));
  f.set('low_stock', '0');
  f.set('instagram', 'https://example.test');
  assert.throws(() => parseSettings(f));
});


test('salva capa com campos de galeria em branco enviados pelo navegador', async () => {
  const files = [];
  const form = new FormData();
  for (const [name, value] of Object.entries({
    name: 'Camiseta', price: '69,90', status: 'draft', sku: 'A-M',
    color: 'Preta', size: 'M', stock: '0', variant_id: '',
  })) form.set(name, value);
  const png = readFileSync(new URL('../tests/fixtures/foto.png', import.meta.url));
  form.set('cover_upload', new File([png], 'capa.png', { type: 'image/png' }));
  form.append('gallery_upload', '');
  form.append('gallery_upload', new File([], 'blob', { type: 'application/octet-stream' }));
  await saveProductWithImages({
    MEDIA: { put: async (key) => files.push(key) },
    DB: {
      prepare: (sql) => ({ bind: (...params) => ({ sql, params }) }),
      batch: async (statements) => {
        const [media, product] = statements;
        assert.match(media.sql, /INSERT INTO media/);
        assert.match(product.sql, /INSERT INTO products/);
        assert.equal(product.params[4], media.params[0]);
      },
    },
  }, form);
  assert.equal(files.length, 1);
});

test('exclusão protege a última foto de todos os produtos e promove a próxima capa', (t) => {
  const db = setup(t);
  for (const filename of ['0003_gallery.sql', '0008_media_deletions.sql'])
    db.exec(readFileSync(new URL('../migrations/' + filename, import.meta.url), 'utf8'));
  db.exec(`
    INSERT INTO media (id,name,mime,bytes) VALUES
      ('a','capa.png','image/png',1),('b','frente.png','image/png',1),('c','costas.png','image/png',1);
    UPDATE products SET cover_id='a' WHERE id='p';
    INSERT INTO product_images VALUES ('p','b',0),('p','c',1);
    INSERT INTO products (id,name,price_cents,cover_id) VALUES ('q','Outro',6990,'a');
  `);
  assert.throws(() => db.exec("DELETE FROM media WHERE id='a'"), /media_last_photo/);
  assert.equal(db.prepare("SELECT cover_id FROM products WHERE id='p'").get().cover_id, 'a');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM media_deletions').get().n, 0);

  db.exec("INSERT INTO product_images VALUES ('q','b',0); DELETE FROM media WHERE id='a'");
  assert.deepEqual(db.prepare('SELECT cover_id FROM products ORDER BY id').all().map(row => row.cover_id), ['b', 'b']);
  assert.deepEqual(db.prepare('SELECT media_id FROM product_images').all().map(row => row.media_id), ['c']);
  assert.ok(db.prepare('SELECT revision FROM products').all().every(row => row.revision === 1));
  assert.equal(db.prepare('SELECT id FROM media_deletions').get().id, 'a');
  assert.throws(() => db.exec("DELETE FROM media WHERE id='b'"), /media_last_photo/);

  db.exec("DELETE FROM media WHERE id='c'");
  assert.equal(db.prepare('SELECT COUNT(*) n FROM product_images').get().n, 0);
  assert.equal(db.prepare("SELECT revision FROM products WHERE id='p'").get().revision, 2);
});

test('cadastro exige uma foto mesmo no rascunho', async () => {
  const form = new FormData();
  for (const [name, value] of Object.entries({
    name: 'Camiseta', price: '69,90', status: 'draft', sku: 'A-M',
    color: 'Preta', size: 'M', stock: '0', variant_id: '',
  })) form.set(name, value);
  await assert.rejects(saveProductWithImages({}, form), /pelo menos uma foto/);
});

test('bloqueia nove fotos por produto antes de enviar os arquivos', async () => {
  const form = new FormData();
  for (let i = 0; i < 9; i++)
    form.append('image_upload', new File(['foto'], `${i}.jpg`, { type: 'image/jpeg' }));
  await assert.rejects(saveProductWithImages({}, form), /até oito fotos, incluindo a capa/);
});


test('credenciais criptografadas variam a cada gravação e são vinculadas ao campo', async () => {
  const config = { INTEGRATION_ENCRYPTION_KEY: 'd'.repeat(64) };
  const first = await encryptSetting(config, 'infinitepay_key', 'chave-de-teste');
  const second = await encryptSetting(config, 'infinitepay_key', 'chave-de-teste');
  assert.notEqual(first, second);
  assert.equal(first.includes('chave-de-teste'), false);
  assert.equal(await decryptSetting(config, 'infinitepay_key', first), 'chave-de-teste');
  assert.equal(await decryptSetting(config, 'shipping_token', first), undefined);
});

test('Contatos opcionais aceitam links dos canais e normalizam o WhatsApp', () => {
  const form = new FormData();
  for (const [field, value] of Object.entries({
    name: 'Minha loja', slogan: 'Minha coleção', low_stock: '3',
    email: 'loja+contato@example.com', whatsapp: '(61) 99999-9999',
    shopee: 'https://br.shp.ee/loja', youtube: 'https://www.youtube.com/@loja',
  })) form.set(field, value);
  const settings = parseSettings(form);
  assert.equal(settings.instagram, '');
  assert.equal(settings.details.whatsapp, '5561999999999');
  assert.equal(settings.details.shopee, 'https://br.shp.ee/loja');
  form.set('youtube', 'https://www.youtube.com.example.com/@loja');
  assert.throws(() => parseSettings(form), /link HTTPS/);
  form.set('youtube', 'javascript:alert(1)');
  assert.throws(() => parseSettings(form), /link HTTPS/);
});

function memoryBucket() {
  const objects = new Map();
  return {
    objects,
    put: async (key, data, options) => { objects.set(key, { data, type: options?.httpMetadata?.contentType }); },
    delete: async (keys) => { for (const key of [keys].flat()) objects.delete(key); },
  };
}

test('guarda a miniatura enviada pelo navegador ao lado da foto', async () => {
  const { stageImage, photoKey, thumbKey } = await import('../src/modules/admin/media.ts');
  const png = readFileSync(new URL('./fixtures/foto.png', import.meta.url));
  const bucket = memoryBucket();
  const image = await stageImage(bucket,
    new File([png], 'foto.png', { type: 'image/png' }), new File([png], 'mini.png', { type: 'image/png' }));
  assert.equal(bucket.objects.get(photoKey(image.id)).type, 'image/png');
  assert.equal(bucket.objects.get(thumbKey(image.id)).type, 'image/png');

  const plain = await stageImage(bucket, new File([png], 'foto.png', { type: 'image/png' }),
    new File(['<svg/>'], 'mini.png', { type: 'image/png' }));
  assert.ok(bucket.objects.has(photoKey(plain.id)));
  assert.equal(bucket.objects.has(thumbKey(plain.id)), false, 'miniatura inválida é ignorada');
});

test('só usa miniaturas quando a quantidade bate com a das fotos', async () => {
  const { uploadsWithThumbs } = await import('../src/modules/admin/media.ts');
  const png = readFileSync(new URL('./fixtures/foto.png', import.meta.url));
  const file = (name) => new File([png], name, { type: 'image/png' });
  const form = new FormData();
  form.append('image', file('a.png'));
  form.append('image', file('b.png'));
  form.append('image__thumb', file('a-mini.png'));
  assert.deepEqual(uploadsWithThumbs(form, 'image').map(item => item.thumb), [null, null]);
  form.append('image__thumb', file('b-mini.png'));
  assert.deepEqual(uploadsWithThumbs(form, 'image').map(item => item.thumb.name), ['a-mini.png', 'b-mini.png']);
});

test('envia várias imagens para a biblioteca de uma vez e desfaz tudo se o banco falhar', async () => {
  const { upload, maxLibraryUploads } = await import('../src/modules/admin/media.ts');
  const png = readFileSync(new URL('./fixtures/foto.png', import.meta.url));
  const form = new FormData();
  for (const name of ['a.png', 'b.png', 'c.png']) form.append('image', new File([png], name, { type: 'image/png' }));
  const bucket = memoryBucket();
  let inserted = 0;
  const db = {
    prepare: (sql) => ({ bind: () => ({ sql, first: async () => null }) }),
    batch: async (statements) => { inserted = statements.length; },
  };
  assert.equal(await upload({ MEDIA: bucket, DB: db }, form), 3);
  assert.equal(inserted, 3);
  assert.equal(bucket.objects.size, 3);

  const failing = memoryBucket();
  await assert.rejects(upload({ MEDIA: failing, DB: { ...db, batch: async () => { throw new Error('D1'); } } }, form), /D1/);
  assert.equal(failing.objects.size, 0);

  const many = new FormData();
  for (let i = 0; i <= maxLibraryUploads; i++) many.append('image', new File([png], i + '.png', { type: 'image/png' }));
  await assert.rejects(upload({ MEDIA: memoryBucket(), DB: db }, many), /até 12 imagens/);
});

test('duplicar produto gera rascunho com as fotos e sem SKU nem estoque', async () => {
  const { duplicateForm } = await import('../src/modules/admin/duplicate.ts');
  const { readDraft } = await import('../src/modules/catalog/input.ts');
  const product = {
    id: 'p', name: 'Anel Solitário', description: 'Prata 925', seo_title: 'x', seo_description: 'y', status: 'published',
    price_cents: 8990, compare_at_cents: 12990, category_id: 'c', video_id: 'v', revision: 4, collection_position: 3,
    shopee_url: null, cover_id: 'capa', units: 9, variants: 2,
  };
  const variants = [{ color: 'Prata', size: '14', sku: 'AN-14', stock: 4 }, { color: 'Ouro', size: '16', sku: 'AN-16', stock: 5 }];
  const form = duplicateForm(product, variants, ['frente', 'capa'], ['t1']);
  assert.equal(form.get('name'), 'Cópia de Anel Solitário');
  assert.equal(form.get('status'), 'draft');
  assert.equal(form.get('price'), '129,90');
  assert.equal(form.get('promotion_price'), '89,90');
  assert.equal(form.get('cover'), 'capa');
  assert.deepEqual(form.getAll('gallery'), ['capa', 'frente']);
  assert.deepEqual(form.getAll('sku'), ['', '']);
  assert.deepEqual(form.getAll('stock'), ['0', '0']);
  assert.deepEqual(form.getAll('color'), ['Prata', 'Ouro']);
  assert.deepEqual(form.getAll('tag'), ['t1']);
  assert.equal(form.get('revision'), '0');
  form.set('sku', 'AN-14-B');
  assert.ok(readDraft);
});
