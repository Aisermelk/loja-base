import { CatalogError } from './input.ts';

// Conteúdo do produto (aba Descrição, Especificações e Mais do painel). Tudo opcional.
export type Spec = [name: string, value: string];
export type ProductContent = {
  summary: string; specs: string | null; sizes: string; sizes_image_id: string | null; care: string; returns: string;
  weight_g: number | null; length_cm: number | null; width_cm: number | null; height_cm: number | null;
};
export const maxSpecs = 20;
export const maxDescription = 8000;

/** Sugestões de nomes da ficha técnica para cada modelo de loja (a loja também escreve os seus). */
export const specSuggestions: Record<string, string[]> = {
  joias: ['Banho', 'Pedra', 'Fecho', 'Comprimento', 'Largura', 'Peso', 'Garantia', 'Hipoalergênico'],
  moda: ['Tecido', 'Composição', 'Modelagem', 'Estampa', 'Gola', 'Manga', 'Origem', 'Garantia'],
  eletro: ['Modelo', 'Voltagem', 'Potência', 'Garantia', 'Cor', 'Conectividade', 'Bateria', 'Conteúdo da embalagem'],
  padrao: ['Marca', 'Modelo', 'Cor', 'Dimensões', 'Peso', 'Origem', 'Garantia', 'Conteúdo da embalagem'],
};

const clean = (raw: FormDataEntryValue | null) => String(raw ?? '').replace(/\r\n?/g, '\n').trim();
const line = (raw: FormDataEntryValue | null) => clean(raw).replace(/\s+/g, ' ');

function measure(form: FormData, key: string, max: number, label: string) {
  const raw = clean(form.get(key));
  if (!raw) return null;
  const number = Number(raw.replace(',', '.'));
  if (!Number.isInteger(number) || number < 1 || number > max) throw new CatalogError('Informe ' + label + ' em número inteiro, de 1 a ' + max + ', ou deixe vazio.');
  return number;
}

export function specsOf(raw: string | null | undefined): Spec[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as unknown;
    return Array.isArray(list) ? list.filter((pair): pair is Spec => Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string') : [];
  } catch { return []; }
}

export function readContent(form: FormData): ProductContent {
  const summary = line(form.get('summary'));
  if (summary.length > 200) throw new CatalogError('Escreva a descrição curta com até 200 caracteres.');
  const names = form.getAll('spec_name'), values = form.getAll('spec_value');
  const specs: Spec[] = [];
  names.forEach((name, i) => {
    const pair: Spec = [line(name), line(values[i] ?? null)];
    if (!pair[0] && !pair[1]) return;
    if (!pair[0] || !pair[1]) throw new CatalogError('Em cada especificação, preencha o nome e o valor (ou apague a linha).');
    if (pair[0].length > 40 || pair[1].length > 120) throw new CatalogError('Use até 40 caracteres no nome e 120 no valor da especificação.');
    specs.push(pair);
  });
  if (specs.length > maxSpecs) throw new CatalogError('Use até ' + maxSpecs + ' especificações por produto.');
  const sizes = clean(form.get('sizes')), care = clean(form.get('care')), returns = clean(form.get('returns'));
  if (sizes.length > 2000 || care.length > 1000 || returns.length > 1000)
    throw new CatalogError('Confira os textos: medidas até 2000, cuidados e trocas até 1000 caracteres.');
  const image = clean(form.get('sizes_image_id'));
  if (image && !/^[a-f0-9-]{36}$/.test(image)) throw new CatalogError('Selecione uma imagem de medidas da biblioteca.');
  return {
    summary, specs: specs.length ? JSON.stringify(specs) : null, sizes, sizes_image_id: image || null, care, returns,
    weight_g: measure(form, 'weight_g', 100000, 'o peso (g)'),
    length_cm: measure(form, 'length_cm', 200, 'o comprimento (cm)'),
    width_cm: measure(form, 'width_cm', 200, 'a largura (cm)'),
    height_cm: measure(form, 'height_cm', 200, 'a altura (cm)'),
  };
}

const escape = (text: string) => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const inline = (text: string) => escape(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

/**
 * Formatação simples da descrição longa: linha em branco separa parágrafos, "## " é subtítulo,
 * "- " é item de lista e **texto** é negrito. Todo o resto é texto (HTML é escapado).
 */
export function richText(source: string) {
  const html: string[] = [];
  let list: string[] = [], para: string[] = [];
  const flush = () => {
    if (para.length) html.push('<p>' + para.map(inline).join('<br>') + '</p>');
    if (list.length) html.push('<ul>' + list.map(item => '<li>' + inline(item) + '</li>').join('') + '</ul>');
    para = []; list = [];
  };
  for (const raw of source.replace(/\r\n?/g, '\n').split('\n')) {
    const text = raw.trim();
    if (!text) { flush(); continue; }
    if (text.startsWith('## ')) { flush(); html.push('<h3>' + inline(text.slice(3).trim()) + '</h3>'); continue; }
    if (/^[-•]\s+/.test(text)) { if (para.length) { const p = para; para = []; html.push('<p>' + p.map(inline).join('<br>') + '</p>'); } list.push(text.replace(/^[-•]\s+/, '')); continue; }
    if (list.length) flush();
    para.push(text);
  }
  flush();
  return html.join('');
}
