/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RunSummary, StrategyRunSummary } from '../../../common/run_summary';
import type { DetectionStrategyDescriptor } from '../strategies/types';
import { computeHealth, type HealthInputs } from './compute_health';
import { MINUTE_MS } from '../../../common/time';

const NOW = Date.parse('2026-11-26T10:00:00.000Z');

const DESCRIPTOR: DetectionStrategyDescriptor = {
  id: 'known_failures',
  version: 1,
  name: 'Known failures',
  description: 'Rows the knowledge indicators match',
  cadence_minutes: 5,
  settle_minutes: 1,
  daily_new_event_cap: 10,
};

/** A run that ended `minutesAgo` before NOW after `durationMinutes`, with Known failures due. */
const createSummary = ({
  minutesAgo,
  durationMinutes = 0,
  strategy = {},
}: {
  minutesAgo: number;
  durationMinutes?: number;
  strategy?: Partial<StrategyRunSummary>;
}): RunSummary => {
  const endedAt = new Date(NOW - minutesAgo * MINUTE_MS).toISOString();
  return {
    '@timestamp': endedAt,
    run_id: `run-${minutesAgo}`,
    space_id: 'default',
    started_at: new Date(NOW - (minutesAgo + durationMinutes) * MINUTE_MS).toISOString(),
    duration_ms: durationMinutes * MINUTE_MS,
    status: strategy.error === undefined ? 'ok' : 'failed',
    strategies: [
      {
        id: DESCRIPTOR.id,
        from: 0,
        to: 0,
        signals: 1,
        breached: 1,
        skipped_minutes: 0,
        notes: [],
        ...strategy,
      },
    ],
  };
};

const healthyInputs = (overrides: Partial<HealthInputs> = {}): HealthInputs => ({
  now: NOW,
  descriptors: [DESCRIPTOR],
  summaries: [
    createSummary({ minutesAgo: 1, strategy: { notes: ['newest run note'] } }),
    createSummary({ minutesAgo: 6, strategy: { notes: ['older run note'] } }),
  ],
  // The last window ended 6 minutes ago: 5 behind once the settle minute is taken off.
  processedUntil: new Map([[DESCRIPTOR.id, NOW - 6 * MINUTE_MS]]),
  isSetUp: true,
  isPaused: false,
  triagerCallsToday: 0,
  costTodayUsd: 0,
  ...overrides,
});

describe('computeHealth', () => {
  it('reports a healthy space with its strategy lag, last run and signals', () => {
    expect(computeHealth(healthyInputs())).toEqual({
      status: 'healthy',
      reasons: [],
      last_run_at: '2026-11-26T09:59:00.000Z',
      events_opened_last_hour: 0,
      triager_calls_today: 0,
      cost_today_usd: 0,
      strategies: [
        {
          id: 'known_failures',
          name: 'Known failures',
          last_run_at: '2026-11-26T09:59:00.000Z',
          lag_minutes: 5,
          consecutive_failures: 0,
          last_error: null,
          signals_last_hour: 2,
          last_run_notes: ['newest run note'],
        },
      ],
    });
  });

  it('assesses a run by when it ended and reports when it started', () => {
    // Started 9 minutes ago, ended 7: still inside the stalled threshold, which counts from the end.
    const health = computeHealth(
      healthyInputs({ summaries: [createSummary({ minutesAgo: 7, durationMinutes: 2 })] })
    );

    expect(health.status).toBe('healthy');
    expect(health.last_run_at).toBe('2026-11-26T09:51:00.000Z');
    expect(health.strategies[0].last_run_at).toBe('2026-11-26T09:51:00.000Z');
  });

  it('is degraded by a strategy more than three cadences behind, and not at exactly three', () => {
    const atThree = new Map([[DESCRIPTOR.id, NOW - 16 * MINUTE_MS]]);
    const pastThree = new Map([[DESCRIPTOR.id, NOW - 17 * MINUTE_MS]]);

    expect(computeHealth(healthyInputs({ processedUntil: atThree })).status).toBe('healthy');
    expect(computeHealth(healthyInputs({ processedUntil: pastThree }))).toMatchObject({
      status: 'degraded',
      reasons: ['Known failures is 16 minutes behind, more than 3 of its 5-minute cadences.'],
    });
  });

  it('is degraded by a strategy that failed its last three runs, counting from the newest', () => {
    const health = computeHealth(
      healthyInputs({
        summaries: [
          createSummary({ minutesAgo: 1, strategy: { error: 'ES|QL timed out' } }),
          createSummary({ minutesAgo: 6, strategy: { error: 'ES|QL timed out' } }),
          createSummary({ minutesAgo: 11, strategy: { error: 'source missing' } }),
          createSummary({ minutesAgo: 16 }),
          // Before the success, so not part of the streak.
          createSummary({ minutesAgo: 21, strategy: { error: 'older' } }),
        ],
      })
    );

    expect(health).toMatchObject({
      status: 'degraded',
      reasons: ['Known failures failed its last 3 runs: ES|QL timed out'],
      strategies: [{ consecutive_failures: 3, last_error: 'ES|QL timed out' }],
    });
  });

  it('is degraded by three runs in a row that threw before any strategy ran, busy runs aside', () => {
    const thrown = (minutesAgo: number): RunSummary => ({
      ...createSummary({ minutesAgo }),
      status: 'failed',
      error: 'state unreadable',
      strategies: [],
    });

    expect(
      computeHealth(
        healthyInputs({
          summaries: [
            thrown(1),
            { ...createSummary({ minutesAgo: 2 }), status: 'busy', strategies: [] },
            thrown(3),
            thrown(4),
          ],
        })
      )
    ).toMatchObject({
      status: 'degraded',
      reasons: ['The last 3 runs failed before any strategy ran: state unreadable'],
      // No strategy ran, so none of them failed.
      strategies: [{ consecutive_failures: 0 }],
    });
  });

  it('is stalled when no run ended in the last 7 minutes, and keeps the degraded reasons', () => {
    // A run that took the workflow's whole timeout, one minute after the last one ended.
    const atSeven = healthyInputs({ summaries: [createSummary({ minutesAgo: 7 })] });
    const health = computeHealth(
      healthyInputs({
        summaries: [createSummary({ minutesAgo: 8 })],
        processedUntil: new Map([[DESCRIPTOR.id, NOW - 30 * MINUTE_MS]]),
      })
    );

    expect(computeHealth(atSeven).status).toBe('healthy');
    expect(health).toMatchObject({
      status: 'stalled',
      reasons: [
        'No run in the last 7 minutes; the last one ended at 2026-11-26T09:52:00.000Z.',
        'Known failures is 29 minutes behind, more than 3 of its 5-minute cadences.',
      ],
    });
  });

  it('is stalled when only busy ticks ended since, as when a run never ends and holds the space', () => {
    const busy = (minutesAgo: number): RunSummary => ({
      ...createSummary({ minutesAgo }),
      status: 'busy',
      strategies: [],
    });

    expect(
      computeHealth(
        healthyInputs({ summaries: [busy(1), busy(2), createSummary({ minutesAgo: 8 })] })
      )
    ).toMatchObject({
      status: 'stalled',
      reasons: [
        'No run in the last 7 minutes; the last one ended at 2026-11-26T09:52:00.000Z. 2 tick(s) since found the space held by a run that has not ended.',
      ],
      last_run_at: '2026-11-26T09:52:00.000Z',
    });
  });

  it('is stalled when ticks are refused, and names the latest refusal instead of counting it as a run', () => {
    const refused = (minutesAgo: number, error: string): RunSummary => ({
      ...createSummary({ minutesAgo }),
      status: 'refused',
      error,
      strategies: [],
    });

    expect(
      computeHealth(
        healthyInputs({
          summaries: [
            refused(1, 'the space has no detection service account'),
            { ...createSummary({ minutesAgo: 2 }), status: 'busy', strategies: [] },
            refused(3, 'the account is not the one bound to this space'),
            createSummary({ minutesAgo: 8 }),
            refused(9, 'a refusal from before the last run'),
          ],
        })
      )
    ).toMatchObject({
      status: 'stalled',
      reasons: [
        'No run in the last 7 minutes; the last one ended at 2026-11-26T09:52:00.000Z. 1 tick(s) since found the space held by a run that has not ended. 2 tick(s) were refused; the latest: the space has no detection service account',
      ],
      last_run_at: '2026-11-26T09:52:00.000Z',
    });
  });

  it('is not set up, not stalled, in a space without a detection service account', () => {
    const health = computeHealth(
      healthyInputs({ summaries: [], processedUntil: new Map(), isSetUp: false })
    );

    expect(health).toMatchObject({
      status: 'not_set_up',
      reasons: ['The space has no detection service account.'],
      last_run_at: null,
      strategies: [{ last_run_at: null, lag_minutes: null, consecutive_failures: 0 }],
    });
  });
});
