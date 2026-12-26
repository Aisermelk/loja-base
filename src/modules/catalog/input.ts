export class CatalogError extends Error {}

export const maxProductPhotos = 8;

function field(value: FormDataEntryValue | null | undefined, max: number, label: string) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new CatalogError('Preencha o campo ' + label + ' corretamente.');
  }
  return value.trim();
}

export function priceInCents(input: string) {
  if (!/^\d{1,6}([.,]\d{1,2})?$/.test(input)) {
    throw new CatalogError('Informe um preço sem separador de milhar, como 69,90.');
  }
  const [whole, fraction = ''] = input.split(/[.,]/);
  const price = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!price) throw new CatalogError('O preço precisa ser maior que zero.');
  return price;
}

/** Custo opcional: vazio = não informado (null); zero é aceito. */
export function costInCents(input: string) {
  const text = input.trim();
  if (!text) return null;
  if (!/^\d{1,6}([.,]\d{1,2})?$/.test(text))
    throw new CatalogError('Informe o custo sem separador de milhar, como 25,00.');
  const [whole, fraction = ''] = text.split(/[.,]/);
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

/** Valor opcional (preço da variação ou mensalidade): vazio = não informado (null). */
export function optionalCents(input: string, label: string) {
  const text = input.trim();
  if (!text) return null;
  if (!/^\d{1,6}([.,]\d{1,2})?$/.test(text))
    throw new CatalogError(`Informe ${label} sem separador de milhar, como 89,90.`);
  const [whole, fraction = ''] = text.split(/[.,]/);
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!cents) throw new CatalogError(`${label[0]!.toUpperCase() + label.slice(1)} precisa ser maior que zero ou ficar vazio.`);
  return cents;
}

export function readDraft(form: FormData) {
  const name = field(form.get('name'), 120, 'nome');
  const price = priceInCents(field(form.get('price'), 9, 'preço'));
  const monthly = optionalCents(String(form.get('monthly') ?? ''), 'a mensalidade');
  const [variantPrices, variantPromos, variantMonthly] = [form.getAll('variant_price').map(String), form.getAll('variant_promo').map(String), form.getAll('variant_monthly').map(String)];
  const [skus, colors, sizes, stocks] = [
    form.getAll('sku'), form.getAll('color'), form.getAll('size'), form.getAll('stock'),
  ];
  // Tipo é outro campo da variação (ex.: "Loja", "Catálogo"); formulários antigos não mandam: fica vazio.
  const kinds = form.getAll('kind').map(String);
  // Principal: o Tipo escrito junto do preço do produto vale para a primeira variação, que usa os preços do produto.
  const mainType = String(form.get('main_type') ?? '').trim();
  if (sizes.length && (mainType || form.get('main_row') === '1')) kinds[0] = mainType;
  if (form.get('main_row') === '1') { variantPrices[0] = ''; variantPromos[0] = ''; variantMonthly[0] = ''; }
  if (skus.length < 1 || skus.length > 50 ||
      [colors, sizes, stocks].some(values => values.length !== skus.length)) {
    throw new CatalogError('Cadastre de 1 a 50 variações completas por envio.');
  }
  const codes = new Set<string>();
  const pairs = new Set<string>();
  const variants = skus.map((value, index) => {
    const sku = field(value, 48, 'SKU').toUpperCase();
    const color = field(colors[index], 40, 'cor').toLocaleLowerCase('pt-BR').normalize();
    const size = String(sizes[index] ?? '').trim().normalize().toUpperCase();
    const kind = String(kinds[index] ?? '').trim().normalize().replace(/\s+/g, ' ');
    if (size.length > 16) throw new CatalogError('Escreva o tamanho com até 16 caracteres.');
    if (kind.length > 40) throw new CatalogError('Escreva o tipo com até 40 caracteres.');
    if (!size && !kind) throw new CatalogError('Preencha o tamanho ou o tipo de cada variação.');
    const units = field(stocks[index], 6, 'estoque');
    if (!/^[A-Z0-9._-]{1,48}$/.test(sku)) throw new CatalogError('Use letras sem acento, números, ponto, hífen ou sublinhado no SKU.');
    if (!/^\d{1,6}$/.test(units)) throw new CatalogError('O estoque deve ser um número inteiro entre 0 e 999999.');
    const pair = JSON.stringify([color, size, kind.toLocaleLowerCase('pt-BR')]);
    if (codes.has(sku) || pairs.has(pair)) throw new CatalogError('Cada variação precisa de um SKU exclusivo e de uma combinação diferente de cor, tamanho e tipo.');
    codes.add(sku);
    pairs.add(pair);
    // Preço promocional da variação: cobrado no lugar do preço normal, que aparece riscado.
    const regular = optionalCents(variantPrices[index] ?? '', 'o preço da variação');
    const promo = optionalCents(variantPromos[index] ?? '', 'o preço promocional da variação');
    if (promo !== null && regular === null) throw new CatalogError('Informe o preço normal da variação antes do promocional.');
    if (promo !== null && promo >= regular!) throw new CatalogError('O preço promocional da variação precisa ser menor que o preço normal dela.');
    return { sku, color, size, kind, stock: Number(units),
      price_cents: promo ?? regular, compare_at_cents: promo === null ? null : regular,
      monthly_cents: optionalCents(variantMonthly[index] ?? '', 'a mensalidade da variação') };
  });
  return { name, price, monthly, variants };
}

export type Draft = ReturnType<typeof readDraft>;
