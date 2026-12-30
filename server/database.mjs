import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {migrationFiles,migrationSource,recordedMigrations,verifyDatabaseSchema} from "./schema.mjs";

export function openDatabase(path = ":memory:") {
  if (path !== ":memory:")
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const sqlite = new DatabaseSync(path);
  try{
    // Install the busy timeout before any journal operation. Check and apply the
    // migration ledger only under the same write lock; concurrent startup cannot
    // see a stale "not applied" record and execute an ALTER twice.
    sqlite.exec("PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON;PRAGMA journal_mode=WAL;");
    sqlite.exec("BEGIN IMMEDIATE");
    try{
      sqlite.exec("CREATE TABLE IF NOT EXISTS rl_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
      const files=migrationFiles();
      const applied=recordedMigrations(sqlite,files);
      verifyDatabaseSchema(sqlite,{minimum:0});
      for(const file of files.slice(applied.length)){
        sqlite.exec(migrationSource(file));
        sqlite.prepare("INSERT INTO rl_migrations (name) VALUES (?)").run(file);
      }
      if(applied.length<files.length)verifyDatabaseSchema(sqlite);
      sqlite.exec("COMMIT");
    }catch(error){sqlite.exec("ROLLBACK");throw error;}
  }catch(error){sqlite.close();throw error;}
  function result(results = [], changes = 0, last = 0) {
    return {
      success: true,
      results,
      meta: { changes, last_row_id: Number(last) },
    };
  }
  function prep(sql, args = []) {
    const stmt = () => sqlite.prepare(sql);
    function exec() {
      const s = stmt();
      if (s.columns().length) return result(s.all(...args));
      const r = s.run(...args);
      return result([], Number(r.changes), r.lastInsertRowid);
    }
    return {
      bind: (...v) => prep(sql, v),
      first: async (col) => {
        const row = stmt().get(...args);
        return col === undefined ? row || null : (row?.[col] ?? null);
      },
      all: async () => exec(),
      run: async () => exec(),
      // Nonessential metadata may skip a contended write instead of blocking
      // a valid authenticated read. No other statement uses this opt-in path.
      tryRun: async () => {
        const timeout = sqlite.prepare("PRAGMA busy_timeout").get().timeout;
        sqlite.exec("PRAGMA busy_timeout=0");
        try {
          return exec();
        } catch (error) {
          const code = Number(error.errcode) & 0xff;
          if (error.code === "ERR_SQLITE_ERROR" && (code === 5 || code === 6))
            return null;
          throw error;
        } finally {
          sqlite.exec("PRAGMA busy_timeout=" + timeout);
        }
      },
      raw: async () =>
        stmt()
          .all(...args)
          .map((r) => Object.values(r)),
      // Only application-owned SELECT statements can use a read transaction.
      // WITH, PRAGMA and DML (including RETURNING) take the conservative path.
      _select: /^\s*SELECT\b/i.test(sql),
      _exec: exec,
    };
  }
  return {
    prepare: (sql) => prep(sql),
    batch: async (arr) => {
      // A WAL read transaction gives all SELECTs one committed snapshot,
      // without competing with an active writer for the sole write lock.
      // Mixed and write batches still reserve the lock before their first read.
      sqlite.exec(arr.every(st => st._select === true) ? "BEGIN DEFERRED" : "BEGIN IMMEDIATE");
      try {
        const out = arr.map((st) => st._exec());
        sqlite.exec("COMMIT");
        return out;
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
    },
    close: () => sqlite.close(),
  };
}
