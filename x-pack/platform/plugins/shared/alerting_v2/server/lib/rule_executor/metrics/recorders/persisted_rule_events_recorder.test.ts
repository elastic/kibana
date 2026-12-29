/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createAlertEvent, createRulePipelineState } from '../../test_utils';
import type { AlertEvent } from '../../../../resources/datastreams/alert_events';
import { MetricCollectorImpl } from '../metric_collector';
import { PersistedRuleEventsRecorder } from './persisted_rule_events_recorder';
import type { MetricRecorderContext } from '../types';
import type { BulkIndexObservationError } from '../../types';

describe('PersistedRuleEventsRecorder', () => {
  const startedAt = new Date('2025-01-01T00:00:00.000Z');
  let collector: MetricCollectorImpl;
  let recorder: PersistedRuleEventsRecorder;

  const buildContext = (overrides: Partial<MetricRecorderContext> = {}): MetricRecorderContext => ({
    state: createRulePipelineState(),
    stepName: 'store_alert_events',
    emissionIndex: 0,
    ...overrides,
  });

  const rejection = (document: Record<string, unknown>): BulkIndexObservationError => ({
    code: 'mapper_parsing_exception',
    message: 'failed to parse',
    details: { statusCode: 400 },
    index: '.rule-events',
    document,
  });

  const episodeEvent = (episodeId: string): AlertEvent =>
    createAlertEvent({ type: 'alert', alert: { id: episodeId, status: 'active' } });

  beforeEach(() => {
    collector = new MetricCollectorImpl({ executionId: 'e', startedAt });
    recorder = new PersistedRuleEventsRecorder();
  });

  it('observes only the store_alert_events step and is named persisted_rule_events', () => {
    expect(recorder.name).toBe('persisted_rule_events');
    expect(recorder.observes).toEqual({ stepName: 'store_alert_events' });
  });

  it('no-ops when the bulk-index observation is absent', () => {
    recorder.record(collector, buildContext());
    expect(collector.snapshot().counters).toEqual({});
  });

  it('no-ops when nothing was persisted (empty docs)', () => {
    const failed = createAlertEvent({ type: 'signal' });
    recorder.record(
      collector,
      buildContext({
        meta: {
          observations: {
            bulkIndexResult: {
              attempted: 1,
              docs: [],
              errors: [rejection(failed)],
            },
          },
        },
      })
    );

    expect(collector.snapshot().counters).toEqual({});
  });

  it('counts 409 conflicts as ruleEventsDeduplicated even when nothing else persisted', () => {
    const conflict = (document: Record<string, unknown>): BulkIndexObservationError => ({
      code: 'version_conflict_engine_exception',
      message: 'document already exists',
      details: { statusCode: 409 },
      index: '.rule-events',
      document,
    });

    recorder.record(
      collector,
      buildContext({
        meta: {
          observations: {
            bulkIndexResult: {
              attempted: 2,
              docs: [],
              errors: [conflict(createAlertEvent()), conflict(createAlertEvent())],
            },
          },
        },
      })
    );

    expect(collector.snapshot().counters).toEqual({ ruleEventsDeduplicated: 2 });
  });

  it('does not count non-conflict rejections as deduplicated', () => {
    recorder.record(
      collector,
      buildContext({
        meta: {
          observations: {
            bulkIndexResult: {
              attempted: 2,
              docs: [createAlertEvent({ type: 'alert' })],
              errors: [rejection(createAlertEvent())],
            },
          },
        },
      })
    );

    expect(collector.snapshot().counters).toEqual({
      ruleEventsGenerated: 1,
      breachedEventsGenerated: 1,
    });
  });

  it('increments ruleEventsGenerated and signalsGenerated when a signal-typed batch fully persists', () => {
    const persisted = [
      createAlertEvent({ type: 'signal' }),
      createAlertEvent({ type: 'signal' }),
      createAlertEvent({ type: 'signal' }),
    ];

    recorder.record(
      collector,
      buildContext({
        meta: {
          observations: {
            bulkIndexResult: { attempted: 3, docs: persisted, errors: [] },
          },
        },
      })
    );

    expect(collector.snapshot().counters).toEqual({
      ruleEventsGenerated: 3,
      signalsGenerated: 3,
      breachedEventsGenerated: 3,
    });
  });

  it('increments ruleEventsGenerated but not signalsGenerated for an alert-typed batch', () => {
    const persisted = [createAlertEvent({ type: 'alert' }), createAlertEvent({ type: 'alert' })];

    recorder.record(
      collector,
      buildContext({
        meta: {
          observations: {
            bulkIndexResult: { attempted: 2, docs: persisted, errors: [] },
          },
        },
      })
    );

    expect(collector.snapshot().counters).toEqual({
      ruleEventsGenerated: 2,
      breachedEventsGenerated: 2,
    });
  });

  it('counts only signal-typed docs in a mixed-type batch, ignoring what failed', () => {
    const persistedSignal1 = createAlertEvent({ type: 'signal' });
    const persistedAlert1 = createAlertEvent({ type: 'alert' });
    const failedSignal = createAlertEvent({ type: 'signal' });
    const persistedAlert2 = createAlertEvent({ type: 'alert' });

    recorder.record(
      collector,
      buildContext({
        meta: {
          observations: {
            bulkIndexResult: {
              attempted: 4,
              docs: [persistedSignal1, persistedAlert1, persistedAlert2],
              errors: [rejection(failedSignal)],
            },
          },
        },
      })
    );

    expect(collector.snapshot().counters).toEqual({
      ruleEventsGenerated: 3,
      signalsGenerated: 1,
      breachedEventsGenerated: 3,
    });
  });

  it('counts signals only from persisted docs when the batch is partially rejected', () => {
    const persistedA = createAlertEvent({ type: 'signal' });
    const failed = createAlertEvent({ type: 'signal' });
    const persistedB = createAlertEvent({ type: 'signal' });

    recorder.record(
      collector,
      buildContext({
        meta: {
          observations: {
            bulkIndexResult: {
              attempted: 3,
              docs: [persistedA, persistedB],
              errors: [rejection(failed)],
            },
          },
        },
      })
    );

    expect(collector.snapshot().counters).toEqual({
      ruleEventsGenerated: 2,
      signalsGenerated: 2,
      breachedEventsGenerated: 2,
    });
  });

  it('counts newEpisodesGenerated only for persisted docs whose episode was freshly opened', () => {
    const newA = episodeEvent('ep-new-1');
    const existing = episodeEvent('ep-existing');
    const newB = episodeEvent('ep-new-2');

    recorder.record(
      collector,
      buildContext({
        state: createRulePipelineState({ newEpisodeIds: ['ep-new-1', 'ep-new-2'] }),
        meta: {
          observations: {
            bulkIndexResult: { attempted: 3, docs: [newA, existing, newB], errors: [] },
          },
        },
      })
    );

    expect(collector.snapshot().counters).toEqual({
      ruleEventsGenerated: 3,
      newEpisodesGenerated: 2,
      breachedEventsGenerated: 3,
    });
  });

  it('does not count a new episode whose rule event failed to persist', () => {
    const persistedNew = episodeEvent('ep-new-1');
    const failedNew = episodeEvent('ep-new-2');

    recorder.record(
      collector,
      buildContext({
        state: createRulePipelineState({ newEpisodeIds: ['ep-new-1', 'ep-new-2'] }),
        meta: {
          observations: {
            bulkIndexResult: {
              attempted: 2,
              docs: [persistedNew],
              errors: [rejection(failedNew)],
            },
          },
        },
      })
    );

    expect(collector.snapshot().counters).toEqual({
      ruleEventsGenerated: 1,
      newEpisodesGenerated: 1,
      breachedEventsGenerated: 1,
    });
  });

  it('counts a single-series run that shares one new episode id across rows as one episode', () => {
    // A single-series (ungrouped) rule emits one rule event per returned row,
    // all sharing one freshly opened episode id. That is one new episode, not
    // one per row, so the counter must dedupe by episode id.
    const row1 = episodeEvent('ep-ungrouped');
    const row2 = episodeEvent('ep-ungrouped');
    const row3 = episodeEvent('ep-ungrouped');

    recorder.record(
      collector,
      buildContext({
        state: createRulePipelineState({ newEpisodeIds: ['ep-ungrouped'] }),
        meta: {
          observations: {
            bulkIndexResult: { attempted: 3, docs: [row1, row2, row3], errors: [] },
          },
        },
      })
    );

    expect(collector.snapshot().counters).toEqual({
      ruleEventsGenerated: 3,
      newEpisodesGenerated: 1,
      breachedEventsGenerated: 3,
    });
  });

  it('does not count new episodes when state carries none (e.g. a signal rule)', () => {
    const persisted = [createAlertEvent({ type: 'signal' })];

    recorder.record(
      collector,
      buildContext({
        state: createRulePipelineState(),
        meta: {
          observations: {
            bulkIndexResult: { attempted: 1, docs: persisted, errors: [] },
          },
        },
      })
    );

    expect(collector.snapshot().counters).toEqual({
      ruleEventsGenerated: 1,
      signalsGenerated: 1,
      breachedEventsGenerated: 1,
    });
  });

  it('sums repeated emissions across batches into the collector', () => {
    const signalBatch = [
      createAlertEvent({ type: 'signal' }),
      createAlertEvent({ type: 'signal' }),
    ];

    for (let i = 0; i < 3; i++) {
      recorder.record(
        collector,
        buildContext({
          meta: {
            observations: {
              bulkIndexResult: { attempted: 2, docs: signalBatch, errors: [] },
            },
          },
          emissionIndex: i,
        })
      );
    }

    expect(collector.snapshot().counters).toEqual({
      ruleEventsGenerated: 6,
      signalsGenerated: 6,
      breachedEventsGenerated: 6,
    });
  });

  it('partitions persisted docs by status into breached / recovered / no_data counters', () => {
    const persisted = [
      createAlertEvent({ type: 'alert', status: 'breached' }),
      createAlertEvent({ type: 'alert', status: 'breached' }),
      createAlertEvent({ type: 'alert', status: 'recovered' }),
      createAlertEvent({ type: 'alert', status: 'no_data' }),
    ];

    recorder.record(
      collector,
      buildContext({
        meta: {
          observations: {
            bulkIndexResult: { attempted: 4, docs: persisted, errors: [] },
          },
        },
      })
    );

    expect(collector.snapshot().counters).toEqual({
      ruleEventsGenerated: 4,
      breachedEventsGenerated: 2,
      recoveredEventsGenerated: 1,
      noDataEventsGenerated: 1,
    });
  });

  it('counts a doc with an unknown status in the total but in no status counter', () => {
    const known = createAlertEvent({ type: 'alert', status: 'breached' });
    const unknown = createAlertEvent({
      type: 'alert',
      // @ts-expect-error: this is a test case for an unknown status
      status: 'something_unexpected',
    });

    recorder.record(
      collector,
      buildContext({
        meta: {
          observations: {
            bulkIndexResult: { attempted: 2, docs: [known, unknown], errors: [] },
          },
        },
      })
    );

    expect(collector.snapshot().counters).toEqual({
      ruleEventsGenerated: 2,
      breachedEventsGenerated: 1,
    });
  });

  it('counts status only from persisted docs, ignoring what failed to index', () => {
    const persistedRecovered = createAlertEvent({ type: 'alert', status: 'recovered' });
    const failedRecovered = createAlertEvent({ type: 'alert', status: 'recovered' });

    recorder.record(
      collector,
      buildContext({
        meta: {
          observations: {
            bulkIndexResult: {
              attempted: 2,
              docs: [persistedRecovered],
              errors: [rejection(failedRecovered)],
            },
          },
        },
      })
    );

    expect(collector.snapshot().counters).toEqual({
      ruleEventsGenerated: 1,
      recoveredEventsGenerated: 1,
    });
  });

  it('counts a breached event regardless of whether it is a signal or an alert', () => {
    const persisted = [
      createAlertEvent({ type: 'signal', status: 'breached' }),
      createAlertEvent({ type: 'alert', status: 'breached' }),
    ];

    recorder.record(
      collector,
      buildContext({
        meta: {
          observations: {
            bulkIndexResult: { attempted: 2, docs: persisted, errors: [] },
          },
        },
      })
    );

    expect(collector.snapshot().counters).toEqual({
      ruleEventsGenerated: 2,
      signalsGenerated: 1,
      breachedEventsGenerated: 2,
    });
  });
});
