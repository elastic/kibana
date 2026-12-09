/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DEFAULT_HISTORY_SNAPSHOT_RETENTION_DAYS,
  HistorySnapshotState,
  LATEST_LOG_EXTRACTION_DEFAULTS,
  LogExtractionConfig,
  LogExtractionOverride,
  LogExtractionTypeOverride,
} from './constants';

describe('LogExtractionConfig', () => {
  it('parses an empty object into LATEST_LOG_EXTRACTION_DEFAULTS', () => {
    expect(LogExtractionConfig.parse({})).toEqual(LATEST_LOG_EXTRACTION_DEFAULTS);
  });

  it('does not share array instances with LATEST_LOG_EXTRACTION_DEFAULTS', () => {
    const parsed = LogExtractionConfig.parse({});

    expect(parsed.additionalIndexPatterns).not.toBe(
      LATEST_LOG_EXTRACTION_DEFAULTS.additionalIndexPatterns
    );
    expect(parsed.excludedIndexPatterns).not.toBe(
      LATEST_LOG_EXTRACTION_DEFAULTS.excludedIndexPatterns
    );
  });
});

describe('LogExtractionTypeOverride', () => {
  it('accepts an empty object (no fields set)', () => {
    expect(LogExtractionTypeOverride.safeParse({}).success).toBe(true);
  });

  it('accepts a single field', () => {
    expect(LogExtractionTypeOverride.safeParse({ frequency: '10m' }).success).toBe(true);
  });

  it('accepts null for a cleared field', () => {
    expect(LogExtractionTypeOverride.safeParse({ frequency: null, delay: null }).success).toBe(
      true
    );
  });

  it('accepts all overridable fields at once', () => {
    expect(
      LogExtractionTypeOverride.safeParse({
        additionalIndexPatterns: ['logs-custom-*'],
        excludedIndexPatterns: ['logs-noisy-*'],
        lookbackPeriod: '6h',
        delay: '2m',
        docsLimit: 5000,
        maxLogsPerPage: 25000,
        frequency: '10m',
        maxTimeWindowSize: '30m',
        maxLogsPerWindow: 1000000,
        maxLogsPerWindowCapBehavior: 'defer',
      }).success
    ).toBe(true);
  });

  it('strips timeout — it is not overridable at the per-type level', () => {
    const result = LogExtractionTypeOverride.safeParse({ timeout: '59s' });
    expect(result.success).toBe(true);
    expect(result.success && result.data).not.toHaveProperty('timeout');
  });

  it('strips fieldHistoryLength — it is not overridable at the per-type level', () => {
    const result = LogExtractionTypeOverride.safeParse({ fieldHistoryLength: 10 });
    expect(result.success).toBe(true);
    expect(result.success && result.data).not.toHaveProperty('fieldHistoryLength');
  });

  it('rejects a wrongly typed value', () => {
    expect(LogExtractionTypeOverride.safeParse({ docsLimit: 'not-a-number' }).success).toBe(false);
  });
});

describe('ingestConcurrency', () => {
  it('is settable store-wide, between 1 and 8', () => {
    expect(LogExtractionOverride.safeParse({ ingestConcurrency: 1 }).success).toBe(true);
    expect(LogExtractionOverride.safeParse({ ingestConcurrency: 8 }).success).toBe(true);
    expect(LogExtractionOverride.safeParse({ ingestConcurrency: 0 }).success).toBe(false);
    expect(LogExtractionOverride.safeParse({ ingestConcurrency: 9 }).success).toBe(false);
    expect(LogExtractionOverride.safeParse({ ingestConcurrency: 1.5 }).success).toBe(false);
  });

  it('is not settable per entity type: the write is shared by all of them', () => {
    const result = LogExtractionTypeOverride.safeParse({ ingestConcurrency: 4 });
    expect(result.success && result.data).not.toHaveProperty('ingestConcurrency');
  });
});

describe('LogExtractionOverride', () => {
  it('accepts fieldHistoryLength, unlike LogExtractionTypeOverride', () => {
    expect(LogExtractionOverride.safeParse({ fieldHistoryLength: 10 }).success).toBe(true);
  });

  it('accepts null for fieldHistoryLength to clear it', () => {
    expect(LogExtractionOverride.safeParse({ fieldHistoryLength: null }).success).toBe(true);
  });

  it('strips timeout — it is not settable over HTTP', () => {
    const result = LogExtractionOverride.safeParse({ timeout: '59s' });
    expect(result.success).toBe(true);
    expect(result.success && result.data).not.toHaveProperty('timeout');
  });

  it('accepts an empty object', () => {
    expect(LogExtractionOverride.safeParse({}).success).toBe(true);
  });
});

describe('HistorySnapshotState', () => {
  it('defaults retentionDays to 30', () => {
    expect(HistorySnapshotState.parse({}).retentionDays).toBe(
      DEFAULT_HISTORY_SNAPSHOT_RETENTION_DAYS
    );
  });
});
