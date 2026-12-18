import { CatalogError } from '../catalog/input.ts';

export type ShippingDefaults = { SHIPPING_ORIGIN?: string; SHIPPING_PACKAGE?: string };
type ShippingSettings = {
  postal_code: string;
  weight_grams: number;
  length_cm: number;
  width_cm: number;
  height_cm: number;
};

const defaults: ShippingSettings = {
  postal_code: '71720575',
  weight_grams: 300,
  length_cm: 10,
  width_cm: 10,
  height_cm: 5,
};

function validDimension(value: unknown): value is number {
  return typeof value === 'number' && value >= 0.1 && value <= 999;
}

function normalizePostalCode(value: string) {
  const postal = value.trim();
  return /^\d{5}-?\d{3}$/.test(postal) ? postal.replace('-', '') : null;
}

export async function shippingSettings(db: D1Database, config: ShippingDefaults) {
  const saved = await db.prepare('SELECT * FROM shipping_settings WHERE id=1').first<ShippingSettings>();
  if (saved) return saved;

  const result = { ...defaults, postal_code: normalizePostalCode(config.SHIPPING_ORIGIN ?? '') ?? defaults.postal_code };
  if (!config.SHIPPING_PACKAGE) return result;
  try {
    const parcel = JSON.parse(config.SHIPPING_PACKAGE) as {
      weight?: number; width?: number; length?: number; height?: number;
    } | null;
    if (!parcel) return result;
    const grams = typeof parcel.weight === 'number' ? Math.round(parcel.weight * 1000) : 0;
    if (grams >= 1 && grams <= 100000) result.weight_grams = grams;
    if (validDimension(parcel.length)) result.length_cm = parcel.length;
    if (validDimension(parcel.width)) result.width_cm = parcel.width;
    if (validDimension(parcel.height)) result.height_cm = parcel.height;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  return result;
}

export function shippingSettingsUpdate(db: D1Database, form: FormData) {
  const postal = normalizePostalCode(String(form.get('postal_code') ?? ''));
  const grams = Number(form.get('weight_grams'));
  const length = Number(form.get('length_cm'));
  const width = Number(form.get('width_cm'));
  const height = Number(form.get('height_cm'));
  if (!postal) throw new CatalogError('Informe um CEP de expedição com oito dígitos.');
  if (!Number.isSafeInteger(grams) || grams < 1 || grams > 100000)
    throw new CatalogError('Informe o peso inteiro em gramas, entre 1 e 100.000.');
  if (![length, width, height].every(validDimension))
    throw new CatalogError('Informe comprimento, largura e altura em centímetros, entre 0,1 e 999.');
  return db.prepare(`INSERT INTO shipping_settings VALUES(1,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET postal_code=excluded.postal_code,weight_grams=excluded.weight_grams,
      length_cm=excluded.length_cm,width_cm=excluded.width_cm,height_cm=excluded.height_cm`)
    .bind(postal, grams, length, width, height);
}

export async function saveShippingSettings(db: D1Database, form: FormData) {
  await shippingSettingsUpdate(db, form).run();
}
