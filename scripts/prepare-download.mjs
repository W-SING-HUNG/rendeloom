import { access, readFile } from "node:fs/promises";
const root = new URL("../", import.meta.url),
  p = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
try {
  await access(
    new URL("public/downloads/" + p.name + "-" + p.version + ".zip", root),
  );
} catch {
  await import("./release.mjs");
}
