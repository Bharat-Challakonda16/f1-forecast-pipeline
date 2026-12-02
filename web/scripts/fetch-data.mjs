// Copies the latest published forecast files (site_data/ on the `data` branch) into
// public/data for local development. In CI the deploy step copies site_data/ directly.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "public", "data");
const root = join(here, "..", "..");
const git = (...args) => execFileSync("git", args, { cwd: root, maxBuffer: 64 << 20 });

git("fetch", "-q", "origin", "data");
const files = git("ls-tree", "--name-only", "origin/data", "site_data/")
  .toString()
  .split("\n")
  .filter((f) => f.endsWith(".json"));
mkdirSync(out, { recursive: true });
for (const f of files) {
  writeFileSync(join(out, f.replace("site_data/", "")), git("show", `origin/data:${f}`));
}
console.log(`${files.length} files -> public/data`);
