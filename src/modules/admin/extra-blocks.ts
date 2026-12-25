import { CatalogError } from '../catalog/input.ts';
import { benefitIcons, blockOrder, readHome, type Faq, type HomeOptions, type Review, type Step } from '../shop/blocks.ts';
import { value } from './settings.ts';

// Extras › Blocos: Perguntas frequentes, Como comprar e Depoimentos. Cada bloco só aparece na loja com itens ligados.
const changed = (result: D1Result, label: string) => { if (!result.meta.changes) throw new CatalogError(label + ' indisponível.'); };
const next = (table: string) => `(SELECT min(9999, coalesce(max(position), 0) + 1) FROM ${table})`;
const text = (form: FormData, key: string) => value(form, key).replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim();
const tables = { faq: ['store_faqs', 'Pergunta'], step: ['store_steps', 'Passo'], review: ['store_reviews', 'Depoimento'] } as const;

async function options(db: D1Database) {
  return readHome((await db.prepare("SELECT value FROM integration_settings WHERE name='home_blocks'").first<{ value: string }>())?.value);
}
async function store(db: D1Database, next: HomeOptions) {
  await db.prepare(`INSERT INTO integration_settings(name,value) VALUES('home_blocks',?)
    ON CONFLICT(name) DO UPDATE SET value=excluded.value`).bind(JSON.stringify(next)).run();
}

export const extraActions = /^(faq|step|review)(_toggle|_delete)?$|^(faq|steps|reviews)_settings$/;

export async function saveExtraBlocks(db: D1Database, form: FormData, action: string) {
  const id = value(form, 'id');
  if (action === 'faq_settings') {
    const title = value(form, 'title');
    if (!title || title.length > 60) throw new CatalogError('Informe um título de até 60 caracteres.');
    return store(db, { ...await options(db), faqTitle: title, faqWhatsapp: form.get('whatsapp') === '1' });
  }
  if (action === 'steps_settings') {
    const title = value(form, 'title');
    if (!title || title.length > 60) throw new CatalogError('Informe um título de até 60 caracteres.');
    return store(db, { ...await options(db), stepsTitle: title });
  }
  if (action === 'reviews_settings') {
    const title = value(form, 'title'), score = value(form, 'score'), note = value(form, 'note');
    if (!title || title.length > 60 || score.length > 12 || note.length > 120)
      throw new CatalogError('Título até 60, nota até 12 e frase da nota até 120 caracteres.');
    return store(db, { ...await options(db), reviewsTitle: title, reviewsScore: score, reviewsNote: score ? note : '' });
  }
  const kind = action.split('_')[0] as keyof typeof tables;
  const [table, label] = tables[kind];
  if (action.endsWith('_delete')) return changed(await db.prepare(`DELETE FROM ${table} WHERE id=?`).bind(id).run(), label);
  if (action.endsWith('_toggle'))
    return changed(await db.prepare(`UPDATE ${table} SET active=? WHERE id=?`).bind(Number(form.get('active') === '1'), id).run(), label);

  if (kind === 'faq') {
    const question = value(form, 'question'), answer = text(form, 'answer'), featured = Number(form.get('featured') === '1');
    if (!question || question.length > 160 || !answer || answer.length > 1000)
      throw new CatalogError('Escreva a pergunta (até 160) e a resposta (até 1000 caracteres).');
    // Só uma pergunta em destaque: marcar uma tira o destaque das outras.
    const statements = featured ? [db.prepare('UPDATE store_faqs SET featured=0 WHERE featured=1 AND id<>?').bind(id)] : [];
    const save = id
      ? db.prepare('UPDATE store_faqs SET question=?,answer=?,featured=? WHERE id=?').bind(question, answer, featured, id)
      : db.prepare(`INSERT INTO store_faqs(id,question,answer,featured,position) VALUES(?,?,?,?,${next(table)})`)
        .bind(crypto.randomUUID(), question, answer, featured);
    const results = await db.batch([...statements, save]);
    return changed(results[results.length - 1]!, label);
  }
  if (kind === 'step') {
    const icon = value(form, 'icon'), title = value(form, 'title'), body = value(form, 'text');
    if (!Object.hasOwn(benefitIcons, icon)) throw new CatalogError('Escolha um ícone.');
    if (!title || title.length > 60 || body.length > 160) throw new CatalogError('Título até 60 e frase até 160 caracteres.');
    if (!id && ((await db.prepare('SELECT count(*) n FROM store_steps').first<{ n: number }>())?.n ?? 0) >= 6)
      throw new CatalogError('Use até 6 passos.');
    return changed(id
      ? await db.prepare('UPDATE store_steps SET icon=?,title=?,text=? WHERE id=?').bind(icon, title, body, id).run()
      : await db.prepare(`INSERT INTO store_steps(id,icon,title,text,position) VALUES(?,?,?,?,${next(table)})`)
        .bind(crypto.randomUUID(), icon, title, body).run(), label);
  }
  const name = value(form, 'name'), detail = value(form, 'detail'), body = text(form, 'text'), stars = Number(form.get('stars') || 5);
  if (!name || name.length > 60 || detail.length > 80 || !body || body.length > 300)
    throw new CatalogError('Nome até 60, detalhe até 80 e depoimento até 300 caracteres.');
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw new CatalogError('Escolha de 1 a 5 estrelas.');
  return changed(id
    ? await db.prepare('UPDATE store_reviews SET name=?,detail=?,text=?,stars=? WHERE id=?').bind(name, detail, body, stars, id).run()
    : await db.prepare(`INSERT INTO store_reviews(id,name,detail,text,stars,position) VALUES(?,?,?,?,?,${next(table)})`)
      .bind(crypto.randomUUID(), name, detail, body, stars).run(), label);
}

/** Tudo para a tela (inclui o que está desligado). */
export async function extraBlocksAdmin(db: D1Database) {
  const [faqs, steps, reviews] = await db.batch([
    db.prepare(`SELECT * FROM store_faqs ORDER BY ${blockOrder}`),
    db.prepare(`SELECT * FROM store_steps ORDER BY ${blockOrder}`),
    db.prepare(`SELECT * FROM store_reviews ORDER BY ${blockOrder}`),
  ]);
  return {
    faqs: (faqs?.results ?? []) as Faq[],
    steps: (steps?.results ?? []) as Step[],
    reviews: (reviews?.results ?? []) as Review[],
    options: await options(db),
  };
}
