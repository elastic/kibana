/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Natural log of the gamma function (Lanczos approximation, g = 7). */
const logGamma = (x: number): number => {
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61503916999185, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  const z = x - 1;
  let sum = c[0];
  for (let i = 1; i < 9; i++) sum += c[i] / (z + i);
  const t = z + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(sum);
};

const logChoose = (n: number, k: number): number =>
  logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);

/** P(X >= k) for X ~ Binomial(n, p), with n and k rounded to whole counts. */
export const binomialUpperTail = (k: number, n: number, p: number): number => {
  const trials = Math.round(n);
  const successes = Math.round(k);
  if (successes <= 0) return 1;
  if (successes > trials) return 0;
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  let total = 0;
  for (let i = successes; i <= trials; i++) {
    const term = Math.exp(logChoose(trials, i) + i * Math.log(p) + (trials - i) * Math.log(1 - p));
    total += term;
    if (term < total * 1e-12) break;
  }
  return Math.min(1, total);
};

/** P(X <= k) for X ~ Poisson(lambda), with k rounded to a whole count. */
export const poissonLowerTail = (k: number, lambda: number): number => {
  const count = Math.round(k);
  if (count < 0) return 0;
  if (lambda <= 0) return 1;
  let total = 0;
  for (let i = 0; i <= count; i++)
    total += Math.exp(i * Math.log(lambda) - lambda - logGamma(i + 1));
  return Math.min(1, total);
};

export const median = (values: readonly number[]): number => {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** Median absolute deviation, unscaled. */
export const mad = (values: readonly number[]): number => {
  const center = median(values);
  return median(values.map((value) => Math.abs(value - center)));
};
