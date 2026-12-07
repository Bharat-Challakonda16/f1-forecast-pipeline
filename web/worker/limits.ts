// The daily limits for the AI features (pure rules; limiter.ts stores the counts).
export const FEATURES = {
  chat: { visitor: 20, site: 300 },
  whatif: { visitor: 10, site: 150 },
  whatif_explain: { visitor: 10, site: 150 },
  rules: { visitor: 15, site: 200 },
  commentary: { visitor: 15, site: 300 },
  learn: { visitor: 25, site: 400 },
} as const;
export type Feature = keyof typeof FEATURES;

export interface Gate { ok: boolean; reason?: string }

export function decide(
  f: Feature,
  used: { visitor: number; site: number; usd: number },
  capUsd: number,
): Gate {
  if (used.usd >= capUsd)
    return { ok: false, reason: "The site's AI budget for today is used up. Try again tomorrow." };
  if (used.site >= FEATURES[f].site)
    return { ok: false, reason: "The site's daily limit for this feature is reached. Try again tomorrow." };
  if (used.visitor >= FEATURES[f].visitor)
    return { ok: false, reason: `You've used your ${FEATURES[f].visitor} tries for today. Thanks for playing!` };
  return { ok: true };
}

export const today = () => new Date().toISOString().slice(0, 10);
