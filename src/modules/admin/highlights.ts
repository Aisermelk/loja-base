import { CatalogError } from '../catalog/input.ts';
import { deleteImage, discardStagedImages, insertImage, stageImage, thumbSuffix } from './media.ts';
import { value } from './settings.ts';
import { discardStagedVideo, videoChange } from './product-video.ts';

export async function saveHighlight(env: Env, form: FormData) {
  const id = value(form, 'id');
  if (form.get('action') === 'delete') {
    const result = await env.DB.prepare('DELETE FROM storefront_highlights WHERE id=?').bind(id).run();
    if (!result.meta.changes) throw new CatalogError('Destaque indisponível.');
    return;
  }

  if (id && !await env.DB.prepare('SELECT 1 FROM storefront_highlights WHERE id=?').bind(id).first())
    throw new CatalogError('Destaque indisponível.');
  const title = value(form, 'title');
  if (!title || title.length > 120) throw new CatalogError('Informe o título do destaque (até 120 caracteres).');
  const showText = form.get('show_text') === '1';
  const kicker = value(form, 'kicker'), body = value(form, 'body'), cta = value(form, 'cta');
  const tone = value(form, 'text_tone') === 'light' ? 'light' : 'dark';
  const placement = value(form, 'placement') === 'card' ? 'card' : 'banner';
  if (kicker.length > 40 || body.length > 160 || cta.length > 30)
    throw new CatalogError('Confira os textos do banner: chamada até 40, frase até 160 e botão até 30 caracteres.');
  const product = value(form, 'product_id') || null;
  if (product && !await env.DB.prepare('SELECT 1 FROM products WHERE id=? AND deleted_at IS NULL').bind(product).first())
    throw new CatalogError('Selecione um produto disponível.');
  const stage = (name: string) => {
    const upload = form.get(name);
    return upload && (typeof upload === 'string' || upload.size) ? stageImage(env.MEDIA, upload, form.get(name + thumbSuffix)) : null;
  };
  // O cartão de promoção é só a arte: o vídeo vale apenas para o banner.
  const video = placement === 'card' ? { id: null, fresh: false } : await videoChange(env, form);
  const dropVideo = async () => { if (video.fresh && video.id) await discardStagedVideo(env, video.id); };
  let staged = null;
  try { staged = await stage('image_upload'); }
  catch (error) { await dropVideo(); throw error; }
  let stagedMobile = null;
  try { stagedMobile = await stage('mobile_upload'); }
  catch (error) { if (staged) await discardStagedImages(env, [staged]); await dropVideo(); throw error; }
  const fresh = [staged, stagedMobile].filter(item => item !== null);
  try {
    const image = staged?.id ?? (value(form, 'image_id') || null);
    // Imagem de celular é opcional: sem ela, o banner usa a imagem de computador.
    const mobile = image ? stagedMobile?.id ?? (value(form, 'mobile_image_id') || null) : null;
    if (!image && stagedMobile) throw new CatalogError('Adicione primeiro a imagem para computador.');
    if (!image && !product) throw new CatalogError('Vincule um produto ou adicione uma imagem.');
    if (placement === 'card' && !image) throw new CatalogError('O cartão de promoção precisa de uma imagem.');
    // O vídeo roda no banner; a imagem de computador é a capa enquanto ele carrega.
    if (!image && video.fresh) throw new CatalogError('Adicione a imagem para computador: ela aparece enquanto o vídeo carrega.');
    for (const [chosen, uploaded] of [[image, staged], [mobile, stagedMobile]] as const)
      if (chosen && !uploaded && !await env.DB.prepare('SELECT 1 FROM media WHERE id=?').bind(chosen).first())
        throw new CatalogError('Selecione uma imagem válida da Biblioteca.');
    const statement = id
      ? env.DB.prepare(`UPDATE storefront_highlights SET title=?,image_id=?,mobile_image_id=?,product_id=?,
        show_text=?,kicker=?,body=?,cta=?,text_tone=?,placement=?,video_id=CASE WHEN ? THEN ? ELSE video_id END WHERE id=?`)
      // Destaque novo entra por último; a ordem muda em "Ordenar".
      : env.DB.prepare(`INSERT INTO storefront_highlights(title,image_id,mobile_image_id,product_id,
        show_text,kicker,body,cta,text_tone,placement,video_id,id,position)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,(SELECT min(9999, coalesce(max(position), 0) + 1) FROM storefront_highlights))`);
    // Sem imagem (cartão de produto) não há banner, então o vídeo sai.
    const videoValue = image && placement === 'banner' ? video.id : null;
    const changeVideo = videoValue !== undefined;
    const update = id
      ? statement.bind(title, image, mobile === image ? null : mobile, product,
        Number(showText), kicker, body, cta, tone, placement, Number(changeVideo), videoValue ?? null, id)
      : statement.bind(title, image, mobile === image ? null : mobile, product,
        Number(showText), kicker, body, cta, tone, placement, videoValue ?? null, crypto.randomUUID());
    const result = (await env.DB.batch([...fresh.map(item => insertImage(env.DB, item)), update])).at(-1);
    if (!result?.meta.changes) {
      for (const item of fresh) await deleteImage(env, item.id);
      throw new CatalogError('Destaque indisponível.');
    }
  } catch (error) {
    if (fresh.length) await discardStagedImages(env, fresh);
    await dropVideo();
    throw error;
  }
}
