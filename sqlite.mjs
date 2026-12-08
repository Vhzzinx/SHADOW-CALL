import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';

export function openDb(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  function statement(sql, args = []) {
    const query = db.prepare(sql);
    return {
      bind: (...values) => statement(sql, values),
      first: async () => query.get(...args) ?? null,
      all: async () => ({results: query.all(...args)}),
      run: async () => ({meta: query.run(...args)})
    };
  }
  return {
    prepare: statement,
    async batch(statements) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const results = [];
        for (const query of statements) results.push(await query.run());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close: () => db.close()
  };
}
