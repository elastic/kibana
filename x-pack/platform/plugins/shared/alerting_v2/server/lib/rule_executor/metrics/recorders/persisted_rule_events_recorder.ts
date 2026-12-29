/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { injectable } from 'inversify';
import type { MetricCollectorWriter, MetricRecorder, MetricRecorderContext } from '../types';
import { RULE_EXECUTION_COUNTERS, type RuleExecutionCounter } from '../counters';
import type { BulkIndexObservationError } from '../../types';
import {
  alertEventStatus,
  alertEventType,
  type AlertEventStatus,
  type AlertEventDocument,
} from '../../../../resources/datastreams/alert_events';

const EVENT_STATUS_COUNTER: Readonly<Record<AlertEventStatus, RuleExecutionCounter>> = {
  [alertEventStatus.breached]: RULE_EXECUTION_COUNTERS.breachedEventsGenerated,
  [alertEventStatus.recovered]: RULE_EXECUTION_COUNTERS.recoveredEventsGenerated,
  [alertEventStatus.no_data]: RULE_EXECUTION_COUNTERS.noDataEventsGenerated,
};

/**
 * Domain-aware {@link MetricRecorder} that translates a bulk-write
 * observation from `store_alert_events` into rule-event counters, all derived
 * from what actually landed in Elasticsearch (never from what a step built in
 * memory):
 *
 * - `ruleEventsGenerated` / `signalsGenerated` come straight from the persisted
 *   documents on `meta.observations.bulkIndexResult.docs` (the latter filtered
 *   by `type`).
 * - `breachedEventsGenerated` / `recoveredEventsGenerated` /
 *   `noDataEventsGenerated` partition those same docs by `status`, an
 *   orthogonal axis to `type` (a breached event can be a signal or an alert).
 * - `newEpisodesGenerated` is the one metric that needs a second input: which
 *   episodes are *new* is the director's knowledge, not a property of the doc.
 *   `DirectorStep` threads the freshly-opened episode ids on
 *   `state.newEpisodeIds`; here we count the *distinct* new `episode.id`s that
 *   landed in `docs`. Counting distinct ids (not docs) matters for single-series
 *   (ungrouped) rules, where many rule events of one run share one new episode
 *   id — that is one new episode, not one per row. A new episode whose rule
 *   event failed to index is absent from `docs`, so it is correctly not counted.
 *
 * Observes only `store_alert_events`, so the docs array is always an
 * `AlertEventDocument[]` at runtime (the emission-meta type widens to
 * `Record<string, unknown>` at the framework layer for reasons independent
 * of this recorder — see `EmissionObservations`). The narrow cast at
 * consumption is honest: the recorder's `observes` contract pins the
 * producer.
 */
const HTTP_CONFLICT = 409;

@injectable()
export class PersistedRuleEventsRecorder implements MetricRecorder {
  public readonly name = 'persisted_rule_events';
  public readonly observes = { stepName: 'store_alert_events' } as const;

  public record(collector: MetricCollectorWriter, { meta, state }: MetricRecorderContext): void {
    const bulkIndexResult = meta?.observations?.bulkIndexResult;
    if (!bulkIndexResult) {
      return;
    }

    const persistedDocs = bulkIndexResult.docs as readonly AlertEventDocument[];

    const deduplicatedCount = bulkIndexResult.errors.filter(isDeduplicationConflict).length;
    if (deduplicatedCount > 0) {
      collector.increment(RULE_EXECUTION_COUNTERS.ruleEventsDeduplicated, deduplicatedCount);
    }

    if (persistedDocs.length === 0) {
      return;
    }

    collector.increment(RULE_EXECUTION_COUNTERS.ruleEventsGenerated, persistedDocs.length);

    let signalsCount = 0;
    const statusCounts = new Map<RuleExecutionCounter, number>();
    const persistedEpisodeIds = new Set<string>();

    for (const doc of persistedDocs) {
      if (doc.type === alertEventType.signal) {
        signalsCount += 1;
      }

      const statusCounter = EVENT_STATUS_COUNTER[doc.status];

      if (statusCounter) {
        statusCounts.set(statusCounter, (statusCounts.get(statusCounter) ?? 0) + 1);
      }

      if (doc.alert) {
        persistedEpisodeIds.add(doc.alert.id);
      }
    }

    if (signalsCount > 0) {
      collector.increment(RULE_EXECUTION_COUNTERS.signalsGenerated, signalsCount);
    }

    for (const [counter, count] of statusCounts) {
      collector.increment(counter, count);
    }

    // Count episodes, not docs: a single-series rule writes many docs that share
    // one new episode id, and that is one new episode. A new episode counts once
    // if any of its docs landed, and not at all if they all failed to index.
    let newEpisodesCount = 0;
    for (const episodeId of new Set(state.newEpisodeIds)) {
      if (persistedEpisodeIds.has(episodeId)) {
        newEpisodesCount += 1;
      }
    }

    if (newEpisodesCount > 0) {
      collector.increment(RULE_EXECUTION_COUNTERS.newEpisodesGenerated, newEpisodesCount);
    }
  }
}

/**
 * Whether a bulk rejection is the expected outcome of rule-event
 * deduplication rather than a failure.
 *
 * `StoreAlertEventsStep` writes every deduplicable event with a
 * deterministic `_id` on a `create` op; when that `_id` already exists
 * Elasticsearch answers 409 (`version_conflict_engine_exception`). Those
 * rejections are duplicates the `FilterDuplicateEventsStep` pre-check could
 * not see (typically written earlier in the same run) and are counted into
 * `ruleEventsDeduplicated`, never into a failure metric. Matching on the
 * status code rather than the exception name keeps this file free of a
 * dependency on storage-service error strings.
 */
const isDeduplicationConflict = (error: BulkIndexObservationError): boolean =>
  error.details?.statusCode === HTTP_CONFLICT;
