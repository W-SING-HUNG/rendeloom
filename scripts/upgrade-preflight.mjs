import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { migrationFiles, recordedMigrations, verifyDatabaseSchema } from '../server/schema.mjs';
import { privateDataPath } from '../server/private-path.mjs';

// Verify a named SQLite database against this distribution without applying migrations.
// A read transaction includes the committed WAL state; it is not an immutable-file read.
const result = {
  status: 'rejected', compatible: false, ready: false,
  source: null, target: null, pendingMigrations: [],
  checks: { integrity: 'not_checked', foreignKeys: 'not_checked', ledger: 'not_checked', schema: 'not_checked' },
  reason: null, message: null,
};
const refuse = (reason, message) => Object.assign(result, {
  status: 'rejected', compatible: false, ready: false, pendingMigrations: [], reason, message,
});
const classifySqlite = error => {
  const code = Number(error?.errcode) & 255;
  if (code === 5 || code === 6 || /\b(database is locked|database is busy|database table is locked)\b/i.test(error?.message || ''))
    return ['database_busy', 'SQLite could not obtain a consistent read. Stop the writer or inspect a verified snapshot.'];
  if (code === 11 || code === 26)
    return ['integrity_failed', 'SQLite could not read a valid database.'];
  return ['database_unavailable', 'SQLite could not complete the read. Check file access and its journal files.'];
};

async function check(args) {
  let known;
  try {
    known = migrationFiles();
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    // A missing last migration must never make an older database appear ready.
    // The release manifest also ships in the Docker runtime's server directory.
    const manifest = JSON.parse(readFileSync(new URL('../server/distribution-files.json', import.meta.url), 'utf8'));
    if (!Array.isArray(manifest) || manifest.some(name => typeof name !== 'string')) throw Error('Incomplete release');
    const expected = manifest.filter(name => name.startsWith('drizzle/') && /\.sql$/i.test(name)).map(name => name.slice(8));
    const actual = readdirSync(new URL('../drizzle/', import.meta.url), { withFileTypes: true })
      .filter(entry => /\.sql$/i.test(entry.name));
    const actualNames = actual.map(entry => entry.name).sort();
    const exact = (left, right) => left.length === right.length && left.every((name, i) => name === right[i]);
    if (typeof version !== 'string' || expected.length < 2 ||
        expected.some((name, i) => !/^\d+_[^/\\]+\.sql$/.test(name) || Number(name.split('_')[0]) !== i + 1) ||
        actual.some(entry => !entry.isFile()) || !exact(expected, known) || !exact(expected, actualNames))
      throw Error('Incomplete release');
    // Check that even pending migration files are present and readable before
    // deciding compatibility. Authenticity is established by the release ZIP's checksum.
    for (const name of expected) if (!readFileSync(new URL('../drizzle/' + name, import.meta.url), 'utf8').trim())
      throw Error('Incomplete release');
    result.target = { release: version, migrationCount: known.length, latestMigration: known.at(-1) };
  } catch {
    return refuse('target_unavailable', 'Use a complete RendeLoom distribution.');
  }
  if (args.length !== 1 || !args[0] || args[0] === ':memory:' || args[0].startsWith('-'))
    return refuse('invalid_arguments', 'Usage: node scripts/upgrade-preflight.mjs /private/database.sqlite');
  let path;
  try {
    const input = resolve(args[0]);
    const file = await lstat(input);
    if (!file.isFile() || file.isSymbolicLink() || file.nlink !== 1)
      return refuse('invalid_path', 'Choose an existing private regular SQLite file without aliases.');
    path = await privateDataPath(input, { journals: true, singleLink: true });
  } catch (error) {
    return error.code === 'ENOENT'
      ? refuse('file_missing', 'The database file does not exist.')
      : refuse('invalid_path', 'Choose an accessible private SQLite file with regular journal paths.');
  }

  let db, stage = 'integrity';
  try {
    db = new DatabaseSync(path, { readOnly: true });
    db.exec('PRAGMA busy_timeout=5000; PRAGMA query_only=ON; BEGIN');
    const integrity = db.prepare('PRAGMA integrity_check').all();
    if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') {
      result.checks.integrity = 'failed';
      return refuse('integrity_failed', 'SQLite integrity check failed.');
    }
    result.checks.integrity = 'ok';
    stage = 'foreignKeys';
    if (db.prepare('PRAGMA foreign_key_check').get()) {
      result.checks.foreignKeys = 'failed';
      return refuse('foreign_keys_failed', 'SQLite foreign-key check failed.');
    }
    result.checks.foreignKeys = 'ok';
    stage = 'ledger';
    let applied;
    try { applied = recordedMigrations(db, known); }
    catch (error) {
      // Do not expose database-supplied object names or runtime error details.
      if (error.code) throw error;
      result.checks.ledger = 'failed';
      return refuse('ledger_unrecognized', 'The migration ledger is missing, newer, incomplete or unrecognized. Use its matching release.');
    }
    if (applied.length < 2) {
      result.checks.ledger = 'failed';
      return refuse('ledger_incomplete', 'The database does not contain a complete supported release.');
    }
    result.checks.ledger = 'ok';
    result.source = { migrationCount: applied.length, latestMigration: applied.at(-1) };
    stage = 'schema';
    try { verifyDatabaseSchema(db); }
    catch (error) {
      if (error.code) throw error;
      result.checks.schema = 'failed';
      return refuse('schema_mismatch', 'The actual database structure differs from its recorded release.');
    }
    result.checks.schema = 'ok';
    db.exec('COMMIT');
    const pendingMigrations = known.slice(applied.length);
    const ready = pendingMigrations.length === 0;
    Object.assign(result, {
      status: ready ? 'ready' : 'migration_required', compatible: true, ready, pendingMigrations,
      reason: ready ? 'target_schema_ready' : 'pending_migrations',
      message: ready
        ? 'The inspected schema matches this release.'
        : 'The inspected schema is a supported earlier release. Apply the listed migrations to an independent copy first.',
    });
  } catch (error) {
    result.checks[stage] = 'failed';
    return refuse(...classifySqlite(error));
  } finally { db?.close(); }
}

try { await check(process.argv.slice(2)); }
catch { refuse('preflight_unavailable', 'The preflight could not be completed.'); }
console.log(JSON.stringify(result));
process.exitCode = result.status === 'ready' ? 0 : result.status === 'migration_required' ? 2 : 1;
