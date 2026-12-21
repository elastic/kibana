/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Positive Go-style duration used for `collect --drain` (ms, s, m, or h). */
const DRAIN_DURATION = /^(\d+)(ms|s|m|h)$/;

const UNIT_MS: Record<string, number> = {
  ms: 1,
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
};

/** Parses `5m`, `30s`, `1h`, or `500ms` into milliseconds. */
export const parseDrainMs = (value: string): number => {
  const match = value.trim().match(DRAIN_DURATION);
  if (!match) {
    throw new Error(`drain must be a duration like 5m, 30s or 1h; got "${value}"`);
  }
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error(`drain must be a positive duration; got "${value}"`);
  }
  return amount * UNIT_MS[match[2]];
};

/** Sleeps for a collect drain so in-flight Worker batches can finish after Geneve stops. */
export const sleepDrain = async (
  drain: string,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
): Promise<number> => {
  const ms = parseDrainMs(drain);
  await sleep(ms);
  return ms;
};
