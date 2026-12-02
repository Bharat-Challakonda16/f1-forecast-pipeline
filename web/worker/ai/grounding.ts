// Every number a text writes must appear in its facts (as given, or rounded to the
// precision the text uses). Port of src/f1_forecast/ai/grounding.py; same rules.
const ALWAYS_OK = new Set([0, 1, 2, 3, 10]);
const NUMBER = /(?<![A-Za-z_])-?\d+(?:[.,]\d+)?/g;

export function numbersInFacts(facts: unknown): number[] {
  const out: number[] = [];
  const walk = (x: unknown): void => {
    if (x === null || x === undefined || typeof x === "boolean") return;
    if (typeof x === "number") out.push(x);
    else if (typeof x === "string")
      for (const m of x.match(NUMBER) ?? []) out.push(parseFloat(m.replace(",", ".")));
    else if (Array.isArray(x)) x.forEach(walk);
    else if (typeof x === "object") Object.values(x as object).forEach(walk);
  };
  walk(facts);
  return out;
}

export function numbersInText(text: string): string[] {
  // thousands separators ("10,000") are one number
  const joined = text.replace(/(\d),(\d{3})\b/g, "$1$2");
  return (joined.match(NUMBER) ?? []).map((m) => m.replace(",", ""));
}

const roundTo = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

export function matches(token: string, allowed: number[]): boolean {
  const value = Math.abs(parseFloat(token));
  const decimals = token.includes(".") ? token.split(".")[1].length : 0;
  if (ALWAYS_OK.has(value)) return true;
  return allowed.some((a) => {
    const x = Math.abs(a);
    return roundTo(x, decimals) === roundTo(value, decimals) || Math.abs(x - value) < 1e-9;
  });
}

export function unsupportedNumbers(text: string, facts: unknown): string[] {
  const allowed = numbersInFacts(facts);
  return numbersInText(text).filter((t) => !matches(t, allowed));
}
