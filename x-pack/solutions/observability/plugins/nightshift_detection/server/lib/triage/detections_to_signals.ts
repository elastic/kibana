/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  COMPUTED_FEATURE_TYPES,
  CRITICAL_SEVERITY_THRESHOLD,
} from '@kbn/significant-events-schema';
import type { Feature, QueryLink } from '@kbn/significant-events-schema';
import { MAX_TEXT_LENGTH } from '../../../common/detection_signal';
import type { DetectionSignal } from '../../../common/detection_signal';
import type { CaseDetection, UnmappedDetection } from '../../../common/detection_case';
import { DAY_MS, HOUR_MS, MINUTE_MS } from '../../../common/time';
import { getErrorMessage } from '../errors/get_error_message';
import { wrapReading } from '../signals/wrap_reading';
import {
  compileCountEvidenceQuery,
  compileDataStartQuery,
  compileEvidenceQuery,
} from '../strategies/known_failures/compile_known_failure_query';
import { resolveEntity } from '../strategies/known_failures/resolve_entity';
import { EVIDENCE_BEFORE_RISE_MINUTES } from '../strategies/known_failures/to_reading';

/** The strategy a mapped detection's signal is filed under, apart from the engine's own strategies. */
export const SIGNIFICANT_EVENTS_DETECTION_STRATEGY_ID = 'significant_events_detection';
const SIGNIFICANT_EVENTS_DETECTION_STRATEGY_VERSION = 1;

/**
 * The change-point bucket of the rule that raised a detection. The scan reads a critical rule
 * (severity score at or over the threshold) per minute and any other per five minutes; the
 * detection stores the bucket start only.
 */
const CRITICAL_BUCKET_MINUTES = 1;
const DEFAULT_BUCKET_MINUTES = 5;
/** The series reaches back as far as the Known failures evidence does before a rise, per minute. */
const SERIES_BUCKET_MINUTES = 1;
/**
 * How far past the window the series may end, so the current status reaches an hour beyond the
 * change while the newest-first reader still holds the rise: at most 125 minute buckets.
 */
const SERIES_AFTER_WINDOW_MAX_MINUTES = 60;
/** The history reaches back this many whole days before the hour that holds the change. */
const HISTORY_DAYS = 7;
const HISTORY_BUCKET_MINUTES = 60;
/** What a query KI without a score counts as, as in the Known failures strategy. */
const UNSCORED_IMPORTANCE = 50;

const COMPUTED_FEATURE_IDS: ReadonlySet<string> = new Set(COMPUTED_FEATURE_TYPES);

export interface DetectionsToSignalsResult {
  /** One per mapped detection, in the order of the detections. */
  signals: DetectionSignal[];
  unmapped: UnmappedDetection[];
  /**
   * The detections that mapped without a series: their count query could not be compiled or is
   * longer than a signal stores. Their case reads like one that predates the field.
   */
  seriesOmitted: string[];
}

/**
 * Maps significant-events detections (change points on a rule's alert volume) to the signals the
 * triage steps take, so the triager reads the same detections Discovery does. A detection's
 * `rule_uuid` is the rule id of the query knowledge indicator that backs the rule; the signal's
 * evidence is that query's matching lines in the change-point bucket. A detection whose rule no
 * query backs, or whose change point names no bucket, is returned in `unmapped`.
 */
export function detectionsToSignals({
  detections,
  knowledgeIndicators,
  features,
  spaceId,
  cpsEnabled,
  asOf,
}: {
  detections: CaseDetection[];
  /** The query knowledge indicators of the detections' sources. */
  knowledgeIndicators: QueryLink[];
  /** The entity features of the detections' sources. */
  features: Feature[];
  spaceId: string;
  cpsEnabled: boolean;
  /**
   * When the cases are built, in epoch milliseconds, given by the caller so the mapping stays a
   * function of its input. Each series ends at it, but never before the window's end and never
   * more than an hour past it, so a late case or a replay compiles the same bounded series.
   */
  asOf: number;
}): DetectionsToSignalsResult {
  const byRule = new Map(
    knowledgeIndicators
      .filter(({ rule_backed: ruleBacked }) => ruleBacked)
      .map((knowledgeIndicator) => [
        `${knowledgeIndicator.source_id}:${knowledgeIndicator.rule_id}`,
        knowledgeIndicator,
      ])
  );

  const signals: DetectionSignal[] = [];
  const unmapped: UnmappedDetection[] = [];
  const seriesOmitted: string[] = [];
  for (const detection of detections) {
    const knowledgeIndicator = byRule.get(`${detection.source_id}:${detection.rule_uuid}`);
    if (!knowledgeIndicator) {
      unmapped.push(unmappedOf(detection, 'rule_not_found'));
      continue;
    }
    if (!detection.change_point_at) {
      unmapped.push(unmappedOf(detection, 'no_change_point'));
      continue;
    }

    const { query } = knowledgeIndicator;
    const severityScore = detection.severity_score ?? query.severity_score;
    const bucketMinutes =
      severityScore !== undefined && severityScore >= CRITICAL_SEVERITY_THRESHOLD
        ? CRITICAL_BUCKET_MINUTES
        : DEFAULT_BUCKET_MINUTES;
    const bucketStart = Date.parse(detection.change_point_at);
    const bucketEnd = bucketStart + bucketMinutes * MINUTE_MS;
    const evidence = compileEvidence({
      esql: query.esql.query,
      from: bucketStart,
      to: bucketEnd,
      cpsEnabled,
    });
    if ('error' in evidence) {
      unmapped.push({ ...unmappedOf(detection, 'query_not_countable'), note: evidence.error });
      continue;
    }
    const series = compileSeries({
      esql: query.esql.query,
      from: bucketStart - EVIDENCE_BEFORE_RISE_MINUTES * MINUTE_MS,
      // Closed minutes only: the minute still open would count as a short, quiet bucket.
      to: Math.min(
        Math.max(Math.floor(asOf / MINUTE_MS) * MINUTE_MS, bucketEnd),
        bucketEnd + SERIES_AFTER_WINDOW_MAX_MINUTES * MINUTE_MS
      ),
      bucketMinutes: SERIES_BUCKET_MINUTES,
      cpsEnabled,
    });
    // Whole hours only: the hour that holds the change is left out, because an hourly bucket
    // cannot say how much of it came before the change.
    const changeHour = Math.floor(bucketStart / HOUR_MS) * HOUR_MS;
    const historyFrom = changeHour - HISTORY_DAYS * DAY_MS;
    // Both or neither: hours without the data start cannot be told from a quiet source.
    const history = compileHistory({
      esql: query.esql.query,
      from: historyFrom,
      to: changeHour,
      cpsEnabled,
    });

    const wrapped = wrapReading({
      reading: {
        status: 'breached',
        fingerprint: `${SIGNIFICANT_EVENTS_DETECTION_STRATEGY_ID}:${query.id}`,
        rule_id: detection.rule_uuid,
        source_id: detection.source_id,
        entity: resolveEntity({ knowledgeIndicator, features }),
        bucket_start: bucketStart,
        bucket_end: bucketEnd,
        // A detection keeps no count, only how sure the change is.
        value: detection.p_value,
        unit: 'p_value',
        title: query.title || detection.rule_name || detection.rule_uuid,
        description: query.description ?? '',
        importance: Math.min(100, Math.max(0, severityScore ?? UNSCORED_IMPORTANCE)),
        evidence_esql: evidence.esql,
        ...(series === undefined ? {} : { evidence_series_esql: series }),
        ...(history === undefined
          ? {}
          : {
              evidence_history_esql: history.counts,
              evidence_history_start_esql: history.dataStart,
            }),
        role: 'primary',
        // The change-point scan compared the series with its own past already.
        compare_with_normal: false,
        details: {
          check: 'change_point',
          value_is: 'p-value of the change point; lower is a stronger change',
          change_point_type: detection.change_point_type,
          bucket_minutes: bucketMinutes,
          detection_id: detection.detection_id,
          ki_id: query.id,
          linked_feature_ids: (query.features ?? [])
            .map(({ id }) => id)
            .filter((id) => !COMPUTED_FEATURE_IDS.has(id)),
        },
      },
      strategyId: SIGNIFICANT_EVENTS_DETECTION_STRATEGY_ID,
      strategyVersion: SIGNIFICANT_EVENTS_DETECTION_STRATEGY_VERSION,
      spaceId,
      scheduledMinute: bucketEnd,
    });
    if (wrapped.dropped) {
      unmapped.push({ ...unmappedOf(detection, 'invalid_signal'), note: wrapped.note });
      continue;
    }
    signals.push(wrapped.signal);
    if (series === undefined) seriesOmitted.push(detection.detection_id);
  }

  return { signals, unmapped, seriesOmitted };
}

/** The query's matching lines in the bucket, or why they can't be compiled (a query that is not filter-only). */
function compileEvidence(
  range: Parameters<typeof compileEvidenceQuery>[0]
): { esql: string } | { error: string } {
  try {
    return { esql: compileEvidenceQuery(range) };
  } catch (error) {
    return { error: getErrorMessage(error) };
  }
}

/**
 * The query's matches per bucket, or none when it cannot be counted or is longer than a signal
 * stores (a longer field drops the whole reading): the lines still map the signal.
 */
function compileSeries(range: Parameters<typeof compileCountEvidenceQuery>[0]): string | undefined {
  try {
    const series = compileCountEvidenceQuery(range);
    return series.length <= MAX_TEXT_LENGTH ? series : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The query's matches per hour over `[from, to)` and the source's first line from an hour before
 * `from`, or none when either cannot be compiled or is longer than a signal stores.
 */
function compileHistory(
  range: Omit<Parameters<typeof compileCountEvidenceQuery>[0], 'bucketMinutes'>
): { counts: string; dataStart: string } | undefined {
  const counts = compileSeries({ ...range, bucketMinutes: HISTORY_BUCKET_MINUTES });
  if (counts === undefined) return undefined;
  try {
    // From an hour earlier: a source that was already running then keeps the first hour, which would
    // otherwise read as the partial hour its data started in.
    const dataStart = compileDataStartQuery({ ...range, from: range.from - HOUR_MS });
    return dataStart.length <= MAX_TEXT_LENGTH ? { counts, dataStart } : undefined;
  } catch {
    return undefined;
  }
}

function unmappedOf(
  { detection_id: detectionId, rule_uuid: ruleUuid }: CaseDetection,
  reason: UnmappedDetection['reason']
): UnmappedDetection {
  return { detection_id: detectionId, rule_uuid: ruleUuid, reason };
}
