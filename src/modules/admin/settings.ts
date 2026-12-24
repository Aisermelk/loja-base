import { store } from '../../config/store.ts';
import { CatalogError } from '../catalog/input.ts';

export const socialChannels = {
  facebook: { label: 'Facebook', domains: ['facebook.com', 'fb.com'] },
  tiktok: { label: 'TikTok', domains: ['tiktok.com'] },
  youtube: { label: 'YouTube', domains: ['youtube.com', 'youtu.be'] },
  pinterest: { label: 'Pinterest', domains: ['pinterest.com', 'pinterest.com.br', 'pin.it'] },
  shopee: { label: 'Shopee', domains: ['shopee.com.br', 'shp.ee'] },
} as const;
type SocialChannel = keyof typeof socialChannels;
type PublicDetails = Partial<Record<SocialChannel | 'email' | 'whatsapp' | 'business_name' | 'tax_id' | 'maps' | 'address', string>>;
/** Link de compartilhamento do Google Maps (plano Loja). */
export const mapsDomains = ['google.com', 'google.com.br', 'goo.gl'] as const;
export type Settings = { name: string; slogan: string; instagram: string; low_stock: number; logo_id?: string | null; hero_id?: string | null; details?: PublicDetails };
export const defaults: Settings = {
  name: store.name,
  slogan: store.slogan,
  instagram: store.instagram,
  low_stock: 3,
};

export async function settings(db: D1Database) {
  const saved = await db
    // hero_id: imagem do primeiro destaque, usada como banner e imagem de compartilhamento.
    .prepare(`SELECT name, slogan, instagram, low_stock, logo_id, public_details,
      (SELECT image_id FROM storefront_highlights WHERE image_id IS NOT NULL ORDER BY position, rowid DESC LIMIT 1) AS hero_id
      FROM store_settings WHERE id=1`)
    .first<Settings & { hero_id: string | null; logo_id: string | null; public_details: string }>();
  if (!saved) return { ...defaults, hero_id: null, logo_id: null };
  const { public_details, ...config } = saved;
  return { ...config, details: JSON.parse(public_details) as PublicDetails };
}

export function value(form: FormData, key: string) {
  return String(form.get(key) ?? '').trim();
}
export function approvedHttpsLink(raw: string, domains: readonly string[]) {
  const link = raw.length <= 500 && URL.canParse(raw) ? new URL(raw) : null;
  if (!link || link.href.length > 500 || link.protocol !== 'https:' || link.username || link.password || link.port ||
    !domains.some(domain => link.hostname === domain || link.hostname.endsWith('.' + domain))) return null;
  return link.href;
}
export function parseSettings(form: FormData): Settings {
  const name = value(form, 'name');
  const slogan = value(form, 'slogan');
  const instagram = value(form, 'instagram').replace(/^@/, '');
  const low = value(form, 'low_stock');
  if (!name || name.length > 80 || !slogan || slogan.length > 120)
    throw new CatalogError('Revise o nome e a frase da loja.');
  if (instagram && (!/^[\w.]{1,30}$/.test(instagram) || instagram.includes('..') || instagram.endsWith('.')))
    throw new CatalogError('Informe apenas o usuário do Instagram.');
  if (!/^\d{1,4}$/.test(low)) throw new CatalogError('Escolha um limite de 0 a 9999 unidades.');
  const email = value(form, 'email');
  if (email && (email.length > 254 || !/^[a-z0-9._+%-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)))
    throw new CatalogError('Informe um e-mail de atendimento válido.');
  const phone = value(form, 'whatsapp');
  let whatsapp = phone.replace(/[+()\s-]/g, '');
  if (phone && !/^(?:55)?[1-9]\d{9,10}$/.test(whatsapp))
    throw new CatalogError('Informe um número de WhatsApp brasileiro com DDD.');
  if (whatsapp && whatsapp.length <= 11) whatsapp = '55' + whatsapp;
  const business_name = value(form, 'business_name');
  const tax_id = value(form, 'tax_id').replace(/[.\s/-]/g, '');
  if (business_name.length > 150 || (tax_id && !/^\d{14}$/.test(tax_id)))
    throw new CatalogError('Confira a razão social e informe um CNPJ com 14 dígitos.');
  // Endereço da loja física (opcional): aparece por escrito em "Entre em contato" no rodapé.
  const address = value(form, 'address').replace(/\s+/g, ' ');
  if (address.length > 200) throw new CatalogError('Escreva o endereço da loja com até 200 caracteres.');
  const details: PublicDetails = { email, whatsapp, business_name, tax_id, ...(address ? { address } : {}) };
  for (const channel of Object.keys(socialChannels) as SocialChannel[]) {
    const raw = value(form, channel);
    if (!raw) continue;
    const { label, domains } = socialChannels[channel];
    const link = approvedHttpsLink(raw, domains);
    if (!link) throw new CatalogError('Informe um link HTTPS válido do ' + label + '.');
    details[channel] = link;
  }
  const maps = value(form, 'maps');
  if (maps) {
    const link = approvedHttpsLink(maps, mapsDomains);
    const url = link ? new URL(link) : null;
    const ok = url && (/^(maps\.app\.goo\.gl|maps\.google\.com(\.br)?)$/.test(url.hostname) ||
      (/^(www\.)?google\.com(\.br)?$/.test(url.hostname) && url.pathname.startsWith('/maps')) ||
      (url.hostname === 'goo.gl' && url.pathname.startsWith('/maps')));
    if (!ok)
      throw new CatalogError('Cole o link de compartilhar do Google Maps (https://maps.app.goo.gl/…).');
    details.maps = link!;
  }
  return { name, slogan, instagram, low_stock: Number(low), details };
}
export function settingsUpdate(db: D1Database, form: FormData) {
  const s = parseSettings(form);
  return db
    .prepare(`INSERT INTO store_settings(id,name,slogan,instagram,low_stock,public_details) VALUES (1,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,slogan=excluded.slogan,
        instagram=excluded.instagram,low_stock=excluded.low_stock,public_details=excluded.public_details`)
    .bind(s.name, s.slogan, s.instagram, s.low_stock, JSON.stringify(s.details));
}
export async function saveSettings(db: D1Database, form: FormData) {
  await settingsUpdate(db, form).run();
}
