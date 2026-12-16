import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export function localProfileDatabase() {
  const db = new DatabaseSync(':memory:');
  const root = new URL('../../../drizzle/', import.meta.url);
  const journal = JSON.parse(readFileSync(new URL('meta/_journal.json', root), 'utf8'));
  for (const entry of journal.entries) {
    db.exec(readFileSync(new URL(entry.tag + '.sql', root), 'utf8'));
  }
  function prepare(sql, args = []) {
    return {
      bind: (...values) => prepare(sql, values),
      all: () => ({ results: db.prepare(sql).all(...args) }),
      run: () => ({ meta: db.prepare(sql).run(...args) }),
      inBatch: () => /^\s*SELECT/i.test(sql)
        ? { results: db.prepare(sql).all(...args) } : { results: [], meta: db.prepare(sql).run(...args) },
    };
  }
  return {
    prepare,
    batch(statements) {
      db.exec('BEGIN');
      try {
        const results = statements.map(statement => statement.inBatch());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
