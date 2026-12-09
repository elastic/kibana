/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';

export const DEFAULT_HISTORY_SNAPSHOT_FREQUENCY = '24h';
export const DEFAULT_HISTORY_SNAPSHOT_RETENTION_DAYS = 60;
export const MAX_HISTORY_SNAPSHOT_RETENTION_DAYS = 3650; // 10 years

export const LOG_EXTRACTION_DELAY_DEFAULT = '1m';
export const LOG_EXTRACTION_LOOKBACK_PERIOD_DEFAULT = '3h';
export const LOG_EXTRACTION_FREQUENCY_DEFAULT = '1m';
// Max amount of entities to extract in one ESQL query
export const LOG_EXTRACTION_DOCS_LIMIT_DEFAULT = 10000;
// Max raw log documents per logs to be processed in a query (inside elastic search)
export const LOG_EXTRACTION_MAX_LOGS_PER_PAGE_DEFAULT = 50_000;
export const LOG_EXTRACTION_TIMEOUT_DEFAULT = '59s';
export const LOG_EXTRACTION_MAX_TIME_WINDOW_SIZE_DEFAULT = '15m';
// Max total raw log documents to process per task run; 0 = no cap
export const LOG_EXTRACTION_MAX_LOGS_PER_WINDOW_DEFAULT = 100_000;
export const LOG_EXTRACTION_CAP_BEHAVIOR_DEFAULT = 'drop' as const;
// Bulk requests one write sends at the same time. 1 sends them one after another. Store-wide only,
// as a safety valve: set it back to 1 if the cluster shows write rejections or dropped documents.
export const LOG_EXTRACTION_INGEST_CONCURRENCY_DEFAULT = 2;
export const LOG_EXTRACTION_INGEST_CONCURRENCY_MAX = 8;

export const MAX_EXCLUDED_USER_NAMES = 200;

/** Bounds for HTTP/SO string fields to prevent unbounded-input DoS. */
export const MAX_DURATION_STRING_LENGTH = 32;
export const MAX_INDEX_PATTERN_LENGTH = 2048;
export const MAX_INDEX_PATTERNS = 1000;
export const MAX_ERROR_MESSAGE_LENGTH = 2048;
export const MAX_TIMESTAMP_STRING_LENGTH = 64;

const durationString = lazySchema(() =>
  z
    .string()
    .max(MAX_DURATION_STRING_LENGTH)
    .regex(/[smdh]$/)
);

const indexPatternString = lazySchema(() => z.string().max(MAX_INDEX_PATTERN_LENGTH));
const indexPatternsArray = lazySchema(() => z.array(indexPatternString).max(MAX_INDEX_PATTERNS));

// Schema for field validation (no defaults)
export const LogExtractionObj = lazySchema(() =>
  z.object({
    additionalIndexPatterns: indexPatternsArray,
    excludedIndexPatterns: indexPatternsArray,
    fieldHistoryLength: z.number().int(),
    lookbackPeriod: durationString,
    delay: durationString,
    docsLimit: z.number().int().min(1),
    maxLogsPerPage: z.number().int().min(1),
    timeout: durationString,
    frequency: durationString,
    maxTimeWindowSize: durationString,
    maxLogsPerWindow: z.number().int().min(0),
    maxLogsPerWindowCapBehavior: z.enum(['defer', 'drop']),
    ingestConcurrency: z.number().int().min(1).max(LOG_EXTRACTION_INGEST_CONCURRENCY_MAX),
  })
);

/** Field schemas of an object schema. Not `z.ZodRawShape`, which widens values to a type without the `.nullable()` builder. */
type ZodFields = Record<string, z.ZodType>;

/** Maps every field of `T` to an optional, nullable version of itself. */
type NullishFields<T extends ZodFields> = {
  [K in keyof T]: z.ZodOptional<z.ZodNullable<T[K]>>;
};

/** Makes every field optional and nullable, so an omitted field is left alone and a null field is cleared. */
const nullishFields = <T extends ZodFields>(fields: T): NullishFields<T> =>
  Object.fromEntries(
    Object.entries(fields).map(([key, fieldSchema]) => [key, fieldSchema.nullable().optional()])
  ) as NullishFields<T>;

export type LogExtractionOverride = z.infer<typeof LogExtractionOverride>;
/** Store-wide override layer. `timeout` is not settable over HTTP. */
export const LogExtractionOverride = lazySchema(() =>
  z.object(nullishFields(LogExtractionObj.omit({ timeout: true }).shape))
);

export type LogExtractionTypeOverride = z.infer<typeof LogExtractionTypeOverride>;
/** Per entity-type override layer, stored on the engine descriptor. Drops the two fields that are never read at runtime. */
export const LogExtractionTypeOverride = lazySchema(() =>
  z.object(
    nullishFields(
      LogExtractionObj.omit({ timeout: true, fieldHistoryLength: true, ingestConcurrency: true })
        .shape
    )
  )
);

/** Minimum allowed sampling rate: 10 % of documents. Zero is excluded to prevent accidentally
 * silencing non-priority extraction entirely via a misconfigured override. */
export const MIN_SAMPLING_RATE = 0.1;

export type NonPriorityLogExtractionTypeOverride = z.infer<
  typeof NonPriorityLogExtractionTypeOverride
>;
/**
 * Non-priority-specific per entity-type override layer. Separate from LogExtractionTypeOverride
 * so non-priority fields never appear in the shared config schema.
 *
 * Excludes `additionalIndexPatterns` and `excludedIndexPatterns` (shared with all modes via
 * logExtractionConfig), `timeout` and `fieldHistoryLength` (never read at runtime).
 *
 * Stored on the engine descriptor as `nonPriorityLogExtractionConfig`, written through
 * `nonPriorityOverride` on internal `PUT /internal/security/entity_store/{entityType}`.
 */
export const NonPriorityLogExtractionTypeOverride = lazySchema(() =>
  z.object({
    ...nullishFields(
      LogExtractionObj.omit({
        timeout: true,
        fieldHistoryLength: true,
        additionalIndexPatterns: true,
        excludedIndexPatterns: true,
        ingestConcurrency: true,
      }).shape
    ),
    samplingRate: z.number().min(MIN_SAMPLING_RATE).max(1).nullable().optional(),
  })
);

export type LogExtractionConfig = z.infer<typeof LogExtractionConfig>;

/**
 * Current defaults as a plain object. Source of truth for `LogExtractionConfig` field defaults;
 * kept as data (not derived via `.parse({})`) so the lazy schema is not materialized at module load.
 * Typed against `LogExtractionObj` rather than `LogExtractionConfig` to avoid a circular type reference.
 */
export const LATEST_LOG_EXTRACTION_DEFAULTS = {
  additionalIndexPatterns: [],
  excludedIndexPatterns: [],
  fieldHistoryLength: 10,
  lookbackPeriod: LOG_EXTRACTION_LOOKBACK_PERIOD_DEFAULT,
  delay: LOG_EXTRACTION_DELAY_DEFAULT,
  docsLimit: LOG_EXTRACTION_DOCS_LIMIT_DEFAULT,
  maxLogsPerPage: LOG_EXTRACTION_MAX_LOGS_PER_PAGE_DEFAULT,
  timeout: LOG_EXTRACTION_TIMEOUT_DEFAULT,
  frequency: LOG_EXTRACTION_FREQUENCY_DEFAULT,
  maxTimeWindowSize: LOG_EXTRACTION_MAX_TIME_WINDOW_SIZE_DEFAULT,
  maxLogsPerWindow: LOG_EXTRACTION_MAX_LOGS_PER_WINDOW_DEFAULT,
  maxLogsPerWindowCapBehavior: LOG_EXTRACTION_CAP_BEHAVIOR_DEFAULT,
  ingestConcurrency: LOG_EXTRACTION_INGEST_CONCURRENCY_DEFAULT,
} satisfies z.infer<typeof LogExtractionObj>;

// schema for defaults
export const LogExtractionConfig = lazySchema(() => {
  const base = LogExtractionObj.shape;
  const defaults = LATEST_LOG_EXTRACTION_DEFAULTS;

  return z.object({
    additionalIndexPatterns: base.additionalIndexPatterns.default([
      ...defaults.additionalIndexPatterns,
    ]),
    excludedIndexPatterns: base.excludedIndexPatterns.default([...defaults.excludedIndexPatterns]),
    fieldHistoryLength: base.fieldHistoryLength.default(defaults.fieldHistoryLength),
    lookbackPeriod: base.lookbackPeriod.default(defaults.lookbackPeriod),
    delay: base.delay.default(defaults.delay),
    docsLimit: base.docsLimit.default(defaults.docsLimit),
    maxLogsPerPage: base.maxLogsPerPage.default(defaults.maxLogsPerPage),
    timeout: base.timeout.default(defaults.timeout),
    frequency: base.frequency.default(defaults.frequency),
    maxTimeWindowSize: base.maxTimeWindowSize.default(defaults.maxTimeWindowSize),
    maxLogsPerWindow: base.maxLogsPerWindow.default(defaults.maxLogsPerWindow),
    maxLogsPerWindowCapBehavior: base.maxLogsPerWindowCapBehavior.default(
      defaults.maxLogsPerWindowCapBehavior
    ),
    ingestConcurrency: base.ingestConcurrency.default(defaults.ingestConcurrency),
  });
});

export type HistorySnapshotStatus = z.infer<typeof HistorySnapshotStatus>;
export const HistorySnapshotStatus = lazySchema(() => z.enum(['started', 'stopped']));

/** User-settable fields with no defaults — use this for HTTP request body schemas. */
export type HistorySnapshotParams = z.infer<typeof HistorySnapshotParams>;
export const HistorySnapshotParams = lazySchema(() =>
  z.object({
    frequency: durationString,
    retentionDays: z.number().int().min(1).max(MAX_HISTORY_SNAPSHOT_RETENTION_DAYS),
  })
);

export type HistorySnapshotState = z.infer<typeof HistorySnapshotState>;
export const HistorySnapshotState = lazySchema(() =>
  z.object({
    status: HistorySnapshotStatus.default('started'),
    frequency: HistorySnapshotParams.shape.frequency.default(DEFAULT_HISTORY_SNAPSHOT_FREQUENCY),
    retentionDays: HistorySnapshotParams.shape.retentionDays.default(
      DEFAULT_HISTORY_SNAPSHOT_RETENTION_DAYS
    ),
    lastExecutionTimestamp: z.string().max(MAX_TIMESTAMP_STRING_LENGTH).optional(),
    lastError: z
      .object({
        message: z.string().max(MAX_ERROR_MESSAGE_LENGTH),
        timestamp: z.string().max(MAX_TIMESTAMP_STRING_LENGTH).optional(),
      })
      .optional(),
  })
);

export type EntityStoreGlobalState = z.infer<typeof EntityStoreGlobalState>;
export const EntityStoreGlobalState = lazySchema(() =>
  z.object({
    historySnapshot: HistorySnapshotState,
    logsExtraction: LogExtractionConfig,
    excludedUserNames: z.array(z.string()).max(MAX_EXCLUDED_USER_NAMES).default([]),
  })
);

export type EntityStoreGlobalStateOverrides = z.infer<typeof EntityStoreGlobalStateOverrides>;

// Schema for persisted global state shape: logExtraction keeps overrides only, historySnapshot is persisted in full.
export const EntityStoreGlobalStateOverrides = lazySchema(() =>
  z
    .object({
      // 'legacy': logsExtraction holds overrides + defaults (data_backfill)
      // 'latest': logsExtraction holds overrides only. (new writes)
      defaultsVersion: z.enum(['legacy', 'latest']),
      historySnapshot: HistorySnapshotState,
      logsExtraction: LogExtractionObj.partial(),
      excludedUserNames: z.array(z.string()).max(MAX_EXCLUDED_USER_NAMES),
    })
    .partial()
);
