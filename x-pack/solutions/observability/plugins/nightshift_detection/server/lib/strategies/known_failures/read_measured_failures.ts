/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryLink } from '@kbn/significant-events-schema';
import { MAX_ROWS } from '../../rules/managed_rule_reader';
import type { GeneratorContext } from '../types';
import { getKnownFailureSeriesKey } from './compile_known_failure_query';
import { KNOWN_FAILURES_SETTINGS, KNOWN_FAILURES_STRATEGY_ID, RULE_RUN_SOURCE } from './constants';
import { getKnownFailureRuleId, getUnwatchableReason } from './known_failure_rule';
import type { KnownFailureMeasurement } from './known_failure_row';
import { measureStoredSeries, type SeriesMeasurement } from './series_statistics';
import {
  compileStoredSeriesCommands,
  decodeStoredSeries,
  type StoredSeries,
} from './stored_series';

const MINUTE_MS = 60_000;
/** Series measured between two yields to the event loop, so a big space does not stall Kibana. */
const SERIES_PER_YIELD = 200;

/** A watched knowledge indicator with what the tick measured of its stored series. */
export interface MeasuredKnownFailure {
  knowledgeIndicator: QueryLink;
  /** One measurement: the tick reads each series once, over its whole window. */
  measurements: KnownFailureMeasurement[];
}

/**
 * Each watched knowledge indicator with the measurement of its stored series, the notes on what
 * could not be measured, and whether the read hit its cap. One query rebuilds every series of the
 * space from the counts its rules stored; a series is keyed by the indicator's filter, so indicators
 * with the same filter share it.
 *
 * A series that does not reach back to its window's start is warming up: it is noted and not
 * judged, since its normal level and change point would come from part of the window. A series
 * whose newest count is old means its rule stopped running, and is noted instead of read as quiet.
 */
export async function readMeasuredFailures(context: GeneratorContext): Promise<{
  measured: MeasuredKnownFailure[];
  notes: string[];
  truncated: boolean;
}> {
  const { window, rules, abortSignal, cpsEnabled } = context;

  // 1. Joins the strategy's enabled rules with the knowledge indicators they watch.
  const { knowledgeIndicatorByRuleId, createdAtByRuleId, unwatched } =
    await readWatchedKnowledgeIndicators(context);
  const notes = unwatched.map(
    ({ query, isDisabled }) =>
      `knowledge indicator [${query.query.id}] has ${
        isDisabled ? 'a disabled' : 'no'
      } Known failures rule, so it is not watched`
  );
  if (knowledgeIndicatorByRuleId.size === 0) {
    return { measured: [], notes, truncated: false };
  }

  // 2. Rebuilds every stored series of the space over the window, in one query.
  const { window_minutes: windowMinutes } = KNOWN_FAILURES_SETTINGS;
  const start = window.to - windowMinutes * MINUTE_MS;
  const rows = await rules.queryRuleEvents({
    sources: [RULE_RUN_SOURCE],
    // A document is indexed after the minutes it counts, so none of the window's is older.
    writtenFrom: start,
    commands: compileStoredSeriesCommands({ start, end: window.to }),
    abortSignal,
  });
  const storedBySeries = new Map(
    rows.flatMap((row) => {
      const stored = decodeStoredSeries({ row, start });
      return stored ? [[stored.series, stored] as const] : [];
    })
  );

  // 3. Measures each watched series once, however many indicators share it.
  const measurementBySeries = new Map<string, SeriesMeasurement | undefined>();
  const warmingUp: string[] = [];
  const measured: MeasuredKnownFailure[] = [];
  for (const [ruleId, knowledgeIndicator] of knowledgeIndicatorByRuleId) {
    const { id } = knowledgeIndicator.query;
    const series = getKnownFailureSeriesKey({
      esql: knowledgeIndicator.query.esql.query,
      cpsEnabled,
    });
    const stored = storedBySeries.get(series);
    const state = getSeriesState({ stored, start, windowTo: window.to });
    if (state === 'missing') {
      // A rule created during the window, just reconciled, has had no chance to run yet.
      if ((createdAtByRuleId.get(ruleId) ?? 0) < window.from) {
        notes.push(
          `rule [${ruleId}] of knowledge indicator [${id}] stored no count in the last ${windowMinutes} minutes, so it may not be running`
        );
      }
      continue;
    }
    if (state === 'stale') {
      notes.push(
        `rule [${ruleId}] of knowledge indicator [${id}] stored no count since ${new Date(
          getNewestMinute(stored)
        ).toISOString()}, so it may not be running`
      );
      continue;
    }
    if (state === 'warming_up') {
      warmingUp.push(id);
      continue;
    }

    if (!measurementBySeries.has(series)) {
      if (measurementBySeries.size > 0 && measurementBySeries.size % SERIES_PER_YIELD === 0) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      measurementBySeries.set(
        series,
        stored && measureStoredSeries({ stored, windowFrom: window.from })
      );
    }
    const measurement = measurementBySeries.get(series);
    if (!measurement) {
      notes.push(
        `knowledge indicator [${id}] has no count in the hour before its newest minutes, so it is not judged`
      );
      continue;
    }
    measured.push({ knowledgeIndicator, measurements: [{ ...measurement, rule_id: ruleId }] });
  }

  if (warmingUp.length > 0) {
    notes.push(
      `${warmingUp.length} knowledge indicator(s) warming up, their stored counts do not cover the last ${windowMinutes} minutes yet, so they are not judged: ${warmingUp.join(
        ', '
      )}`
    );
  }

  // The read stops at its cap and leaves the rest of the series out.
  return { measured, notes, truncated: rows.length >= MAX_ROWS };
}

/**
 * Where a stored series stands:
 * - `missing`: no count in the window;
 * - `stale`: its newest count is older than two rule runs and the minutes they return, so its rule
 *   stopped running;
 * - `warming_up`: it starts later than its window does, by more than a run's minutes, so it is new;
 * - `ready`: it can be measured. A gap inside it, from runs its rule missed, leaves those minutes
 *   out of the levels.
 */
function getSeriesState({
  stored,
  start,
  windowTo,
}: {
  stored?: StoredSeries;
  start: number;
  windowTo: number;
}): 'missing' | 'stale' | 'warming_up' | 'ready' {
  if (!stored) {
    return 'missing';
  }
  const { newest_minutes: newest, rule_every_minutes: every } = KNOWN_FAILURES_SETTINGS;
  if (getNewestMinute(stored) < windowTo - (2 * every + newest) * MINUTE_MS) {
    return 'stale';
  }
  const oldest = Math.min(...stored.counts.keys());
  return oldest > start + newest * MINUTE_MS ? 'warming_up' : 'ready';
}

function getNewestMinute(stored?: StoredSeries): number {
  return stored ? Math.max(...stored.counts.keys()) : Number.NaN;
}

/**
 * The knowledge indicator each enabled rule watches, by rule id, joined on the id the reconciler
 * gives the indicator's rule, and when each rule was created. Only the tick's enabled sources are
 * read. A countable indicator without an enabled rule is returned apart, so it is noted instead of
 * silently going unwatched: its rule failed to be created, was turned off, or has another id.
 */
async function readWatchedKnowledgeIndicators({
  spaceId,
  sources,
  knowledge,
  rules,
  cpsEnabled,
}: GeneratorContext): Promise<{
  knowledgeIndicatorByRuleId: Map<string, QueryLink>;
  createdAtByRuleId: Map<string, number>;
  unwatched: Array<{ query: QueryLink; isDisabled: boolean }>;
}> {
  const [managedRules, queries] = await Promise.all([
    rules.listManaged({ strategy: KNOWN_FAILURES_STRATEGY_ID }),
    knowledge.listQueries({ sourceIds: sources.map(({ id }) => id) }),
  ]);
  const createdAtByRuleId = new Map(
    managedRules
      .filter(({ enabled }) => enabled)
      .map(({ id, created_at: createdAt }): [string, number] => [id, Date.parse(createdAt)])
  );

  const disabledRuleIds = new Set(
    managedRules.filter(({ enabled }) => !enabled).map(({ id }) => id)
  );

  const countable = queries
    .filter((link) => getUnwatchableReason(link) === undefined)
    .map((query) => ({ query, ruleId: getKnownFailureRuleId({ spaceId, query, cpsEnabled }) }));
  return {
    knowledgeIndicatorByRuleId: new Map(
      countable
        .filter(({ ruleId }) => createdAtByRuleId.has(ruleId))
        .map(({ query, ruleId }): [string, QueryLink] => [ruleId, query])
    ),
    createdAtByRuleId,
    unwatched: countable
      .filter(({ ruleId }) => !createdAtByRuleId.has(ruleId))
      .map(({ query, ruleId }) => ({ query, isDisabled: disabledRuleIds.has(ruleId) })),
  };
}
