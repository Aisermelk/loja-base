// Dados de exemplo do modelo Tierra Atelier (joalheria fina).
// A estrutura segue o painel da loja-base, para ligar depois: Avisos, Destaques, Categorias e Produtos.
import type { Piece, Tone } from './art';

export const brand = {
  name: 'Tierra Atelier',
  tagline: 'Joias em ouro 18k feitas à mão',
  whatsapp: '#',
  instagram: '#',
};

export const notices = [
  'Frete grátis para todo o Brasil',
  'Até 10x sem juros no cartão',
  'Embalagem de presente em todas as peças',
];

export const menu = ['Novidades', 'Anéis', 'Brincos', 'Colares', 'Pulseiras', 'Alianças', 'Presentes'];

export const slides: { title: string; kicker: string; text: string; cta: string; piece: Piece; tone: Tone; dark?: boolean }[] = [
  { kicker: 'Nova coleção', title: 'Raízes', text: 'Ouro 18k com formas que lembram a terra, o barro e a pedra.', cta: 'Conhecer a coleção', piece: 'set', tone: 'sand' },
  { kicker: 'Alianças', title: 'Para sempre, sob medida', text: 'Gravação gratuita e ajuste de tamanho no ateliê.', cta: 'Ver alianças', piece: 'ring', tone: 'night', dark: true },
  { kicker: 'Presentes', title: 'Um brilho para guardar', text: 'Peças delicadas para presentear em qualquer data.', cta: 'Escolher presente', piece: 'pair', tone: 'clay' },
];

export const categories: { name: string; piece: Piece; tone: Tone }[] = [
  { name: 'Anéis', piece: 'ring', tone: 'ivory' },
  { name: 'Brincos', piece: 'pair', tone: 'sand' },
  { name: 'Colares', piece: 'necklace', tone: 'stone' },
  { name: 'Pulseiras', piece: 'bracelet', tone: 'clay' },
  { name: 'Alianças', piece: 'ring', tone: 'sand' },
  { name: 'Conjuntos', piece: 'set', tone: 'ivory' },
];

export type Product = { name: string; material: string; price: number; compare?: number; piece: Piece; tone: Tone; tag?: string };

export const launches: Product[] = [
  { name: 'Anel Solitário Duna', material: 'Ouro amarelo 18k e diamante', price: 3490, piece: 'ring', tone: 'ivory', tag: 'Novo' },
  { name: 'Brinco Gota Argila', material: 'Ouro amarelo 18k e topázio', price: 2190, piece: 'earring', tone: 'sand', tag: 'Novo' },
  { name: 'Colar Ponto de Luz Terra', material: 'Ouro amarelo 18k e diamante', price: 2790, piece: 'necklace', tone: 'stone' },
  { name: 'Pulseira Riviera Seixo', material: 'Ouro amarelo 18k e zircônias', price: 4890, piece: 'bracelet', tone: 'clay', tag: 'Exclusivo' },
];

export const favorites: Product[] = [
  { name: 'Brinco Argola Raiz', material: 'Ouro amarelo 18k', price: 1590, compare: 1890, piece: 'pair', tone: 'clay' },
  { name: 'Anel Aparador Trilha', material: 'Ouro amarelo 18k e diamantes', price: 2290, piece: 'ring', tone: 'stone' },
  { name: 'Colar Pingente Semente', material: 'Ouro amarelo 18k e pérola', price: 1990, piece: 'necklace', tone: 'ivory' },
  { name: 'Pulseira Elo Barro', material: 'Ouro amarelo 18k', price: 3290, compare: 3690, piece: 'bracelet', tone: 'sand' },
];

export const gifts: { label: string; piece: Piece; tone: Tone }[] = [
  { label: 'Até R$ 1.000', piece: 'pair', tone: 'ivory' },
  { label: 'Até R$ 2.000', piece: 'necklace', tone: 'sand' },
  { label: 'Até R$ 3.000', piece: 'ring', tone: 'clay' },
  { label: 'Acima de R$ 3.000', piece: 'bracelet', tone: 'stone' },
];

export const services = [
  { icon: 'truck', title: 'Frete grátis', text: 'Para todo o Brasil, com seguro' },
  { icon: 'card', title: 'Até 10x sem juros', text: 'Ou 5% de desconto no Pix' },
  { icon: 'swap', title: 'Troca em 30 dias', text: 'Primeira troca sem custo' },
  { icon: 'seal', title: 'Certificado de garantia', text: 'Ouro 18k e pedras certificadas' },
] as const;

export const footer = [
  { title: 'Atendimento', links: ['Fale conosco', 'Trocas e devoluções', 'Guia de tamanhos', 'Cuidados com as joias'] },
  { title: 'Ateliê', links: ['Nossa história', 'Joias sob medida', 'Gravação', 'Lojas'] },
  { title: 'Minha conta', links: ['Meus pedidos', 'Lista de desejos', 'Endereços'] },
];

export const money = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const installment = (value: number) => '10x de ' + money(Math.round(value / 10 * 100) / 100) + ' sem juros';
