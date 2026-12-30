/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import { streamsUnitIdentifierSchema } from '@kbn/streams-schema';
import { lazySchema, z } from '@kbn/zod/v4';
import {
  UNIT_PREVIEW_MAX_DEPTH,
  UNIT_PREVIEW_RECORD_MAX_DEPTH,
  isUnitPreviewRecordWithinDepth,
  isWithinDepth,
} from './unit_preview_depth';

// The pipeline preview contract: streams-spec decision "Pipeline preview API and execution"
// (2026-11-17). Kibana proxies both calls to the preview service, so the response types describe
// what the service answers and are not checked at runtime.

/** The signals a node can be previewed for, one per call. Profiles are not part of v1. */
export const UNIT_PREVIEW_SIGNALS = ['logs', 'docs', 'metrics', 'traces'] as const;

/** The most records one `sample` call can ask for. The service returns 100 when `limit` is omitted. */
export const UNIT_PREVIEW_SAMPLE_MAX_LIMIT = 500;

/** The most records one `simulate` call can carry. */
export const UNIT_PREVIEW_SIMULATE_MAX_RECORDS = 1000;

// The decision bounds neither. The cursor is opaque and a record id is short ("0-18342-3").
const CURSOR_MAX_LENGTH = 8192;
const RECORD_ID_MAX_LENGTH = 256;

export { UNIT_PREVIEW_MAX_DEPTH, UNIT_PREVIEW_RECORD_MAX_DEPTH };

const isPlainObject = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const requestFields = () => ({
  // The draft, saved or not. Like the unit PUT, it is not schema-checked here: the preview
  // service compiles it and answers 400 with diagnostics when it is invalid.
  unit: z
    .custom<StreamsUnit.Configuration>(isPlainObject, { message: 'unit must be an object' })
    .refine((unit) => isWithinDepth(unit, UNIT_PREVIEW_MAX_DEPTH), {
      message: `unit must not nest deeper than ${UNIT_PREVIEW_MAX_DEPTH} levels`,
    }),
  node: z.strictObject({
    pipeline: streamsUnitIdentifierSchema,
    // The position of the route in the pipeline. Omitted for the pipeline's own processors.
    route: z.number().int().nonnegative().optional(),
  }),
  signal: z.enum(UNIT_PREVIEW_SIGNALS),
});

export const unitPreviewSampleRequestSchema = lazySchema(() =>
  z.strictObject({
    ...requestFields(),
    limit: z.number().int().min(1).max(UNIT_PREVIEW_SAMPLE_MAX_LIMIT).optional(),
    // The `cursor` of an earlier response for the same node and signal, to continue with older data.
    cursor: z.string().min(1).max(CURSOR_MAX_LENGTH).optional(),
  })
);

export const unitPreviewSimulateRequestSchema = lazySchema(() =>
  z.strictObject({
    ...requestFields(),
    // The records `sample` returned, posted back as they came. The body size bounds their content.
    // Keys Kibana does not know are kept, so a field the service adds to a record still round-trips.
    records: z
      .array(
        z
          .looseObject({
            id: z.string().min(1).max(RECORD_ID_MAX_LENGTH),
            otlp: z.record(z.string(), z.unknown()),
          })
          // On the whole record, since the keys Kibana does not know can nest too.
          .refine(isUnitPreviewRecordWithinDepth, {
            message: `a record must not nest deeper than ${UNIT_PREVIEW_RECORD_MAX_DEPTH} levels`,
          })
      )
      .max(UNIT_PREVIEW_SIMULATE_MAX_RECORDS),
    // Shows the output after this step instead of after the last one. Every step still runs.
    output_at: z.strictObject({ step: z.number().int().nonnegative() }).optional(),
  })
);

export type UnitPreviewSignal = (typeof UNIT_PREVIEW_SIGNALS)[number];
export type UnitPreviewSampleRequest = z.infer<typeof unitPreviewSampleRequestSchema>;
export type UnitPreviewSimulateRequest = z.infer<typeof unitPreviewSimulateRequestSchema>;

/** A processing node: a pipeline's own processors, or those of one of its routes. */
export type UnitPreviewNode = UnitPreviewSampleRequest['node'];

/**
 * One OTLP JSON item in its own resource and scope: a log record (`resourceLogs`, also for
 * docs), a metric with all its data points (`resourceMetrics`) or a span (`resourceSpans`).
 */
export type UnitPreviewOtlpItem = Record<string, unknown>;

/**
 * A sampled record: its `id` and its `otlp` item, with whatever else the service put on it.
 * `simulate` takes it back unchanged, so it is the record of that request.
 */
export type UnitPreviewRecord = UnitPreviewSimulateRequest['records'][number];

/**
 * Why `sample` stopped reading.
 * - `limit`: it found the `limit` records that were asked for.
 * - `budget`: it ran out of time or bytes with older data left; pass `cursor` to continue.
 * - `exhausted`: it read all the data held for the unit. With no records, the draft sends
 *   everything elsewhere.
 * - `not_provisioned`: the unit cannot receive the signal yet.
 * - `no_data`: the unit can receive the signal but holds no data to sample.
 *
 * The decision does not say whether the last two carry records or a cursor. Kibana assumes they
 * carry neither.
 */
export type UnitPreviewSampleReason =
  | 'limit'
  | 'budget'
  | 'exhausted'
  | 'not_provisioned'
  | 'no_data';

/** What production does with a record after the failure. `misrouted` only comes from `sample`. */
export type UnitPreviewProblemEffect = 'continued' | 'misrouted' | 'batch_dropped';

/**
 * Where the records that did not reach the node went. The decision gives these entries by
 * example only, so every field but `count` is optional and unknown ones are allowed.
 */
export interface UnitPreviewSampleElsewhere {
  count: number;
  pipeline?: string;
  route?: number;
  /** The upstream step that dropped the records, with `dropped`. */
  step?: number;
  dropped?: boolean;
  discarded?: boolean;
  /** Records of the other signal on a shared topic, for example docs when logs were asked for. */
  signal?: string;
  [key: string]: unknown;
}

/**
 * An error on the way to the node, from an upstream step or a failed route condition. Given by
 * example only, like `UnitPreviewSampleElsewhere`.
 */
export interface UnitPreviewSampleProblem {
  effect: UnitPreviewProblemEffect;
  message: string;
  count: number;
  pipeline?: string;
  route?: number;
  step?: number;
  processor?: string;
  operation?: number;
  [key: string]: unknown;
}

export interface UnitPreviewSampleResponse {
  /** The node's input. */
  records: UnitPreviewRecord[];
  scanned: number;
  elsewhere: UnitPreviewSampleElsewhere[];
  problems: UnitPreviewSampleProblem[];
  /**
   * Where the read stopped. When present, it can be passed to the next `sample` call for older
   * data, whatever the `reason` (the decision's example has one with `limit`).
   */
  cursor?: string;
  reason: UnitPreviewSampleReason;
}

/** Identical errors grouped with a count, against the step and operation the user wrote. */
export interface UnitPreviewSimulateProblem {
  step: number;
  /** The id of the step's processor. Not reported by every service version, like `operation`. */
  processor?: string;
  operation?: number;
  effect: UnitPreviewProblemEffect;
  message: string;
  count: number;
}

export interface UnitPreviewSimulateStep {
  index: number;
  processor: string;
  /** Canonical OTTL paths of the fields the step added or changed. */
  fields: string[];
}

/**
 * `skipped`: the step's condition returned false. `not_run`: an earlier step dropped the record
 * or aborted its batch. `too_large`: the step ran without failing or dropping the record, but
 * its output, or that of the step before it, was too large for the service to keep, so it is
 * not known whether the step changed the record. Such a record has no `output`.
 */
export type UnitPreviewStepResult =
  | 'changed'
  | 'unchanged'
  | 'skipped'
  | 'dropped'
  | 'failed'
  | 'not_run'
  | 'too_large';

export interface UnitPreviewRecordStepResult {
  result: UnitPreviewStepResult;
  /** Indexes into the response's `problems`, on a failed step. */
  problems?: number[];
}

export interface UnitPreviewSimulatedRecord {
  id: string;
  /** One entry per step of the node, in order. */
  steps: UnitPreviewRecordStepResult[];
  /**
   * One item normally, none when the record was dropped and several when a step split it.
   * Missing on the records a `truncated` response had no room for.
   */
  output?: UnitPreviewOtlpItem[];
}

export interface UnitPreviewSimulateResponse {
  problems: UnitPreviewSimulateProblem[];
  steps: UnitPreviewSimulateStep[];
  /** Canonical OTTL paths of the fields added or changed between input and output. */
  detected_fields: string[];
  records: UnitPreviewSimulatedRecord[];
  /** True when the response reached its size limit. */
  truncated: boolean;
}
