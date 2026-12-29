/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryLink } from '@kbn/significant-events-schema';
import { MAX_ROWS } from '../../rules/managed_rule_reader';
import type { GeneratorContext } from '../types';
import { findMissingRange, type SeriesToFill } from './backfill_series';
import { getKnownFailureSeriesKey } from './compile_known_failure_query';
import {
  KNOWN_FAILURES_COUNTS_SOURCE,
  KNOWN_FAILURES_SETTINGS,
  KNOWN_FAILURES_STRATEGY_ID,
  RULE_RUN_SOURCE,
} from './constants';
import { getKnownFailureRuleId, getUnwatchableReason } from './known_failure_rule';
import type { KnownFailureMeasurement } from './known_failure_row';
import { measureStoredSeries, type SeriesMeasurement } from './series_statistics';
import {
  compileStoredSeriesCommands,
  decodeStoredSeries,
  type StoredSeries,
} from './stored_series';
import { MINUTE_MS } from '../../../../common/time';

/**
 * Series decoded, then measured, between two yields to the event loop, so a big space does not stall
 * Kibana.
 */
const SERIES_PER_YIELD = 200;

/** A watched knowledge indicator with what the tick measured of its stored series. */
export interface MeasuredKnownFailure {
  knowledgeIndicator: QueryLink;
  /** The key of the series it was measured on, shared by the indicators with the same filter. */
  series: string;
  /** One measurement: the tick reads each series once, over its whole window. */
  measurements: KnownFailureMeasurement[];
}

/**
 * Each watched knowledge indicator with the measurement of its stored series, the notes on what
 * could not be measured, and whether the read hit its cap. One query rebuilds every series of the
 * space from the counts its rules stored; a series is keyed by the indicator's filter, so indicators
 * with the same filter share it.
 *
 * A series with no count, or one that does not reach back to its window's start, is warming up: it
 * is noted and not judged, since its normal level and change point would come from part of the
 * window, and its missing minutes are returned to be filled for the next tick. So are the minutes
 * a measured series misses, from runs its rule missed. A series whose newest count is old means
 * its rule stopped running, and is noted instead of read as quiet or filled.
 */
export async function readMeasuredFailures(context: GeneratorContext): Promise<{
  measured: MeasuredKnownFailure[];
  /** Holes in measured series first, then the warming up ones, each series once. */
  toFill: SeriesToFill[];
  notes: string[];
  truncated: boolean;
}> {
  const { window, rules, abortSignal, cpsEnabled } = context;

  // 1. Joins the strategy's enabled rules with the knowledge indicators they watch.
  const { knowledgeIndicatorByRuleId, unwatched } = await readWatchedKnowledgeIndicators(context);
  const notes = unwatched.map(
    ({ query, isDisabled }) =>
      `knowledge indicator [${query.query.id}] has ${
        isDisabled ? 'a disabled' : 'no'
      } Known failures rule, so it is not watched`
  );
  if (knowledgeIndicatorByRuleId.size === 0) {
    return { measured: [], toFill: [], notes, truncated: false };
  }

  // 2. Rebuilds every stored series of the space over the window, in one query.
  const { window_minutes: windowMinutes } = KNOWN_FAILURES_SETTINGS;
  const start = window.to - windowMinutes * MINUTE_MS;
  const rows = await rules.queryRuleEvents({
    // The rules' source is shared with every other rule in the space, so only the watched rules'
    // documents are read: anyone who can write a signal could otherwise forge a series' counts. A
    // tuned setting gives every rule a new id, so the series then warm up and are counted again.
    writers: [
      { source: RULE_RUN_SOURCE, ruleIds: [...knowledgeIndicatorByRuleId.keys()] },
      { source: KNOWN_FAILURES_COUNTS_SOURCE },
    ],
    // A document is indexed after the minutes it counts, so none of the window's is older.
    writtenFrom: start,
    commands: compileStoredSeriesCommands({ start, end: window.to }),
    abortSignal,
  });
  const truncated = rows.length >= MAX_ROWS;
  const storedBySeries = new Map<string, StoredSeries>();
  // A loop, so decoding a big space's series can yield to the event loop between them.
  for (const [index, row] of rows.entries()) {
    if (index > 0 && index % SERIES_PER_YIELD === 0) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    const stored = decodeStoredSeries({ row, start });
    if (stored) {
      storedBySeries.set(stored.series, stored);
    }
  }

  // 3. Measures each watched series once, however many indicators share it.
  const measurementBySeries = new Map<string, SeriesMeasurement | undefined>();
  const warmingUp: string[] = [];
  const measured: MeasuredKnownFailure[] = [];
  const holes = new Map<string, SeriesToFill>();
  const warmingUpSeries = new Map<string, SeriesToFill>();
  const addToFill = ({
    to,
    series,
    esql,
  }: {
    to: Map<string, SeriesToFill>;
    series: string;
    esql: string;
  }) => {
    // Indicators with the same filter share their series, and fill it once.
    if (to.has(series)) {
      return;
    }
    const range = findMissingRange({ stored: storedBySeries.get(series), start, end: window.to });
    if (range) {
      to.set(series, { series, esql, ...range });
    }
  };
  // A loop, so measuring a big space can yield to the event loop between series.
  for (const [ruleId, knowledgeIndicator] of knowledgeIndicatorByRuleId) {
    const { id } = knowledgeIndicator.query;
    const esql = knowledgeIndicator.query.esql.query;
    const series = getKnownFailureSeriesKey({ esql, cpsEnabled });
    const stored = storedBySeries.get(series);
    // A capped read leaves out series it did not reach: they are not new, and a backfill of their
    // whole window would repeat every tick. The tick reports the read as truncated instead.
    if (!stored && truncated) {
      continue;
    }
    const state = getSeriesState({ stored, start, windowTo: window.to });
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
      addToFill({ to: warmingUpSeries, series, esql });
      continue;
    }
    addToFill({ to: holes, series, esql });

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
    measured.push({
      knowledgeIndicator,
      series,
      measurements: [{ ...measurement, rule_id: ruleId }],
    });
  }

  if (warmingUp.length > 0) {
    notes.push(
      `${warmingUp.length} knowledge indicator(s) warming up, their stored counts do not cover the last ${windowMinutes} minutes yet, so they are not judged: ${warmingUp.join(
        ', '
      )}`
    );
  }

  // The read stops at its cap and leaves the rest of the series out.
  return {
    measured,
    toFill: [...holes.values(), ...warmingUpSeries.values()],
    notes,
    truncated,
  };
}

/**
 * Where a stored series stands:
 * - `stale`: its newest count is older than two rule runs and the minutes they return, so its rule
 *   stopped running;
 * - `warming_up`: it has no count in the window, or starts later than its window does by more than
 *   a run's minutes, so it is new;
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
}): 'stale' | 'warming_up' | 'ready' {
  if (!stored) {
    return 'warming_up';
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
 * gives the indicator's rule. Only the tick's enabled sources are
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
  unwatched: Array<{ query: QueryLink; isDisabled: boolean }>;
}> {
  const [managedRules, queries] = await Promise.all([
    rules.listManaged({ strategy: KNOWN_FAILURES_STRATEGY_ID }),
    knowledge.listQueries({ sourceIds: sources.map(({ id }) => id) }),
  ]);
  const enabledRuleIds = new Set(managedRules.filter(({ enabled }) => enabled).map(({ id }) => id));
  const disabledRuleIds = new Set(
    managedRules.filter(({ enabled }) => !enabled).map(({ id }) => id)
  );

  const countable = queries
    .filter((link) => getUnwatchableReason(link) === undefined)
    .map((query) => ({ query, ruleId: getKnownFailureRuleId({ spaceId, query, cpsEnabled }) }));
  return {
    knowledgeIndicatorByRuleId: new Map(
      countable
        .filter(({ ruleId }) => enabledRuleIds.has(ruleId))
        .map(({ query, ruleId }): [string, QueryLink] => [ruleId, query])
    ),
    unwatched: countable
      .filter(({ ruleId }) => !enabledRuleIds.has(ruleId))
      .map(({ query, ruleId }) => ({ query, isDisabled: disabledRuleIds.has(ruleId) })),
  };
}
