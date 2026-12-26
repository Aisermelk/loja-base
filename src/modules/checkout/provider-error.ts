// Motivo de uma recusa do banco, para o registro de erros do Worker (Cloudflare › Workers › Logs).
// Guarda só o código HTTP e as mensagens do banco, cortadas, sem cabeçalhos nem chaves.
const keyLike = /\b(APP_USR|TEST)-[\w-]+|\$aact_[\w$-]+|\b[A-Za-z0-9_-]{32,}\b/g;
const texts = (value: unknown, depth = 0): string[] => {
  if (depth > 3 || value == null) return [];
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.slice(0, 5).flatMap(item => texts(item, depth + 1));
  if (typeof value === 'object') {
    const item = value as Record<string, unknown>;
    return ['message', 'error', 'code', 'description', 'cause', 'errors']
      .filter(key => key in item).flatMap(key => texts(item[key], depth + 1));
  }
  return typeof value === 'number' ? [String(value)] : [];
};

export async function providerError(provider: string, response: Response) {
  let detail = '';
  try {
    const raw = (await response.text()).slice(0, 4000);
    try { detail = texts(JSON.parse(raw)).join(' | '); } catch { detail = raw; }
  } catch { /* sem corpo */ }
  detail = detail.replace(keyLike, '[oculto]').replace(/\s+/g, ' ').trim().slice(0, 300);
  const message = `${provider} recusou (${response.status})${detail ? ': ' + detail : ''}`;
  console.error(message);
  return new Error(message);
}
