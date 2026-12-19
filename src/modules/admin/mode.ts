import { CatalogError } from '../catalog/input.ts';

// Modelo da loja, escolhido só pela chave de suporte em Administração › Modelo.
// Loja: checkout (InfinitePay/Mercado Pago) e conta de comprador.
// Vitrine: sem checkout nem conta de comprador; o pedido é pago por Pix manual e segue pelo WhatsApp.
export type StoreMode = 'loja' | 'vitrine';
export const modeNames: Record<StoreMode, string> = { loja: 'Loja', vitrine: 'Vitrine' };

export async function storeMode(db: D1Database): Promise<StoreMode> {
  const row = await db.prepare("SELECT value FROM integration_settings WHERE name='store_mode'").first<{ value: string }>();
  return row?.value === 'vitrine' ? 'vitrine' : 'loja';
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
  const mode = String(form.get('mode') ?? '');
  if (mode !== 'loja' && mode !== 'vitrine') throw new CatalogError('Escolha Loja ou Vitrine.');
  if (mode === await storeMode(db)) return mode;
  const impact = await modeImpact(db);
  if ((impact.pending || impact.open) && form.get('confirm') !== '1')
    throw new CatalogError('Há pedidos em andamento. Marque a confirmação para trocar o modelo assim mesmo.');
  await db.prepare(`INSERT INTO integration_settings(name,value) VALUES('store_mode',?)
    ON CONFLICT(name) DO UPDATE SET value=excluded.value`).bind(mode).run();
  return mode;
}
