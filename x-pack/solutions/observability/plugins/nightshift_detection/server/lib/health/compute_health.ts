/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EngineHealth, EngineHealthStatus, StrategyHealth } from '../../../common/health';
import type { HealthRunSummary } from '../runs/run_summary_store';
import type { DetectionStrategyDescriptor } from '../strategies/types';

const ONE_MINUTE_MS = 60_000;
/**
 * A space whose last run ended longer ago than this is stalled: a tick starts within a minute of
 * the last run ending and may take the workflow's whole five-minute timeout, plus a minute of margin.
 */
const STALLED_AFTER_MINUTES = 7;
/** A strategy behind by more than this many of its cadences degrades the engine. */
const LAGGING_CADENCES = 3;
/** A strategy, or the whole run, failing this many runs in a row degrades the engine. */
const FAILURES_IN_A_ROW = 3;

/** Everything health is computed from; `summaries` cover the last hour, newest first. */
export interface HealthInputs {
  now: number;
  descriptors: DetectionStrategyDescriptor[];
  summaries: HealthRunSummary[];
  /** The end of the last window each strategy covered, in epoch milliseconds. */
  processedUntil: Map<string, number>;
  /** Whether the space is bound to a detection service account. */
  isSetUp: boolean;
  /** Always false until #2086 can pause a space. */
  isPaused: boolean;
  /** Judge calls since midnight UTC. */
  judgeCallsToday: number;
  /** Judge cost since midnight UTC, in US dollars. */
  costTodayUsd: number;
}

/** How many items lead the list, newest first, before the first one that does not match. */
const countLeading = <T>(items: T[], isMatch: (item: T) => boolean): number => {
  const firstMiss = items.findIndex((item) => !isMatch(item));
  return firstMiss === -1 ? items.length : firstMiss;
};

const getStrategyHealth = ({
  descriptor: { id, name, settle_minutes: settleMinutes },
  summaries,
  processedUntil,
  now,
}: {
  descriptor: DetectionStrategyDescriptor;
  summaries: HealthRunSummary[];
  processedUntil: number | undefined;
  now: number;
}): StrategyHealth => {
  const runs = summaries.flatMap(({ started_at: startedAt, strategies }) =>
    strategies.filter((run) => run.id === id).map((run) => ({ ...run, startedAt }))
  );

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
    consecutive_failures: countLeading(runs, ({ error }) => error !== undefined),
    last_error: runs.find(({ error }) => error !== undefined)?.error ?? null,
    signals_last_hour: runs.reduce((sum, { signals }) => sum + signals, 0),
    last_run_notes: runs[0]?.notes ?? [],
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

/**
 * Why the space is stalled. Busy ticks after the last finished run show the workflow still fires
 * while a run that never ends holds the space; refused ticks show it fires and the engine turns it
 * away, and the latest one says why.
 */
const getStalledReason = ({
  latest,
  busy: busyCount,
  refused,
}: {
  latest: HealthRunSummary | undefined;
  /** The busy ticks since the last finished run. */
  busy: number;
  /** The refused ticks since the last finished run, newest first. */
  refused: HealthRunSummary[];
}): string => {
  const lastRun =
    latest === undefined
      ? 'No run in the last hour.'
      : `No run in the last ${STALLED_AFTER_MINUTES} minutes; the last one ended at ${latest['@timestamp']}.`;
  const busy =
    busyCount === 0
      ? ''
      : ` ${busyCount} tick(s) since found the space held by a run that has not ended.`;
  const [lastRefusal] = refused;
  const refusals =
    lastRefusal === undefined
      ? ''
      : ` ${refused.length} tick(s) since were refused; the latest: ${lastRefusal.error}`;
  return `${lastRun}${busy}${refusals}`;
};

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

/** The engine's health in a space, from its recent runs, its strategies' generator states and whether the space is set up. */
export const computeHealth = ({
  now,
  descriptors,
  summaries,
  processedUntil,
  isSetUp,
  isPaused,
  judgeCallsToday,
  costTodayUsd,
}: HealthInputs): EngineHealth => {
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
  // A run that threw before any strategy ran fails the space, not a strategy. Busy and refused
  // ticks did nothing.
  const ran = summaries.filter(({ status }) => status !== 'busy' && status !== 'refused');
  const thrownInARow = countLeading(ran, ({ error }) => error !== undefined);
  const degradedReasons = [
    ...(thrownInARow >= FAILURES_IN_A_ROW
      ? [`The last ${thrownInARow} runs failed before any strategy ran: ${ran[0].error}`]
      : []),
    ...evaluated.flatMap(getDegradedReasons),
  ];
  // A run that never ends keeps the lock renewed and turns every tick busy, so busy ticks do not
  // count as runs here either, nor do refused ones.
  const [latest] = ran;
  const isStalled =
    latest === undefined ||
    now - Date.parse(latest['@timestamp']) > STALLED_AFTER_MINUTES * ONE_MINUTE_MS;
  const status = getStatus({
    isPaused,
    isSetUp,
    isStalled,
    isDegraded: degradedReasons.length > 0,
  });
  // Everything newer than the last run is a busy or refused tick.
  const sinceLastRun = summaries.slice(
    0,
    latest === undefined ? undefined : summaries.indexOf(latest)
  );
  const stalledReason = getStalledReason({
    latest,
    busy: sinceLastRun.filter(({ status: runStatus }) => runStatus === 'busy').length,
    refused: sinceLastRun.filter(({ status: runStatus }) => runStatus === 'refused'),
  });

  return {
    status,
    reasons: [
      ...(status === 'not_set_up' ? ['The space has no detection service account.'] : []),
      ...(status === 'stalled' ? [stalledReason] : []),
      ...(status === 'stalled' || status === 'degraded' ? degradedReasons : []),
    ],
    last_run_at: latest?.started_at ?? null,
    events_opened_last_hour: summaries.reduce((sum, { events }) => sum + (events?.opened ?? 0), 0),
    judge_calls_today: judgeCallsToday,
    cost_today_usd: costTodayUsd,
    strategies,
  };
};
