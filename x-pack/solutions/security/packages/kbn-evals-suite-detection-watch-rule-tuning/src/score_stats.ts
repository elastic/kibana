/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Pure score statistics. A mean without a confidence interval invites
 * over-reading: at n=3 examples x 3 reps, one example flipping moves a dataset
 * mean by 0.33. Every reported number here carries its own resolution limit.
 */

export interface ScoreStats {
  n: number;
  mean: number;
  std: number;
  /** Half-width of the 95% CI on the mean (Student's t). */
  ci95: number;
  /** true when every observed score is identical AND at an extreme — the
   *  evaluator contributed no discriminating signal in this run. */
  saturated: boolean;
  naCount: number;
}

/** Two-sided 95% Student's t values for 1 to 30 degrees of freedom. */
const T_95 = [
  12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145,
  2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048,
  2.045, 2.042,
];

/** Above the table, the first terms of the expansion around the normal value, exact to 3 decimals. */
const criticalValue = (degreesOfFreedom: number): number => {
  const z = 1.96;
  return (
    T_95[degreesOfFreedom - 1] ??
    z +
      (z ** 3 + z) / (4 * degreesOfFreedom) +
      (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * degreesOfFreedom ** 2)
  );
};

export const computeScoreStats = (scores: Array<number | null>): ScoreStats => {
  const scored = scores.filter((s): s is number => s != null);
  const n = scored.length;
  const naCount = scores.length - n;
  if (n === 0) {
    return { n: 0, mean: NaN, std: NaN, ci95: NaN, saturated: false, naCount };
  }
  const mean = scored.reduce((a, b) => a + b, 0) / n;
  const variance = n > 1 ? scored.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1) : 0;
  const std = Math.sqrt(variance);
  // One observation has no spread to estimate: no interval, rather than a zero-width one.
  const ci95 = n > 1 ? (criticalValue(n - 1) * std) / Math.sqrt(n) : NaN;
  const allSame = scored.every((s) => s === scored[0]);
  const atExtreme = scored[0] === 0 || scored[0] === 1;
  return { n, mean, std, ci95, saturated: allSame && atExtreme, naCount };
};

/**
 * Two arms are distinguishable only when their CI bands do not overlap. With
 * small n this correctly reports "no difference" for deltas that eyeballing a
 * means table would call a regression or an improvement.
 */
export const areDistinguishable = (
  a: ScoreStats,
  b: ScoreStats
): { distinguishable: boolean; note: string } => {
  if (a.n === 0 || b.n === 0) {
    return { distinguishable: false, note: 'one arm has no scored examples' };
  }
  if (a.n === 1 || b.n === 1) {
    return { distinguishable: false, note: 'one arm has a single observation, so no interval' };
  }
  const gap = Math.abs(a.mean - b.mean);
  const band = a.ci95 + b.ci95;
  if (gap > band) {
    return {
      distinguishable: true,
      note: `delta ${gap.toFixed(3)} exceeds combined CI ${band.toFixed(3)}`,
    };
  }
  return {
    distinguishable: false,
    note: `delta ${gap.toFixed(3)} within combined CI ${band.toFixed(
      3
    )} — not resolvable at this n`,
  };
};

/**
 * Paired per-example delta: for each example scored in both arms, the score
 * difference removes example difficulty as a variance source. Typically halves
 * the n needed versus comparing dataset means.
 */
export const pairedDeltas = (
  aByExample: Map<string, number | null>,
  bByExample: Map<string, number | null>
): { deltas: number[]; pairedIds: string[]; skippedIds: string[] } => {
  const deltas: number[] = [];
  const pairedIds: string[] = [];
  const skippedIds: string[] = [];
  for (const id of new Set([...aByExample.keys(), ...bByExample.keys()])) {
    const aScore = aByExample.get(id);
    const bScore = bByExample.get(id);
    if (aScore == null || bScore == null) {
      skippedIds.push(id);
    } else {
      deltas.push(aScore - bScore);
      pairedIds.push(id);
    }
  }
  return { deltas, pairedIds, skippedIds };
};
