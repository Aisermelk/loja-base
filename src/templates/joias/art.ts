// Ilustrações neutras das peças (SVG desenhado no código, sem fotos de terceiros).
// Servem só até a loja enviar as fotos dela pelo painel.
export type Piece = 'ring' | 'earring' | 'necklace' | 'bracelet' | 'pair' | 'set';
export type Tone = 'sand' | 'ivory' | 'clay' | 'stone' | 'night';

const tones: Record<Tone, [string, string]> = {
  sand: ['#efe4d3', '#e2d0b6'],
  ivory: ['#f6f1e9', '#e9dfd0'],
  clay: ['#e8d3c4', '#d6b8a3'],
  stone: ['#e6e3dd', '#d2cdc4'],
  night: ['#2b241d', '#14110d'],
};

const gold = (id: string) => `<linearGradient id="g${id}" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#f3dfa9"/><stop offset=".45" stop-color="#c9a05a"/><stop offset="1" stop-color="#8d6a32"/></linearGradient>`;
const gem = (id: string) => `<radialGradient id="s${id}" cx=".35" cy=".3" r=".8">
  <stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#e9eef2"/><stop offset="1" stop-color="#aab4bd"/></radialGradient>`;

function shape(piece: Piece, id: string, x = 200, y = 200, k = 1): string {
  const g = `url(#g${id})`, s = `url(#s${id})`;
  const t = `transform="translate(${x} ${y}) scale(${k})"`;
  switch (piece) {
    case 'ring': return `<g ${t}><ellipse cx="0" cy="22" rx="62" ry="66" fill="none" stroke="${g}" stroke-width="11"/>
      <path d="M-16 -46 L0 -70 L16 -46 Z" fill="${g}"/><path d="M-22 -70 L0 -98 L22 -70 L0 -54 Z" fill="${s}" stroke="#c9a05a" stroke-width="2"/></g>`;
    case 'earring': return `<g ${t}><circle cx="0" cy="-70" r="9" fill="${g}"/><path d="M0 -61 V-38" stroke="${g}" stroke-width="4"/>
      <path d="M0 -40 C 34 -4 30 50 0 70 C -30 50 -34 -4 0 -40 Z" fill="none" stroke="${g}" stroke-width="8"/>
      <circle cx="0" cy="34" r="13" fill="${s}" stroke="#c9a05a" stroke-width="2"/></g>`;
    case 'pair': return shape('earring', id, x - 52, y, k * .9) + shape('earring', id, x + 52, y + 10, k * .9);
    case 'necklace': return `<g ${t}><path d="M-120 -110 C -110 20 -40 70 0 74 C 40 70 110 20 120 -110" fill="none" stroke="${g}" stroke-width="3.5"/>
      <path d="M0 74 V86" stroke="${g}" stroke-width="3"/><path d="M-15 86 L0 120 L15 86 Z" fill="${s}" stroke="#c9a05a" stroke-width="2"/></g>`;
    case 'bracelet': return `<g ${t}><ellipse cx="0" cy="0" rx="104" ry="52" fill="none" stroke="${g}" stroke-width="12"/>
      <ellipse cx="0" cy="0" rx="104" ry="52" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="2" stroke-dasharray="3 14"/>
      ${[-60, -20, 20, 60].map(cx => `<circle cx="${cx}" cy="${Math.round(Math.sqrt(1 - (cx / 104) ** 2) * 52)}" r="7" fill="${s}"/>`).join('')}</g>`;
    case 'set': return shape('necklace', id, x, y - 30, k * .9) + shape('ring', id, x + 150, y + 90, k * .55) + shape('earring', id, x - 150, y + 80, k * .6);
  }
}

/** Arte quadrada de produto (400 × 400). */
export function pieceArt(piece: Piece, tone: Tone, id: string) {
  const [a, b] = tones[tone];
  return `<svg viewBox="0 0 400 400" xmlns="http://www.w3.org/2000/svg" role="presentation">
  <defs>${gold(id)}${gem(id)}<radialGradient id="b${id}" cx=".5" cy=".42" r=".75"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient></defs>
  <rect width="400" height="400" fill="url(#b${id})"/>
  <ellipse cx="200" cy="330" rx="120" ry="12" fill="#000" opacity=".06"/>
  ${shape(piece, id, 200, piece === 'necklace' ? 190 : 200)}</svg>`;
}

/** Arte de banner: panorâmica (1920 × 800) ou de celular (1536 × 1024). */
export function bannerArt(piece: Piece, tone: Tone, id: string, mobile = false) {
  const [a, b] = tones[tone];
  const w = mobile ? 1536 : 1920, h = mobile ? 1024 : 800;
  const x = mobile ? w / 2 : w * .7, y = mobile ? h * .38 : h / 2, k = mobile ? 1.9 : 2.2;
  return `<svg viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice" role="presentation">
  <defs>${gold(id)}${gem(id)}<linearGradient id="b${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
  <rect width="${w}" height="${h}" fill="url(#b${id})"/>
  <circle cx="${x}" cy="${y}" r="${mobile ? 330 : 360}" fill="#fff" opacity="${tone === 'night' ? .04 : .28}"/>
  ${shape(piece, id, x, y, k)}</svg>`;
}
