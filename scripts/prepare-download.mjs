import { access, readFile } from "node:fs/promises";
const root = new URL("../", import.meta.url),
  p = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
try {
  for (const name of [p.name + "-" + p.version + ".zip", "SHA256SUMS-" + p.version + ".txt", "SHA256SUMS.txt"])
    await access(new URL("public/downloads/" + name, root));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  await import("./release.mjs");
}
