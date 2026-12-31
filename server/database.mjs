import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {migrationFiles,migrationSource,recordedMigrations,verifyDatabaseSchema} from "./schema.mjs";

const lockTimeout = 5000;
const pause = new Int32Array(new SharedArrayBuffer(4));

function openWal(path) {
  // A journal-mode change can need an exclusive lock and SQLite may return
  // SQLITE_BUSY without invoking its busy handler to avoid a lock upgrade
  // deadlock. One PRAGMA can also encounter several locking events, restarting
  // SQLite's busy timeout at each. Make only this setup non-waiting; release
  // the contended connection and use one monotonic retry budget instead.
  // Never replay a migration or an application write.
  const deadline = performance.now() + lockTimeout;
  let retryDelay = 20;
  for (;;) {
    let sqlite;
    try {
      sqlite = new DatabaseSync(path, {timeout: 0});
      sqlite.exec("PRAGMA foreign_keys=ON;PRAGMA journal_mode=WAL;");
      sqlite.exec("PRAGMA busy_timeout=" + lockTimeout);
      return sqlite;
    } catch (error) {
      sqlite?.close();
      if (error.code !== "ERR_SQLITE_ERROR" || (Number(error.errcode) & 0xff) !== 5)
        throw error;
      const remaining = deadline - performance.now();
      if (remaining <= 0) throw error;
      // A short randomized backoff keeps simultaneous starters from retrying
      // in lockstep without busy-spinning or extending the deadline.
      const wait = retryDelay * (0.75 + Math.random() * 0.25);
      Atomics.wait(pause, 0, 0, Math.min(wait, remaining));
      if (performance.now() >= deadline) throw error;
      retryDelay = Math.min(100, retryDelay * 2);
    }
  }
}

export function openDatabase(path = ":memory:") {
  if (path !== ":memory:")
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const sqlite = openWal(path);
  try{
    const files = migrationFiles();
    const transaction = (mode, action) => {
      sqlite.exec("BEGIN " + mode);
      try {
        const result = action();
        sqlite.exec("COMMIT");
        return result;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    };
    // A current installation only needs a consistent read. A second worker
    // can start while another connection is committing ordinary application data.
    const current = transaction("DEFERRED", () => {
      const ledger = sqlite.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='rl_migrations'").get();
      if (!ledger || recordedMigrations(sqlite, files).length !== files.length) return false;
      verifyDatabaseSchema(sqlite);
      return true;
    });
    if (!current) transaction("IMMEDIATE", () => {
      // The read transaction has ended. Another worker may have completed the
      // upgrade; always read the ledger again under the exclusive writer lock.
      sqlite.exec("CREATE TABLE IF NOT EXISTS rl_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
      const applied = recordedMigrations(sqlite, files);
      verifyDatabaseSchema(sqlite, {minimum: 0});
      for (const file of files.slice(applied.length)) {
        sqlite.exec(migrationSource(file));
        sqlite.prepare("INSERT INTO rl_migrations (name) VALUES (?)").run(file);
      }
      if (applied.length < files.length) verifyDatabaseSchema(sqlite);
    });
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
      // Incidental maintenance may defer a contended write; user-requested
      // mutations continue to use the normal write timeout and error handling.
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
