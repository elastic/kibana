/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EngineHealth, EngineHealthStatus, StrategyHealth } from '../../../common/health';
import type { RunSummary } from '../../../common/run_summary';
import type { DetectionStrategyDescriptor } from '../strategies/types';

const ONE_MINUTE_MS = 60_000;
/** A space whose last run is older than this is stalled. */
export const STALLED_AFTER_MS = 5 * ONE_MINUTE_MS;
/** A strategy behind by more than this many of its cadences degrades the engine. */
const LAGGING_CADENCES = 3;
/** A strategy that failed this many runs in a row degrades the engine. */
const FAILURES_IN_A_ROW = 3;

/** Everything health is computed from; `summaries` cover the last hour, newest first. */
export interface HealthInputs {
  now: number;
  descriptors: DetectionStrategyDescriptor[];
  summaries: RunSummary[];
  /** The end of the last window each strategy covered, in epoch milliseconds. */
  processedUntil: Map<string, number>;
  /** Whether the space is bound to a detection service account. */
  isSetUp: boolean;
  /** Always false until #2086 can pause a space. */
  isPaused: boolean;
}

/** What `computeHealth` derives; the day's judge sums are added by the caller. */
export type ComputedHealth = Omit<EngineHealth, 'judge_calls_today' | 'cost_today_usd'>;

const getStrategyHealth = ({
  descriptor: { id, name, settle_minutes: settleMinutes },
  summaries,
  processedUntil,
  now,
}: {
  descriptor: DetectionStrategyDescriptor;
  summaries: RunSummary[];
  processedUntil: number | undefined;
  now: number;
}): StrategyHealth => {
  // A run that threw before it finished counts as a failed run of every strategy: none could run.
  const runs: Array<{ startedAt: string; signals: number; error?: string }> = summaries.flatMap(
    ({ started_at: startedAt, error, strategies }) =>
      error !== undefined
        ? [{ startedAt, error, signals: 0 }]
        : strategies
            .filter((run) => run.id === id)
            .map(({ signals, error: failure }) => ({ startedAt, signals, error: failure }))
  );
  const firstSuccess = runs.findIndex(({ error }) => error === undefined);

  return {
    id,
    name,
    last_run_at: runs[0]?.startedAt ?? null,
    lag_minutes:
      processedUntil === undefined
        ? null
        : // A tenth of a minute, so the degraded boundary is off by 3 seconds at most.
          Math.max(
            0,
            Math.round(((now - processedUntil) / ONE_MINUTE_MS - settleMinutes) * 10) / 10
          ),
    consecutive_failures: firstSuccess === -1 ? runs.length : firstSuccess,
    last_error: runs.find(({ error }) => error !== undefined)?.error ?? null,
    signals_last_hour: runs.reduce((sum, { signals }) => sum + signals, 0),
  };
};

/** Why a strategy degrades the engine, or nothing when it doesn't. */
const getDegradedReasons = ({
  health: { name, lag_minutes: lagMinutes, consecutive_failures: failures, last_error: lastError },
  cadenceMinutes,
}: {
  health: StrategyHealth;
  cadenceMinutes: number;
}): string[] => [
  ...(lagMinutes !== null && lagMinutes > LAGGING_CADENCES * cadenceMinutes
    ? [
        `${name} is ${lagMinutes} minutes behind, more than ${LAGGING_CADENCES} of its ${cadenceMinutes}-minute cadences.`,
      ]
    : []),
  ...(failures >= FAILURES_IN_A_ROW
    ? [`${name} failed its last ${failures} runs: ${lastError}`]
    : []),
];

const getStatus = ({
  isPaused,
  isSetUp,
  isStalled,
  isDegraded,
}: {
  isPaused: boolean;
  isSetUp: boolean;
  isStalled: boolean;
  isDegraded: boolean;
}): EngineHealthStatus => {
  if (isPaused) {
    return 'paused';
  }
  if (!isSetUp) {
    return 'not_set_up';
  }
  if (isStalled) {
    return 'stalled';
  }
  return isDegraded ? 'degraded' : 'healthy';
};

/**
 * The engine's health in a space, from its recent runs, its strategies' generator states and
 * whether the space is set up. Pure, so every rule is a unit test.
 */
export const computeHealth = ({
  now,
  descriptors,
  summaries,
  processedUntil,
  isSetUp,
  isPaused,
}: HealthInputs): ComputedHealth => {
  const evaluated = descriptors.map((descriptor) => ({
    cadenceMinutes: descriptor.cadence_minutes,
    health: getStrategyHealth({
      descriptor,
      summaries,
      processedUntil: processedUntil.get(descriptor.id),
      now,
    }),
  }));
  const strategies = evaluated.map(({ health }) => health);
  const degradedReasons = evaluated.flatMap(getDegradedReasons);
  const [latest] = summaries;
  const isStalled =
    latest === undefined || now - Date.parse(latest['@timestamp']) > STALLED_AFTER_MS;
  const status = getStatus({
    isPaused,
    isSetUp,
    isStalled,
    isDegraded: degradedReasons.length > 0,
  });
  const stalledReason =
    latest === undefined
      ? 'No run in the last hour.'
      : `No run in the last 5 minutes; the last one ended at ${latest['@timestamp']}.`;

  return {
    status,
    reasons: [
      ...(status === 'not_set_up' ? ['The space has no detection service account.'] : []),
      ...(status === 'stalled' ? [stalledReason] : []),
      ...(status === 'stalled' || status === 'degraded' ? degradedReasons : []),
    ],
    // A busy run did nothing, so it is not the space's last run.
    last_run_at: summaries.find((summary) => summary.status !== 'busy')?.started_at ?? null,
    events_opened_last_hour: summaries.reduce((sum, { events }) => sum + (events?.opened ?? 0), 0),
    strategies,
  };
};
