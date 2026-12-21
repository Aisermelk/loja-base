// Banco em memória com todas as migrações, no formato do D1 (prepare/bind/first/all/run/batch).
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const directory = new URL('../../migrations/', import.meta.url);
export function fixture(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  for (const name of readdirSync(directory).filter(name => name.endsWith('.sql')).sort())
    sqlite.exec(readFileSync(new URL(name, directory), 'utf8'));
  const db = {
    prepare(sql) {
      const query = sqlite.prepare(sql);
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        first(key) { const row = query.get(...values) ?? null; return key ? row?.[key] : row; },
        all() { return { results: query.all(...values) }; },
        run() { return { meta: query.run(...values) }; },
        reader: /^\s*(SELECT|WITH)/i.test(sql),
      };
    },
    batch(statements) {
      sqlite.exec('BEGIN');
      try { const result = statements.map(statement => statement.reader ? statement.all() : statement.run()); sqlite.exec('COMMIT'); return result; }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
  return { sqlite, db };
}
export const form = values => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) [value].flat().forEach(item => data.append(key, item));
  return data;
};

