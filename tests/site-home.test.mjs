import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixtures/db.mjs';
import { defaultSite, demoLink, readSite, saveSite, siteHome } from '../src/modules/shop/site-home.ts';

const form = values => { const f = new FormData(); for (const [k, v] of Object.entries(values)) f.set(k, v); return f; };

test('página inicial como site começa desligada', async t => {
  const { db } = fixture(t);
  assert.deepEqual(await siteHome(db), defaultSite);
  assert.equal(defaultSite.enabled, false);
  assert.deepEqual(readSite('{quebrado'), defaultSite);
});

test('salva os textos, os serviços e liga pelo switch sem perder os textos', async t => {
  const { db } = fixture(t);
  await saveSite(db, form({ action: 'site_texts', title: 'Sua loja online pronta para vender.', text: 'A EZER cria a sua loja.',
    cta: 'Quero minha loja', cta_link: '/#contato', secondary: 'Ver modelos', models_title: 'Modelos',
    service_title_0: 'Loja completa', service_text_0: 'Com a sua marca.', service_title_2: 'Google', service_text_2: '' }));
  await saveSite(db, form({ action: 'site_toggle', enabled: '1' }));
  const site = await siteHome(db);
  assert.equal(site.enabled, true);
  assert.equal(site.title, 'Sua loja online pronta para vender.');
  assert.deepEqual(site.services, [{ title: 'Loja completa', text: 'Com a sua marca.' }, { title: 'Google', text: '' }]);
  assert.equal(site.modelsTitle, 'Modelos');
});

test('recusa título vazio, link inseguro e serviço sem título', async t => {
  const { db } = fixture(t);
  await assert.rejects(saveSite(db, form({ action: 'site_texts', title: '' })), /título/);
  await assert.rejects(saveSite(db, form({ action: 'site_texts', title: 'Oi', cta_link: 'javascript:alert(1)' })), /link/);
  await assert.rejects(saveSite(db, form({ action: 'site_texts', title: 'Oi', service_text_1: 'texto' })), /serviço 2/);
});

test('link de demonstração só https', () => {
  assert.equal(demoLink(''), null);
  assert.equal(demoLink('https://loja-modelos.example/?modelo=moda'), 'https://loja-modelos.example/?modelo=moda');
  assert.throws(() => demoLink('http://inseguro.example'), /https/);
});
