/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { alertEventSchema } from '@kbn/alerting-v2-schemas';
import { z, lazySchema } from '@kbn/zod/v4';
import { DETECTION_SIGNAL_SOURCE } from './constants';
import { signalTriageSchema } from './signal_triage';
import type { SignalTriage } from './signal_triage';

/**
 * Longest free-text value in `data`. `data` is `flattened`, so each string is indexed as one
 * keyword, and Lucene rejects the whole document when a term is over 32,766 bytes. At most 3 UTF-8
 * bytes per UTF-16 unit keeps 10,000 units under that.
 */
export const MAX_TEXT_LENGTH = 10_000;
/**
 * Deepest nesting inside `details`. `flattened` rejects a document nested deeper than 20 levels
 * from `data`, and `details` itself is one of them.
 */
const MAX_DETAILS_DEPTH = 16;

function getDepth(value: unknown): number {
  if (value === null || typeof value !== 'object') {
    return 0;
  }
  return 1 + Math.max(0, ...Object.values(value).map(getDepth));
}

/**
 * Whether `details` fits the `flattened` field it is stored in. A serialized size within
 * {@link MAX_TEXT_LENGTH} keeps every string in it under Lucene's term limit too.
 */
function isStorableDetails(details: Record<string, unknown>): boolean {
  try {
    return (
      JSON.stringify(details).length <= MAX_TEXT_LENGTH && getDepth(details) <= MAX_DETAILS_DEPTH
    );
  } catch (error) {
    // A value JSON can't hold, such as a bigint or a cycle, can't be stored either.
    return false;
  }
}

/**
 * What a signal can be about. Closed now because the history read skips a stored signal that no
 * longer parses: a list tightened later would drop old history without an error. A strategy that
 * needs another type adds it here before it ships.
 * - `service`: a service.
 * - `dependency`: something services call, such as a database or a third-party API. A thing, not
 *   a call: a blast radius `dependency` row is a call between two things, despite the shared word.
 * - `source`: a Nightshift source, named by its id.
 * - `alert_rule`: an external alert's rule, when the alert names no service. It joins only itself.
 */
export const DETECTION_ENTITY_TYPES = ['service', 'dependency', 'source', 'alert_rule'] as const;

/**
 * What a generator reports for one series in one bucket, without the status and severity that sit
 * on the signal. The engine wraps it into a `DetectionSignal`: it adds the strategy id, space,
 * group hash and schedule time, so a reading carries only what the generator knows.
 */
export const detectionSignalReadingSchema = lazySchema(() =>
  z.object({
    /**
     * Identifies the series within the strategy and source; the engine hashes it, with the strategy
     * and `source_id`, into the group hash. It must be the same on every run for the same thing,
     * or each run starts a new series.
     */
    fingerprint: z.string().min(1).max(MAX_TEXT_LENGTH),
    rule_id: z.string().max(MAX_TEXT_LENGTH).optional(),
    source_id: z.string().max(MAX_TEXT_LENGTH).optional(),
    entity: z.object({
      type: z.enum(DETECTION_ENTITY_TYPES),
      name: z.string().min(1).max(MAX_TEXT_LENGTH),
    }),
    /** Start of the span the reading is about, in epoch milliseconds. */
    bucket_start: z.number().int(),
    /** End of the span the reading is about, in epoch milliseconds. */
    bucket_end: z.number().int(),
    /**
     * What was measured. Left out only on a `no_data` reading: a placeholder would end up in the
     * series' history as if it had been measured.
     */
    value: z.number().optional(),
    unit: z.string().max(MAX_TEXT_LENGTH),
    title: z.string().max(MAX_TEXT_LENGTH),
    description: z.string().max(MAX_TEXT_LENGTH),
    /** 0 to 100. */
    importance: z.number().min(0).max(100),
    /**
     * The ES|QL query that reproduces the reading. Required: the triager cites only rows the engine
     * ran, and a reading without a query could never be confirmed, only marked inconclusive. It
     * carries its own absolute time bounds and never uses `NOW()`, so running it later reads the
     * window the reading was about.
     */
    evidence_esql: z.string().min(1).max(MAX_TEXT_LENGTH),
    /**
     * The matches per minute of the same query from before the reading, through its window and up
     * to an hour past it, for a reading whose evidence is lines: the triager reads the level before
     * the change and the current status from it. Absent when the strategy's evidence already
     * counts per bucket, or the query cannot be counted.
     */
    evidence_series_esql: z.string().min(1).max(MAX_TEXT_LENGTH).optional(),
    /**
     * The matches per hour of the same query over whole hours only: from up to 7 days before the
     * hour that holds the change to the start of that hour. The triager reads the normal level
     * from it. Absent when the query cannot be counted or is longer than a signal stores.
     */
    evidence_history_esql: z.string().min(1).max(MAX_TEXT_LENGTH).optional(),
    /**
     * The first line of the same source from the history's start, whatever it matches, so hours
     * before the data began read as no data, not as quiet. Present only with
     * `evidence_history_esql`, since a history without it cannot be told from a quiet source.
     * `detectionsToSignals` writes both or neither; the case attachment drops a lone field.
     */
    evidence_history_start_esql: z.string().min(1).max(MAX_TEXT_LENGTH).optional(),
    /** A supporting reading may join an open event but never opens one. */
    role: z.enum(['primary', 'supporting']),
    /** Whether the triager should compare the reading with what is normal for the series. */
    compare_with_normal: z.boolean(),
    /**
     * Minutes without a breached reading after which the series counts as recovered. Set by a
     * strategy that reports breaches only, so its events can close without a `recovered` reading.
     */
    quiet_period_minutes: z.number().int().min(1).optional(),
    /**
     * Strategy-specific detail for the triager, kept as reported. Engine code never reads it. At most
     * {@link MAX_TEXT_LENGTH} characters serialized and {@link MAX_DETAILS_DEPTH} levels deep.
     */
    details: z.record(z.string(), z.unknown()).refine(isStorableDetails, {
      message: `details must serialize to at most ${MAX_TEXT_LENGTH} characters and ${MAX_DETAILS_DEPTH} levels`,
    }),
  })
);

const signalObjectSchema = lazySchema(() =>
  alertEventSchema.omit({ rule: true }).extend({
    '@timestamp': z.string().optional(),
    type: z.literal('signal'),
    source: z.literal(DETECTION_SIGNAL_SOURCE),
    data: detectionSignalReadingSchema.extend({
      strategy: z.string().min(1).max(MAX_TEXT_LENGTH),
      /** `version` of the strategy's descriptor when the reading was made. */
      strategy_version: z.number().int().min(1),
      triage: signalTriageSchema.optional(),
    }),
  })
);

function withReadingChecks<
  Schema extends z.ZodType<{
    status: string;
    data: { value?: number; bucket_start: number; bucket_end: number };
  }>,
>(schema: Schema): Schema {
  return schema
    .refine((signal) => signal.status === 'no_data' || signal.data.value !== undefined, {
      message: 'a breached or recovered reading needs a value',
      path: ['data', 'value'],
    })
    .refine((signal) => signal.data.bucket_end > signal.data.bucket_start, {
      message: 'a bucket ends after it starts',
      path: ['data', 'bucket_end'],
    });
}

function hasCompatibleTriage({
  status,
  data: { triage },
}: {
  status: string;
  data: { triage?: SignalTriage };
}): boolean {
  if (!triage) {
    return true;
  }
  return status === 'breached'
    ? triage.outcome !== undefined
    : triage.comparison === 'not_compared' && triage.outcome === undefined;
}

/**
 * A detection signal in the `.rule-events` shape: the alert event schema narrowed to what the
 * engine writes. It has no `rule`, and no `@timestamp` until `.rule-events` sets it from the schedule time.
 * `severity` is set only by strategies that report a severity decided elsewhere, such as an
 * external alert's, so the severity floor can read it without looking into `details`.
 * Strict, so an engine bug that adds a field fails here instead of being stored.
 */
export const detectionSignalSchema = lazySchema(() =>
  withReadingChecks(signalObjectSchema.strict()).refine(hasCompatibleTriage, {
    message: 'a triaged breach needs an outcome, and other readings are not compared',
    path: ['data', 'triage'],
  })
);

/**
 * A detection signal as read back from `.rule-events`. Unlike {@link detectionSignalSchema} it
 * drops unknown fields instead of failing: Alerting v2 owns the document, and a field it adds to
 * every stored signal must not make the history read skip all of them. Unknown or incompatible
 * triage metadata is dropped so history consumers still get the measurement.
 */
export const storedDetectionSignalSchema = lazySchema(() =>
  withReadingChecks(
    signalObjectSchema.extend({
      data: signalObjectSchema.shape.data.extend({
        triage: signalTriageSchema.optional().catch(undefined),
      }),
    })
  ).transform((signal): typeof signal => {
    if (hasCompatibleTriage(signal)) {
      return signal;
    }
    const { triage: _triage, ...data } = signal.data;
    return { ...signal, data };
  })
);

/** One reading of one series in one bucket, as stored. */
export type DetectionSignal = z.infer<typeof detectionSignalSchema>;
