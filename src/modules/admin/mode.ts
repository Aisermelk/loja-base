import { CatalogError } from '../catalog/input.ts';

// Plano da loja, escolhido só pela chave de suporte em Controle › Modelo.
// Catálogo: vitrine com sacola que envia o pedido pelo WhatsApp (nada é salvo como pedido).
// Vitrine: pedido salvo, entregas e pagamento (Pix manual ou checkout); sem login de comprador.
// Loja: tudo, com login de comprador, SEO editável, pixels/analytics, mapa e e-mail próprio.
export type StoreMode = 'catalogo' | 'vitrine' | 'loja';
export const modes: StoreMode[] = ['catalogo', 'vitrine', 'loja'];
export const modeNames: Record<StoreMode, string> = { catalogo: 'Catálogo', vitrine: 'Vitrine', loja: 'Loja' };

/** O que cada plano oferece. O que fica de fora some do site e do painel e é bloqueado no servidor. */
export function features(mode: StoreMode) {
  return {
    /** Pedido salvo, entregas, vendas e financeiro. No catálogo a sacola vai para o WhatsApp. */
    orders: mode !== 'catalogo',
    /** Cupons (precisam de pedido salvo para contar e reservar os usos). Destaques e Avisos valem em todos os planos. */
    coupons: mode !== 'catalogo',
    /** Pix, checkout, Melhor Envio. */
    integrations: mode !== 'catalogo',
    /** Login e conta do comprador. */
    accounts: mode === 'loja',
    /** SEO editável, Meta Pixel, Tag Manager e Analytics. */
    optimization: mode === 'loja',
    /** Mapa da loja no site. */
    maps: mode === 'loja',
    /** Resend da própria loja (e-mails aos compradores). */
    storeMail: mode === 'loja',
  };
}
export type Features = ReturnType<typeof features>;

export async function storeMode(db: D1Database): Promise<StoreMode> {
  const row = await db.prepare("SELECT value FROM integration_settings WHERE name='store_mode'").first<{ value: string }>();
  return modes.includes(row?.value as StoreMode) ? row!.value as StoreMode : 'loja';
}

/** Pedidos que ainda dependem do modelo atual: aguardando pagamento ou pagos e ainda não entregues. */
export async function modeImpact(db: D1Database) {
  const row = await db.prepare(`SELECT
    (SELECT COUNT(*) FROM orders WHERE checkout IS NOT NULL AND status='pending') AS pending,
    (SELECT COUNT(*) FROM orders WHERE checkout IS NOT NULL AND status IN ('paid','preparing','shipped')) AS open`)
    .first<{ pending: number; open: number }>();
  return { pending: row?.pending ?? 0, open: row?.open ?? 0 };
}

export async function saveMode(db: D1Database, form: FormData) {
  const mode = String(form.get('mode') ?? '') as StoreMode;
  if (!modes.includes(mode)) throw new CatalogError('Escolha Catálogo, Vitrine ou Loja.');
  if (mode === await storeMode(db)) return mode;
  const impact = await modeImpact(db);
  if ((impact.pending || impact.open) && form.get('confirm') !== '1')
    throw new CatalogError('Há pedidos em andamento. Marque a confirmação para trocar o modelo assim mesmo.');
  await db.prepare(`INSERT INTO integration_settings(name,value) VALUES('store_mode',?)
    ON CONFLICT(name) DO UPDATE SET value=excluded.value`).bind(mode).run();
  return mode;
}
