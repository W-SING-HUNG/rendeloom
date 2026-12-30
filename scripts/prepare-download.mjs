import { access, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { privateDataPath } from "../server/private-path.mjs";
const root = new URL("../", import.meta.url),
  p = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
await privateDataPath(process.env.DATABASE_PATH||fileURLToPath(new URL("data/rendeloom.sqlite",root)),{journals:true,singleLink:true});
try {
  for (const name of [p.name + "-" + p.version + ".zip", "SHA256SUMS-" + p.version + ".txt", "SHA256SUMS.txt"])
    await access(new URL("public/downloads/" + name, root));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  await import("./release.mjs");
}
