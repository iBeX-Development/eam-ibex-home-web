import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export function localProfileDatabase() {
  const db = new DatabaseSync(':memory:');
  const migration = new URL('../../../drizzle/0015_vibration_workspace.sql', import.meta.url);
  db.exec(readFileSync(migration, 'utf8'));
  function prepare(sql, args = []) {
    return {
      bind: (...values) => prepare(sql, values),
      all: () => ({ results: db.prepare(sql).all(...args) }),
      run: () => ({ meta: db.prepare(sql).run(...args) }),
    };
  }
  return {
    prepare,
    batch(statements) {
      db.exec('BEGIN');
      try {
        const results = statements.map(statement => statement.all());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
