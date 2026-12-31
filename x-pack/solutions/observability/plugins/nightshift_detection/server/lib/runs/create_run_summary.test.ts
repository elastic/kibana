/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StrategyRunResult } from '../../../common/tick';
import { createRunSummary } from './create_run_summary';

const STARTED_AT = Date.parse('2026-11-26T10:00:00.000Z');

const createStrategyResult = (id: string, error?: string, aborted?: true): StrategyRunResult => ({
  id,
  from: STARTED_AT - 300_000,
  to: STARTED_AT,
  signals: 0,
  breached: 0,
  skipped_minutes: 0,
  notes: [],
  ...(error !== undefined ? { error } : {}),
  ...(aborted ? { aborted } : {}),
});

const summarize = (strategies: StrategyRunResult[]) =>
  createRunSummary({
    runId: 'run-1',
    spaceId: 'default',
    startedAt: STARTED_AT,
    endedAt: STARTED_AT + 1_500,
    result: { run_id: 'run-1', status: 'completed', strategies },
  });

describe('createRunSummary', () => {
  it('reads as partial when some due strategies failed', () => {
    const summary = summarize([createStrategyResult('a'), createStrategyResult('b', 'timeout')]);

    expect(summary).toMatchObject({
      status: 'partial',
      duration_ms: 1_500,
      strategies: [{ id: 'a' }, { id: 'b', error: 'timeout' }],
    });
  });

  it('reads as failed when every due strategy failed', () => {
    expect(summarize([createStrategyResult('a', 'timeout')]).status).toBe('failed');
  });

  it('reads as ok when no strategy was due', () => {
    expect(summarize([]).status).toBe('ok');
  });

  it('records a partial run and its published backlog when triage reaches the deadline', () => {
    const summary = createRunSummary({
      runId: 'run-1',
      spaceId: 'default',
      startedAt: STARTED_AT,
      endedAt: STARTED_AT + 1_500,
      result: {
        run_id: 'run-1',
        status: 'completed',
        strategies: [],
        triage: {
          outcomes: {},
          events: { opened: 0, changed: 0, closed: 0 },
          judge: { calls: 0, template_fallbacks: 0 },
          published_signals: 1,
          waiting: 2,
          stopped: 'deadline',
        },
      },
    });

    expect(summary).toMatchObject({
      status: 'partial',
      published_signals: 1,
      triage_waiting: 2,
      triage_stop: 'deadline',
    });
  });

  it('reads as aborted when the cancellation made a strategy fail', () => {
    const summary = summarize([createStrategyResult('a'), createStrategyResult('b', 'gone', true)]);

    expect(summary.status).toBe('aborted');
  });

  it('reads a run that threw as failed', () => {
    const summary = createRunSummary({
      runId: 'run-1',
      spaceId: 'default',
      startedAt: STARTED_AT,
      endedAt: STARTED_AT + 1_500,
      error: new Error('availability check failed'),
    });

    expect(summary).toMatchObject({ status: 'failed', error: 'availability check failed' });
  });

  it.each([
    [20, 0],
    [25, 5],
  ])('with %i notes, counts the %i earliest and keeps the newest 20', (count, counted) => {
    const notes = Array.from({ length: count }, (_, index) => `note ${index}`);

    const [{ notes: stored }] = summarize([{ ...createStrategyResult('a'), notes }]).strategies;

    expect(stored).toEqual([
      ...(counted > 0 ? [`${counted} earlier notes not stored`] : []),
      ...notes.slice(counted),
    ]);
  });
});
