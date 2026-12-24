import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, form } from './fixtures/db.mjs';
import { readContent, richText, specsOf } from '../src/modules/catalog/content.ts';
import { saveProductWithImages } from '../src/modules/admin/product-images.ts';
import { duplicateForm } from '../src/modules/admin/duplicate.ts';
import { product } from '../src/modules/shop/catalog.ts';

const photo = '22222222-2222-4222-8222-222222222222';

test('conteúdo do produto: validação dos campos e da ficha técnica', () => {
  assert.throws(() => readContent(form({ summary: 'x'.repeat(201) })), /descrição curta/);
  assert.throws(() => readContent(form({ spec_name: ['Banho'], spec_value: [''] })), /nome e o valor/);
  assert.throws(() => readContent(form({ weight_g: '0' })), /peso/);
  assert.throws(() => readContent(form({ height_cm: '2,5' })), /altura/);
  const content = readContent(form({ summary: '  Colar   delicado ', spec_name: ['Banho', '', 'Pedra'], spec_value: ['Ouro 18k', '', 'Zircônia'], weight_g: '120' }));
  assert.equal(content.summary, 'Colar delicado');
  assert.deepEqual(specsOf(content.specs), [['Banho', 'Ouro 18k'], ['Pedra', 'Zircônia']]);
  assert.equal(content.weight_g, 120);
  assert.equal(content.length_cm, null);
  assert.equal(readContent(form({})).specs, null);
});

test('descrição longa: parágrafos, subtítulo, lista, negrito e HTML escapado', () => {
  assert.equal(richText('## Detalhes\nPeça **leve**\nfeita à mão\n\n- Prata 925\n- Banho <b>ouro</b>\nFim'),
    '<h3>Detalhes</h3><p>Peça <strong>leve</strong><br>feita à mão</p><ul><li>Prata 925</li><li>Banho &lt;b&gt;ouro&lt;/b&gt;</li></ul><p>Fim</p>');
  assert.equal(richText(''), '');
});

test('produto salva o conteúdo novo, a loja mostra o texto de trocas padrão e a cópia leva tudo', async t => {
  const { db, sqlite } = fixture(t);
  sqlite.exec(`INSERT INTO media(id,name,mime,bytes) VALUES('${photo}','foto.webp','image/webp',10)`);
  const values = {
    name: 'Colar Lua', price: '189,90', status: 'published', sku: 'LUA-1', color: 'Dourado', size: 'Único', stock: '3', variant_id: '',
    cover: photo, material: 'Prata 925', summary: 'Colar banhado a ouro 18k.', description: '## Sobre\nFeito à mão.',
    spec_name: ['Banho', 'Pedra'], spec_value: ['Ouro 18k', 'Zircônia'], sizes: 'Corrente de 45 cm', sizes_image_id: photo,
    care: 'Evite perfume.', returns: '', weight_g: '80', length_cm: '12', width_cm: '9', height_cm: '3',
  };
  await assert.rejects(saveProductWithImages({ DB: db }, form({ ...values, sizes_image_id: '33333333-3333-4333-8333-333333333333' })), /imagem de medidas/);
  await saveProductWithImages({ DB: db }, form(values));
  const saved = sqlite.prepare("SELECT * FROM products WHERE name='Colar Lua'").get();
  assert.deepEqual([saved.summary, saved.specs, saved.weight_g, saved.height_cm, saved.returns],
    ['Colar banhado a ouro 18k.', '[["Banho","Ouro 18k"],["Pedra","Zircônia"]]', 80, 3, '']);

  sqlite.exec("INSERT INTO integration_settings(name,value) VALUES('product_returns','Troca em 7 dias.')");
  const page = await product(db, saved.id);
  assert.equal(page.returns, 'Troca em 7 dias.');
  assert.equal(page.sizes_image_id, photo);
  sqlite.prepare("UPDATE products SET returns='Garantia de 1 ano.' WHERE id=?").run(saved.id);
  assert.equal((await product(db, saved.id)).returns, 'Garantia de 1 ano.');

  const copy = duplicateForm({ ...saved, units: 3, variants: 1 }, [], [], []);
  assert.equal(copy.get('summary'), 'Colar banhado a ouro 18k.');
  assert.deepEqual(copy.getAll('spec_value'), ['Ouro 18k', 'Zircônia']);
  assert.equal(copy.get('weight_g'), '80');
  assert.equal(copy.get('material'), 'Prata 925');
});
