/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Playwright settings shared by playwright.config.ts and the budget test, so
 * the test reads the shipped value instead of parsing the config source.
 */

import { HUNT_REPORTS_PER_PHASE, MAX_RULE_INTERVAL_MS, PER_HUNT_MS } from './harness/phases';

const PHASES = 3;

/**
 * The C1 wait (up to one rule interval, so the detection-engine alerts the
 * corpus count needs have landed) plus 3 phases x 19 reports x PER_HUNT_MS
 * (60s per hunt, a planning average: one hunt may take longer, as the Worker
 * runs up to 10 at once).
 */
export const HUNT_WATCH_MIN_TIMEOUT_MS =
  MAX_RULE_INTERVAL_MS + PER_HUNT_MS * HUNT_REPORTS_PER_PHASE * PHASES;

/**
 * The seeded sweep: the minimum (72 min), the shared slot-wait budget (20 min)
 * and headroom for seeding, ingest, scoring and cleanup.
 */
export const HUNT_WATCH_TIMEOUT_MS = 100 * 60_000;

/** Per-test timeout of the other Hunt Watch specs. */
export const HUNT_WATCH_SPECS_TIMEOUT_MS = 75 * 60_000;

/**
 * `createPlaywrightEvalsConfig` resolves `EVAL_REPETITIONS` before the
 * `repetitions` config value, so the config value alone does not pin anything.
 * The sweep runs once inside the Playwright task and the experiment task only
 * replays it, so any other count would publish one sweep as several
 * independent measurements. Overrides a global `EVAL_REPETITIONS` (the
 * pipelines export it for every suite) to 1 for this suite and reports it.
 */
export const pinSingleRepetition = (
  env: NodeJS.ProcessEnv,
  warn: (message: string) => void = (message) => {
    process.stderr.write(`${message}\n`);
  }
): void => {
  const requested = env.EVAL_REPETITIONS;
  if (requested !== undefined && requested !== '' && parseInt(requested, 10) !== 1) {
    warn(
      `[hunt-watch] ignoring EVAL_REPETITIONS=${requested}: the sweep is recorded once and replayed, so this suite always runs with repetitions=1`
    );
  }
  env.EVAL_REPETITIONS = '1';
};

/** `testIgnore` patterns that split `evals/` between the two playwright configs. */
export const SEEDED_RECALL_SPEC = /hunt_watch_seeded_recall\.spec\.ts$/;
export const NOT_SEEDED_RECALL_SPEC = /^(?!.*hunt_watch_seeded_recall\.spec\.ts$)/;
