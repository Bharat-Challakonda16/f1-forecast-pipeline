/// <reference lib="webworker" />
// Runs our Python simulator (src/f1_forecast/sim/web.py) in the browser with Pyodide, off
// the main thread so the page never freezes.
const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v0.27.2/full/";

type Msg = { id: number; fn: string; args: unknown[] };
type PyProxy = { call: (...a: unknown[]) => unknown };

let ready: Promise<{ web: Record<string, PyProxy>; info: string }> | null = null;

const report = (text: string) => postMessage({ status: text });

async function boot() {
  report("Downloading Python for your browser (first visit only)…");
  const { loadPyodide } = await import(/* @vite-ignore */ `${PYODIDE}pyodide.mjs`);
  const py = await loadPyodide({ indexURL: PYODIDE });
  report("Loading NumPy and pandas…");
  await py.loadPackage(["numpy", "pandas"]);
  report("Loading the simulator…");
  const [code, inputs, rules] = await Promise.all([
    fetch("/py/f1_forecast.json").then((r) => r.json()),
    fetch("/data/sim_inputs.json").then((r) => (r.ok ? r.text() : null)),
    fetch("/data/rules_lab.json").then((r) => (r.ok ? r.text() : null)),
  ]);
  if (!inputs) throw new Error("The simulator inputs aren't published yet.");
  for (const [path, text] of Object.entries(code as Record<string, string>)) {
    const full = `/lib/f1_forecast/${path}`;
    py.FS.mkdirTree(full.slice(0, full.lastIndexOf("/")));
    py.FS.writeFile(full, text);
  }
  py.runPython("import sys; sys.path.insert(0, '/lib')");
  const mod = py.pyimport("f1_forecast.sim.web");
  const web: Record<string, PyProxy> = {};
  for (const fn of ["load", "whatif", "replay", "predicted", "rules_effects", "rules_teams", "rules_race"])
    web[fn] = mod[fn];
  const info = web.load.call(null, inputs, rules) as string;
  report("");
  return { web, info };
}

self.onmessage = async (e: MessageEvent<Msg>) => {
  const { id, fn, args } = e.data;
  try {
    ready ??= boot();
    const { web, info } = await ready;
    const result = fn === "info" ? info : (web[fn].call(null, ...args) as string);
    postMessage({ id, result: JSON.parse(result) });
  } catch (err) {
    if (fn === "info") ready = null; // let the visitor retry a failed download
    postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};

export {};
