// Packs the simulator's Python source (src/f1_forecast: sim + the feature helpers it
// imports) into public/py/f1_forecast.json, which the browser worker writes into Pyodide.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "..", "..", "src", "f1_forecast");
const files = ["__init__.py", "features/__init__.py", "features/field_model.py", "features/teammate_model.py"];
for (const f of readdirSync(join(src, "sim")).sort()) if (f.endsWith(".py")) files.push(`sim/${f}`);

const bundle = Object.fromEntries(files.map((f) => [f, readFileSync(join(src, f), "utf8")]));
const out = join(here, "..", "public", "py");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "f1_forecast.json"), JSON.stringify(bundle));
console.log(`${files.length} Python files -> public/py/f1_forecast.json`);
