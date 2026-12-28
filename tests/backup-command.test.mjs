import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { openDatabase } from "../server/database.mjs";

test("self-host backup command snapshots live WAL data, verifies it and refuses overwrite", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "rendeloom-admin-"));
  const livePath = join(path, "main.sqlite"),
    snapPath = join(path, "snapshot.sqlite"),
    invalid = join(path, "bad.sqlite");
  const db = openDatabase(livePath);
  t.after(async () => {
    db.close();
    await rm(path, { recursive: true, force: true });
  });
  const root = new URL("../", import.meta.url),
    env = { ...process.env, DATABASE_PATH: livePath };
  db.prepare(
    "INSERT INTO users(id,email,name,password_salt,password_hash,password_rounds,recovery_hash,created_at) VALUES(?,?,?,?,?,?,?,?)",
  )
    .bind(
      "fixture-id",
      "fixture@example.test",
      "Demo",
      "fake-salt",
      "fake-hash",
      1,
      "fake-recovery",
      1234,
    )
    .run();
  const r = execFileSync(
    process.execPath,
    ["scripts/backup.mjs", "create", snapPath],
    { cwd: root, env, encoding: "utf8" },
  );
  assert.equal(JSON.parse(r).snapshot, "created");
  assert(!r.includes("fixture@example.test"));
  const data = await readFile(snapPath);
  if (process.platform !== "win32")
    assert.equal((await stat(snapPath)).mode & 0o777, 0o600);
  const verify = execFileSync(
    process.execPath,
    ["scripts/backup.mjs", "verify", snapPath],
    { cwd: root, env, encoding: "utf8" },
  );
  assert.equal(JSON.parse(verify).integrity, "ok");
  const duplicate = spawnSync(
    process.execPath,
    ["scripts/backup.mjs", "create", snapPath],
    { cwd: root, env },
  );
  assert.equal(duplicate.status, 1);
  assert.deepEqual(await readFile(snapPath), data);
  const restored = openDatabase(snapPath);
  try {
    assert.equal(
      (
        await restored
          .prepare("SELECT name FROM users WHERE id=?")
          .bind("fixture-id")
          .first()
      ).name,
      "Demo",
    );
  } finally {
    restored.close();
  }
  await writeFile(invalid, "not sqlite");
  const bad = spawnSync(
    process.execPath,
    ["scripts/backup.mjs", "verify", invalid],
    { cwd: root, env },
  );
  assert.equal(bad.status, 1);
  assert(!bad.stdout.toString().includes('"integrity":"ok"'));
});
