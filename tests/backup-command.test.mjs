import { test } from "node:test";
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, rm, readFile, stat, symlink, writeFile } from "node:fs/promises";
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

test("backup destinations must remain outside the web and distribution directories", async t => {
  const tmp = await mkdtemp(join(tmpdir(), "rendeloom-private-backup-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  // Copy only the files used by the command to an isolated installation.
  const install = join(tmp, "install"), script = join(install, "scripts", "backup.mjs");
  for (const file of ["scripts/backup.mjs", "server/schema.mjs", "server/private-path.mjs", "drizzle"])
    await cp(new URL("../" + file, import.meta.url), join(install, file), { recursive: true });
  const live = join(install, "data", "rendeloom.sqlite");
  openDatabase(live).close();
  // Neither the current directory nor a custom DATABASE_PATH changes what is publishable.
  const create = (cwd, target, custom = true) => {
    const env = { ...process.env };
    if (custom) env.DATABASE_PATH = live;
    else delete env.DATABASE_PATH;
    return spawnSync(process.execPath, [script, "create", target], { cwd, env, encoding: "utf8" });
  };
  await mkdir(join(install, "public", "nested"), {recursive:true});
  await mkdir(join(install, "public-backups"));
  const privateFile = join(install, "public-backups", "before-upgrade.sqlite");
  // Mirrors the Docker runtime where dist/ is normally absent.
  assert.equal(create(tmp, privateFile, false).status, 0);
  for (const name of ["public", "dist"]) {
    const sub = join(install, name, "nested");
    await mkdir(sub, {recursive:true});
    const alias = join(tmp, name + "-alias");
    await symlink(sub, alias, process.platform === "win32" ? "junction" : "dir");
    for (const [cwd, target, result] of [
      [install, join(name, "nested", "a.sqlite"), join(sub, "a.sqlite")],
      [tmp, join(alias, "b.sqlite"), join(sub, "b.sqlite")]
    ]) {
      const attempt = create(cwd, target);
      assert.equal(attempt.status, 1);
      assert.match(attempt.stderr, /private backup directory/);
      await assert.rejects(stat(result), {code:"ENOENT"});
    }
  }
});
