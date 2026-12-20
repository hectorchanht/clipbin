// Minimal D1 shim over node:sqlite: applies the repo's real
// migrations (d1/migrations/*.sql, filename order) to an in-memory
// database and exposes the prepare/bind/first/run/all surface the
// Pages Functions use.
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATIONS_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'd1',
  'migrations',
);

// skip: migration filenames to leave out (simulates a production DB that
// never had them applied, for runtime-schema tests).
export function createTestDb({ skip = [] } = {}) {
  const raw = new DatabaseSync(':memory:');
  for (const f of readdirSync(MIGRATIONS_DIR).filter((x) => x.endsWith('.sql') && !skip.includes(x)).sort()) {
    raw.exec(readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8'));
  }
  return {
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...a) {
          args = a;
          return stmt;
        },
        async first() {
          const row = raw.prepare(sql).get(...args);
          return row === undefined ? null : row;
        },
        async run() {
          const r = raw.prepare(sql).run(...args);
          return {
            success: true,
            meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) },
          };
        },
        async all() {
          return { results: raw.prepare(sql).all(...args) };
        },
      };
      return stmt;
    },
    // D1 batch: statements run in order inside one transaction.
    async batch(stmts) {
      raw.exec('BEGIN');
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        raw.exec('COMMIT');
        return out;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
    // Test-only escape hatch for direct assertions on rows.
    _raw: raw,
  };
}
