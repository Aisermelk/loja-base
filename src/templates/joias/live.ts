// Modelo Tierra ligado ao painel: cada seção usa os dados da loja quando existem
// e cai nos dados de exemplo quando a loja ainda não preencheu. ?exemplo=1 mostra só o exemplo.
import { bannerArt, pieceArt, type Piece, type Tone } from './art.ts';
import * as sample from './data.ts';
import { cardExtras, cardPhotos, detail, inStock, money, photo, type Card } from '../../modules/shop/catalog.ts';
import { display as displayOptions, installmentsFor } from '../../modules/shop/display.ts';
import { homeBlocks, rangeLink } from '../../modules/shop/blocks.ts';
import { showcaseHighlights } from '../../modules/shop/highlights.ts';
import { notices as activeNotices } from '../../modules/shop/notices.ts';
import { footerPages } from '../../modules/shop/pages.ts';
import { usedCategories } from '../../modules/catalog/taxonomy.ts';
import { settings } from '../../modules/admin/settings.ts';
import { collectionOrder } from '../../modules/catalog/order.ts';

/** Imagem real (foto da Biblioteca) ou ilustração do exemplo. */
export type Visual = { image: string } | { art: string };
export type Item = { name: string; material: string; price: number; compare: number | null; href: string; visual: Visual; tag: string; installment: string };
export type Slide = { title: string; kicker: string; text: string; cta: string; href: string; dark: boolean; desk: Visual; cel: Visual; video: string | null };

const pieces: Piece[] = ['ring', 'pair', 'necklace', 'bracelet', 'set', 'earring'];
const toneList: Tone[] = ['ivory', 'sand', 'stone', 'clay'];
const collection = (query = '') => '/' + (query ? '?' + query : '') + '#colecao';

export async function tierra(db: D1Database, exampleOnly: boolean) {
  let n = 0;
  const uid = () => 't' + n++;
  const art = (piece: Piece, tone: Tone, wide = false, cel = false): Visual => ({ art: wide ? bannerArt(piece, tone, uid(), cel) : pieceArt(piece, tone, uid()) });
  const sampleItem = (item: sample.Product): Item => ({
    name: item.name, material: item.material, price: item.price * 100, compare: item.compare ? item.compare * 100 : null,
    href: collection(), visual: art(item.piece, item.tone), tag: item.tag ?? '', installment: sample.installment(item.price),
  });

  const live = exampleOnly ? null : await (async () => {
    const [config, notices, categories, highlights, blocks, pages, options, newest] = await Promise.all([
      settings(db), activeNotices(db, true), usedCategories(db, true), showcaseHighlights(db), homeBlocks(db), footerPages(db), displayOptions(db),
      db.prepare(`SELECT p.id,p.name,p.price_cents,p.compare_at_cents,p.shopee_url,0 AS is_featured,${cardPhotos},${cardExtras},${inStock} AS available
        FROM products p WHERE p.status='published' AND p.deleted_at IS NULL ORDER BY ${collectionOrder} LIMIT 8`).all<Card>(),
    ]);
    return { config, notices, categories, highlights, blocks, pages, options, newest: newest.results };
  })();

  const realItem = (card: Card, index: number): Item => {
    const parcel = live && installmentsFor(card.price_cents, live.options);
    return {
      name: card.name, material: card.material ?? '', price: card.price_cents, compare: card.compare_at_cents,
      href: detail(card.id), visual: card.cover ? { image: photo(card.cover, 'sm') } : art(pieces[index % 6]!, toneList[index % 4]!),
      tag: card.badges?.split('|')[0] ?? '', installment: parcel ? `${parcel.count}x de ${money(parcel.value)} sem juros` : '',
    };
  };

  const top = live?.categories.filter(term => !term.parent_id) ?? [];
  const featured = live?.categories.filter(term => term.is_featured) ?? [];
  const highlightCards = live?.highlights.cards.map(card => card.product) ?? [];
  const newest = live?.newest ?? [];

  return {
    live: !!live,
    brand: { name: live?.config.name || sample.brand.name, tagline: live?.config.slogan || sample.brand.tagline },
    notices: live?.notices.length ? live.notices.map(notice => ({ text: notice.text, href: notice.link })) : sample.notices.map(text => ({ text, href: null })),
    menu: top.length ? top.map(term => ({ label: term.name, href: collection('categoria=' + encodeURIComponent(term.slug)) }))
      : sample.menu.map(label => ({ label, href: '#vitrine' })),
    slides: live?.highlights.hero.length
      ? live.highlights.hero.map((slide): Slide => ({
        title: slide.title, kicker: slide.text?.kicker ?? '', text: slide.text?.body ?? '', cta: slide.text?.cta ?? '',
        href: slide.product ? detail(slide.product) : collection(), dark: slide.text?.tone === 'light',
        desk: { image: photo(slide.image) }, cel: { image: photo(slide.mobile ?? slide.image) },
        video: slide.video ? '/videos/' + slide.video : null,
      }))
      : sample.slides.map((slide): Slide => ({
        title: slide.title, kicker: slide.kicker, text: slide.text, cta: slide.cta, href: '#vitrine', dark: !!slide.dark,
        desk: art(slide.piece, slide.tone, true), cel: art(slide.piece, slide.tone, true, true), video: null,
      })),
    categories: featured.length
      ? featured.map((term, i) => ({ name: term.name, href: collection('categoria=' + encodeURIComponent(term.slug)),
        visual: term.image_id ? { image: photo(term.image_id, 'sm') } as Visual : art(pieces[i % 6]!, toneList[i % 4]!) }))
      : sample.categories.map(cat => ({ name: cat.name, href: '#vitrine', visual: art(cat.piece, cat.tone) })),
    rows: [
      { id: 'vitrine', title: 'Lançamentos', href: collection(), items: newest.length ? newest.slice(0, 4).map(realItem) : sample.launches.map(sampleItem) },
      { id: 'desejados', title: 'Mais desejados', href: '/#destaques',
        items: highlightCards.length ? highlightCards.slice(0, 4).map(realItem) : newest.length > 4 ? newest.slice(4, 8).map(realItem) : sample.favorites.map(sampleItem) },
    ],
    story: live?.blocks.about
      ? { kicker: live.blocks.about.kicker, title: live.blocks.about.title, text: live.blocks.about.text, cta: live.blocks.about.cta, href: live.blocks.about.link,
        video: live.blocks.about.video_id ? '/videos/' + live.blocks.about.video_id : null,
        visual: live.blocks.about.image_id ? { image: photo(live.blocks.about.image_id) } as Visual : art('necklace', 'night', true, true) }
      : { kicker: 'O ateliê', title: 'Feito à mão, peça por peça', cta: 'Conhecer o ateliê', href: '#', video: null,
        text: 'Cada joia nasce no nosso ateliê: do desenho ao polimento final, com ouro 18k certificado e pedras escolhidas uma a uma.',
        visual: art('necklace', 'night', true, true) },
    giftsTitle: live?.blocks.ranges.length ? live.blocks.options.rangesTitle : 'Presentes por valor',
    gifts: live?.blocks.ranges.length
      ? live.blocks.ranges.map((range, i) => ({ label: range.label, href: rangeLink(range),
        visual: range.image_id ? { image: photo(range.image_id, 'sm') } as Visual : art(pieces[i % 6]!, toneList[i % 4]!) }))
      : sample.gifts.map(gift => ({ label: gift.label, href: '#', visual: art(gift.piece, gift.tone) })),
    services: live?.blocks.benefits.length ? live.blocks.benefits.map(b => ({ icon: b.icon as string, title: b.title, text: b.text }))
      : sample.services.map(s => ({ icon: s.icon as string, title: s.title, text: s.text })),
    news: live?.blocks.options.newsletter
      ? { real: true, title: live.blocks.options.newsletterTitle, text: live.blocks.options.newsletterText }
      : { real: false, title: 'Receba as novidades do ateliê', text: 'Lançamentos e convites para coleções antes de todo mundo.' },
    footer: live?.pages.length
      ? [{ title: 'Atendimento', links: live.pages.map(page => ({ label: page.title, href: '/pagina/' + page.slug + '/' })) },
        { title: 'Loja', links: [{ label: 'Coleção', href: collection() }, { label: 'Sacola', href: '/carrinho/' },
          ...(live.options.favorites ? [{ label: 'Favoritos', href: '/favoritos/' }] : []), { label: 'Política de Privacidade', href: '/politica-de-privacidade/' }] }]
      : sample.footer.map(col => ({ title: col.title, links: col.links.map(label => ({ label, href: '#' })) })),
  };
}
