import { noticeOrder } from '../catalog/order.ts';

// Extras › Avisos: frases curtas na faixa do topo da loja (uma por vez).
export type Notice = { id: string; text: string; link: string | null; position: number; active: number;
  /** Fim opcional em UTC (2026-12-27T23:59:00Z): mostra a contagem regressiva e some sozinho quando termina. */
  ends_at: string | null };

/** Horário de Brasília (UTC−3, sem horário de verão) ↔ UTC, para o campo "Termina em" do painel. */
export const brasiliaToUtc = (local: string) => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return undefined;
  const date = new Date(local + ':00-03:00');
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString().slice(0, 19) + 'Z';
};
export const utcToBrasilia = (utc: string | null) => utc ? new Date(Date.parse(utc) - 3 * 3600e3).toISOString().slice(0, 16) : '';

export async function notices(db: D1Database, onlyActive = false) {
  return (await db.prepare(`SELECT id,text,link,position,active,ends_at FROM store_notices
    ${onlyActive ? "WHERE active=1 AND (ends_at IS NULL OR ends_at > strftime('%Y-%m-%dT%H:%M:%SZ','now'))" : ''} ORDER BY ${noticeOrder} LIMIT 50`).all<Notice>()).results;
}
