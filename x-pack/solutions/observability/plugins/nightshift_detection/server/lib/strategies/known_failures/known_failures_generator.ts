/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { uniq } from 'lodash';
import type { Feature } from '@kbn/significant-events-schema';
import { getErrorMessage } from '../../errors/get_error_message';
import { toSingleLine } from '../../errors/to_single_line';
import type {
  DetectionSignalGenerator,
  DetectionSignalReading,
  GenerateResult,
  GeneratorContext,
} from '../types';
import { fillSeries } from './backfill_series';
import { KNOWN_FAILURES_SETTINGS, MAX_LOGGED_ERROR_LENGTH } from './constants';
import { getRunWindow } from './known_failure_row';
import { memoizeDataStart } from './read_data_start';
import { readMeasuredFailures, type MeasuredKnownFailure } from './read_measured_failures';
import { readPastReadings } from './read_past_readings';
import { findRises, type RiseAtMinute } from './rises';
import { resolveEntity } from './resolve_entity';
import { toRiseReading, toUnusualMinuteReading } from './to_reading';
import { findUnusualMinutes, type UnusualMinute } from './unusual_minutes';
import { MINUTE_MS } from '../../../../common/time';

/** What the judgement found for one knowledge indicator. */
interface JudgedKnownFailure extends MeasuredKnownFailure {
  unusual: UnusualMinute[];
  rises: RiseAtMinute[];
}

/**
 * Judges the knowledge indicators the Known failures rules count. The rules store per-minute counts
 * in `.rule-events`; once a tick, one query rebuilds every indicator's six-hour series from them,
 * and the generator measures each series' newest minutes, normal level, latest step or trend change
 * and earlier level. It reports each unusual minute, and a rise that still holds, as a breached
 * reading.
 *
 * After judging, it counts the minutes no rule run stored, a new series' window or the runs a rule
 * missed, and stores them for the next tick: a series is never judged on counts the tick holds
 * only in memory.
 */
export class KnownFailuresGenerator implements DetectionSignalGenerator {
  public async generate(context: GeneratorContext): Promise<GenerateResult> {
    const { measured, toFill, notes, truncated } = await readMeasuredFailures(context);
    const readings = await readBreaches({ context, measured, notes });
    await fillSeries({ context, toFill, notes });
    return { readings, notes, truncated };
  }
}

/** The breached readings of the measured knowledge indicators. */
async function readBreaches({
  context,
  measured,
  notes,
}: {
  context: GeneratorContext;
  measured: MeasuredKnownFailure[];
  /** Filled with what the judgement could not do. */
  notes: string[];
}): Promise<DetectionSignalReading[]> {
  if (measured.length === 0) {
    return [];
  }
  const judged = await judgeMeasuredFailures({ context, measured, notes });
  const breached = judged.filter(({ unusual, rises }) => unusual.length > 0 || rises.length > 0);
  if (breached.length === 0) {
    return [];
  }

  const features = await readEntityFeatures({ context, breached, notes });
  const sourceTitleById = new Map(context.sources.map(({ id, title }) => [id, title]));
  return breached.flatMap((failure) =>
    toReadings({
      failure,
      entity: resolveEntity({ knowledgeIndicator: failure.knowledgeIndicator, features }),
      sourceTitle: sourceTitleById.get(failure.knowledgeIndicator.source_id),
      cpsEnabled: context.cpsEnabled,
    })
  );
}

/**
 * Reads the entity features of every source with a breach, in one read instead of one per breach.
 * A failed read gives no features, so each signal falls back to its source as entity, and is noted
 * and logged instead of failing the window. A cancelled tick still fails.
 */
async function readEntityFeatures({
  context,
  breached,
  notes,
}: {
  context: GeneratorContext;
  breached: JudgedKnownFailure[];
  /** Filled with what the read could not do. */
  notes: string[];
}): Promise<Feature[]> {
  const { knowledge, abortSignal, logger } = context;
  try {
    return await knowledge.listFeatures({
      sourceIds: uniq(breached.map(({ knowledgeIndicator }) => knowledgeIndicator.source_id)),
      types: ['entity'],
    });
  } catch (error) {
    if (abortSignal.aborted) {
      throw error;
    }
    // The raw error stays in the log: notes reach readers without Elasticsearch privileges.
    logger.warn(
      `Could not read the entity features, so Known failures signals use their source as entity: ${toSingleLine(
        getErrorMessage(error)
      ).slice(0, MAX_LOGGED_ERROR_LENGTH)}`
    );
    notes.push(
      'could not read the entity features, so signals use their source as entity, see the Kibana server log'
    );
    return [];
  }
}

/**
 * Runs both checks for every measured knowledge indicator, after reading what earlier ticks
 * reported for it.
 *
 * The rule counts the minutes before a source had any data as zero matches, so a brand new source
 * would look like a rise. Only when a check finds something, the generator reads when the index's
 * data begins and checks again without the runs that reach before it. If that read fails, the
 * finding stands, with a note: a missed failure costs more than one false report.
 *
 * This guards a source's start, not a gap: a source back from an outage that emptied the whole
 * hour before can still be reported. An index silent for the whole lookback reads like a new one,
 * so its findings are dropped with a note. Telling that gap from a new source would take another
 * read per finding.
 */
async function judgeMeasuredFailures({
  context,
  measured,
  notes,
}: {
  context: GeneratorContext;
  measured: MeasuredKnownFailure[];
  /** Filled with what the judgement could not do. */
  notes: string[];
}): Promise<JudgedKnownFailure[]> {
  const past = await readPastReadings({ context, measured });
  const readDataFrom = memoizeDataStart(context);
  return Promise.all(
    measured.map(async (failure, index) => {
      const { measurements } = failure;
      const { reported, open, reportedRises } = past[index];
      // The oldest run reaches furthest back, so the data start lookup covers every run's window.
      const { start } = getRunWindow(measurements[measurements.length - 1]);
      const judge = (dataFrom?: number) => ({
        unusual: findUnusualMinutes({ measurements, open, reported, dataFrom }),
        rises: findRises({ measurements, reported: reportedRises, dataFrom }),
      });

      const unguarded = judge();
      if (unguarded.unusual.length === 0 && unguarded.rises.length === 0) {
        return { ...failure, ...unguarded };
      }
      const { knowledgeIndicator } = failure;
      try {
        // Read from before the window, so an index that was only quiet in the window's first
        // minutes is not taken for one whose data had not begun.
        const dataFrom = await readDataFrom({
          esql: knowledgeIndicator.query.esql.query,
          from: start - KNOWN_FAILURES_SETTINGS.data_start_lookback_minutes * MINUTE_MS,
        });
        const guarded = judge(dataFrom);
        // Matched by minute, not counted: without an early run's event, a later minute can be
        // found that the unguarded judgement did not, and would hide one that was dropped.
        const keptMinutes = new Set(guarded.unusual.map(({ minute }) => minute));
        const keptRises = new Set(guarded.rises.map(({ lastMinute }) => lastMinute));
        const dropped =
          unguarded.unusual.filter(({ minute }) => !keptMinutes.has(minute)).length +
          unguarded.rises.filter(({ lastMinute }) => !keptRises.has(lastMinute)).length;
        if (dropped > 0) {
          notes.push(
            `dropped ${dropped} finding(s) of knowledge indicator [${
              knowledgeIndicator.query.id
            }] measured against minutes before its index's data begins at ${new Date(
              dataFrom
            ).toISOString()}: a new source, or one silent for the whole lookback`
          );
        }
        return { ...failure, ...guarded };
      } catch (error) {
        // Fail open: a check that found something reports it, though it may be a source warming up.
        // The raw error is logged once per query by the memoized lookup.
        notes.push(
          `could not tell when the data of knowledge indicator [${knowledgeIndicator.query.id}] begins, see the Kibana server log`
        );
        return { ...failure, ...unguarded };
      }
    })
  );
}

/** The readings of one judged knowledge indicator: its unusual minutes, then its rises. */
function toReadings({
  failure,
  entity,
  sourceTitle,
  cpsEnabled,
}: {
  failure: JudgedKnownFailure;
  entity: DetectionSignalReading['entity'];
  sourceTitle?: string;
  cpsEnabled: boolean;
}): DetectionSignalReading[] {
  const { knowledgeIndicator, series, measurements, unusual, rises } = failure;
  const context = {
    knowledgeIndicator,
    series,
    ruleId: measurements[0].rule_id,
    entity,
    sourceTitle,
    cpsEnabled,
  };

  return [
    ...unusual.map((minute) => toUnusualMinuteReading({ ...context, unusual: minute })),
    ...rises.map(({ rise, lastMinute }) => toRiseReading({ ...context, rise, lastMinute })),
  ];
}
