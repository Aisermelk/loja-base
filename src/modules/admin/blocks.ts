import { CatalogError } from '../catalog/input.ts';
import { benefitIcons, benefitOrder, emptyAbout, rangeOrder, readHome, type About, type Benefit, type HomeOptions, type PriceRange } from '../shop/blocks.ts';
import { noticeLink } from './notices.ts';
import { deleteImage, discardStagedImages, insertImage, stageImage, thumbSuffix } from './media.ts';
import { value } from './settings.ts';
import { discardStagedVideo, videoChange } from './product-video.ts';
import { extraActions, saveExtraBlocks } from './extra-blocks.ts';
import { saveSiteBlocks, siteActions } from './site-blocks.ts';

/** Foto opcional de um bloco: envio novo (vai para a Biblioteca) ou escolha da Biblioteca. */
async function pickImage(env: Env, form: FormData) {
  const upload = form.get('image_upload');
  if (upload && typeof upload !== 'string' && upload.size) {
    const staged = await stageImage(env.MEDIA, upload, form.get('image_upload' + thumbSuffix));
    try { await insertImage(env.DB, staged).run(); }
    catch (error) { await discardStagedImages(env, [staged]); throw error; }
    return { id: staged.id, fresh: true };
  }
  const chosen = value(form, 'image_id') || null;
  if (chosen && !await env.DB.prepare('SELECT 1 FROM media WHERE id=?').bind(chosen).first())
    throw new CatalogError('Selecione uma imagem válida da Biblioteca.');
  return { id: chosen, fresh: false };
}

async function withImage(env: Env, form: FormData, save: (image: string | null) => Promise<void>) {
  const image = await pickImage(env, form);
  try { await save(image.id); }
  catch (error) {
    if (image.fresh && image.id) await deleteImage(env, image.id).catch(() => undefined);
    throw error;
  }
}

async function homeOptions(db: D1Database) {
  return readHome((await db.prepare("SELECT value FROM integration_settings WHERE name='home_blocks'").first<{ value: string }>())?.value);
}
async function storeHome(db: D1Database, options: HomeOptions) {
  await db.prepare(`INSERT INTO integration_settings(name,value) VALUES('home_blocks',?)
    ON CONFLICT(name) DO UPDATE SET value=excluded.value`).bind(JSON.stringify(options)).run();
}
const reais = (raw: string) => {
  const clean = raw.replace(/\./g, '').replace(',', '.').trim();
  if (!clean) return null;
  const number = Number(clean);
  if (!Number.isFinite(number) || number < 0 || number > 999999) throw new CatalogError('Informe valores em reais, como 500 ou 1.000.');
  return Math.round(number * 100);
};
const changed = (result: D1Result, label: string) => { if (!result.meta.changes) throw new CatalogError(label + ' indisponível.'); };
const next = (table: string) => `(SELECT min(9999, coalesce(max(position), 0) + 1) FROM ${table})`;

export async function saveBlocks(env: Env, form: FormData) {
  const db = env.DB;
  const action = String(form.get('action') ?? '');
  const id = value(form, 'id');
  if (extraActions.test(action)) return saveExtraBlocks(db, form, action);
  if (siteActions.test(action)) return saveSiteBlocks(db, form, action, save => withImage(env, form, save));

  if (action === 'newsletter_toggle' || action === 'newsletter') {
    const options = await homeOptions(db);
    if (action === 'newsletter_toggle') return storeHome(db, { ...options, newsletter: form.get('enabled') === '1' });
    const title = value(form, 'title'), text = value(form, 'text');
    if (!title || title.length > 60 || text.length > 160) throw new CatalogError('Título até 60 e frase até 160 caracteres.');
    return storeHome(db, { ...options, newsletterTitle: title, newsletterText: text });
  }
  if (action === 'benefits_style')
    return storeHome(db, { ...await homeOptions(db), benefitsStyle: value(form, 'style') === 'cards' ? 'cards' : 'strip' });
  if (action === 'ranges_title') {
    const title = value(form, 'title');
    if (!title || title.length > 60) throw new CatalogError('Informe um título de até 60 caracteres.');
    return storeHome(db, { ...await homeOptions(db), rangesTitle: title });
  }

  if (action.startsWith('benefit')) {
    if (action === 'benefit_delete') return changed(await db.prepare('DELETE FROM store_benefits WHERE id=?').bind(id).run(), 'Vantagem');
    if (action === 'benefit_toggle')
      return changed(await db.prepare('UPDATE store_benefits SET active=? WHERE id=?').bind(Number(form.get('active') === '1'), id).run(), 'Vantagem');
    const icon = value(form, 'icon'), title = value(form, 'title'), text = value(form, 'text');
    if (!Object.hasOwn(benefitIcons, icon)) throw new CatalogError('Escolha um ícone.');
    if (!title || title.length > 60 || text.length > 160) throw new CatalogError('Título até 60 e frase até 160 caracteres.');
    return changed(id
      ? await db.prepare('UPDATE store_benefits SET icon=?,title=?,text=? WHERE id=?').bind(icon, title, text, id).run()
      : await db.prepare(`INSERT INTO store_benefits(id,icon,title,text,position) VALUES(?,?,?,?,${next('store_benefits')})`)
        .bind(crypto.randomUUID(), icon, title, text).run(), 'Vantagem');
  }

  if (action.startsWith('range')) {
    if (action === 'range_delete') return changed(await db.prepare('DELETE FROM price_ranges WHERE id=?').bind(id).run(), 'Faixa');
    const label = value(form, 'label');
    const min = reais(value(form, 'min')) ?? 0, max = reais(value(form, 'max'));
    if (!label || label.length > 40) throw new CatalogError('Informe o nome da faixa (até 40 caracteres).');
    if (max !== null && max <= min) throw new CatalogError('O valor final precisa ser maior que o inicial.');
    if (max === null && min === 0) throw new CatalogError('Informe pelo menos um dos valores.');
    return withImage(env, form, async image => changed(id
      ? await db.prepare('UPDATE price_ranges SET label=?,min_cents=?,max_cents=?,image_id=? WHERE id=?').bind(label, min, max, image, id).run()
      : await db.prepare(`INSERT INTO price_ranges(id,label,min_cents,max_cents,image_id,position) VALUES(?,?,?,?,?,${next('price_ranges')})`)
        .bind(crypto.randomUUID(), label, min, max, image).run(), 'Faixa'));
  }

  if (action === 'about_toggle')
    return void await db.prepare(`INSERT INTO store_about(id,enabled) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled`)
      .bind(Number(form.get('enabled') === '1')).run();
  if (action === 'about') {
    const kicker = value(form, 'kicker'), title = value(form, 'title'), text = value(form, 'text'), cta = value(form, 'cta');
    const link = noticeLink(value(form, 'link'));
    if (!title || title.length > 80 || kicker.length > 40 || text.length > 500 || cta.length > 30)
      throw new CatalogError('Confira os textos: título até 80, chamada até 40, texto até 500 e botão até 30 caracteres.');
    if (link === undefined) throw new CatalogError('Use um link da loja (começando com /) ou um endereço https.');
    // Vídeo opcional: roda sem som no lugar da foto (a foto vira a capa enquanto ele carrega).
    const video = await videoChange(env, form);
    try {
      return await withImage(env, form, async image => void await db.prepare(`INSERT INTO store_about(id,kicker,title,text,cta,link,image_id,video_id)
        VALUES(1,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET kicker=excluded.kicker,title=excluded.title,text=excluded.text,
        cta=excluded.cta,link=excluded.link,image_id=excluded.image_id,
        video_id=CASE WHEN ? THEN excluded.video_id ELSE store_about.video_id END`)
        .bind(kicker, title, text, cta, link, image, video.id ?? null, Number(video.id !== undefined)).run());
    } catch (error) {
      if (video.fresh && video.id) await discardStagedVideo(env, video.id);
      throw error;
    }
  }
  throw new CatalogError('Ação desconhecida.');
}

/** Tudo para a tela Extras › Blocos (inclui o que está desligado). */
export async function blocksAdmin(db: D1Database) {
  const [benefits, ranges, about] = await db.batch([
    db.prepare(`SELECT * FROM store_benefits ORDER BY ${benefitOrder}`),
    db.prepare(`SELECT * FROM price_ranges ORDER BY ${rangeOrder}`),
    db.prepare('SELECT * FROM store_about WHERE id=1'),
  ]);
  return {
    benefits: (benefits?.results ?? []) as Benefit[],
    ranges: (ranges?.results ?? []) as PriceRange[],
    about: ((about?.results ?? [])[0] as About | undefined) ?? emptyAbout,
    options: await homeOptions(db),
  };
}
