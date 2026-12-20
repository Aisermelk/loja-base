import { noticeOrder } from '../catalog/order.ts';

// Extras › Avisos: frases curtas na faixa do topo da loja (uma por vez).
export type Notice = { id: string; text: string; link: string | null; position: number; active: number };

export async function notices(db: D1Database, onlyActive = false) {
  return (await db.prepare(`SELECT id,text,link,position,active FROM store_notices
    ${onlyActive ? 'WHERE active=1' : ''} ORDER BY ${noticeOrder} LIMIT 50`).all<Notice>()).results;
}
