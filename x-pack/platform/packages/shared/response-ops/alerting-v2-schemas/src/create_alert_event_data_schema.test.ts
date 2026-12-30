/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createAlertEventDataSchema,
  createAlertEventInternalDataSchema,
} from './create_alert_event_data_schema';
import {
  ID_MAX_LENGTH,
  MAX_ALERT_EVENT_DATA_KEYS,
  MAX_FINGERPRINT_FIELDS,
  MAX_FINGERPRINT_LENGTH,
} from './constants';

describe('create alert event body schemas', () => {
  const baseWithSource = { source: 'datadog', fingerprint: 'fp-1' };
  const baseWithoutSource = { fingerprint: 'fp-1' };

  it('accepts a well-formed body with required source', () => {
    expect(
      createAlertEventDataSchema.safeParse({
        ...baseWithSource,
        timestamp: '2026-07-29T12:00:00.000Z',
        data: { rule_name: 'CPU high' },
      }).success
    ).toBe(true);
  });

  it('requires source on the canonical schema and not on the path body schema', () => {
    expect(createAlertEventDataSchema.safeParse(baseWithoutSource).success).toBe(false);
  });

  it('rejects oversized fingerprint / source / fingerprint_fields', () => {
    expect(
      createAlertEventDataSchema.safeParse({
        ...baseWithSource,
        fingerprint: 'x'.repeat(MAX_FINGERPRINT_LENGTH + 1),
      }).success
    ).toBe(false);
    expect(
      createAlertEventDataSchema.safeParse({
        ...baseWithSource,
        source: 'x'.repeat(ID_MAX_LENGTH + 1),
      }).success
    ).toBe(false);
    expect(
      createAlertEventDataSchema.safeParse({
        ...baseWithSource,
        fingerprint: undefined,
        fingerprint_fields: Array.from({ length: MAX_FINGERPRINT_FIELDS + 1 }, (_, i) => `f${i}`),
      }).success
    ).toBe(false);
  });

  it('rejects too many data keys and invalid timestamps', () => {
    const data = Object.fromEntries(
      Array.from({ length: MAX_ALERT_EVENT_DATA_KEYS + 1 }, (_, i) => [`k${i}`, i])
    );
    expect(createAlertEventDataSchema.safeParse({ ...baseWithSource, data }).success).toBe(false);
    expect(
      createAlertEventDataSchema.safeParse({
        ...baseWithSource,
        timestamp: 'not-a-datetime',
      }).success
    ).toBe(false);
  });

  it('requires one of fingerprint, fingerprint_fields, or rule_id on schema', () => {
    expect(createAlertEventDataSchema.safeParse({ source: 'datadog' }).success).toBe(false);
    expect(
      createAlertEventDataSchema.safeParse({ source: 'datadog', rule_id: 'mon-1' }).success
    ).toBe(true);
  });

  it('rejects unknown top-level keys (closed schema, no passthrough)', () => {
    expect(
      createAlertEventDataSchema.safeParse({
        ...baseWithSource,
        monitor_id: '55501',
      }).success
    ).toBe(false);
  });

  it('accepts optional routing.tags and rejects an empty, oversized, or too-long list', () => {
    expect(
      createAlertEventDataSchema.safeParse({
        ...baseWithSource,
        routing: { tags: ['sre', 'payments'] },
      }).data?.routing?.tags
    ).toEqual(['sre', 'payments']);

    expect(
      createAlertEventDataSchema.safeParse({ ...baseWithSource, routing: { tags: [] } }).success
    ).toBe(false);
    expect(
      createAlertEventDataSchema.safeParse({
        ...baseWithSource,
        routing: { tags: Array.from({ length: 21 }, (_, i) => `route-${i}`) },
      }).success
    ).toBe(false);
    expect(
      createAlertEventDataSchema.safeParse({
        ...baseWithSource,
        routing: { tags: ['a'.repeat(129)] },
      }).success
    ).toBe(false);
  });

  it('rejects the reserved source prefix on the workflow step schema', () => {
    expect(
      createAlertEventDataSchema.safeParse({
        ...baseWithSource,
        source: 'elastic.significant_events',
      }).success
    ).toBe(false);
  });

  it('rejects config on the workflow step schema, so only server code can set it', () => {
    expect(
      createAlertEventDataSchema.safeParse({
        ...baseWithSource,
        config: { type: 'external_source', id: 'source-1', version: 3 },
      }).success
    ).toBe(false);
  });

  it('accepts a source under the reserved prefix on the internal schema', () => {
    expect(
      createAlertEventInternalDataSchema.safeParse({
        ...baseWithSource,
        source: 'elastic.significant_events',
      }).success
    ).toBe(true);
    expect(
      createAlertEventInternalDataSchema.safeParse({ ...baseWithSource, source: '' }).success
    ).toBe(false);
  });

  it('accepts an optional config on the internal schema', () => {
    const config = { type: 'external_source', id: 'source-1', version: 3 };

    expect(
      createAlertEventInternalDataSchema.safeParse({ ...baseWithSource, config }).data?.config
    ).toEqual(config);
    expect(createAlertEventInternalDataSchema.safeParse(baseWithSource).success).toBe(true);
  });

  it('applies the same identity and unknown-key rules on the internal schema', () => {
    expect(createAlertEventInternalDataSchema.safeParse({ source: 'datadog' }).success).toBe(false);
    expect(
      createAlertEventInternalDataSchema.safeParse({ ...baseWithSource, monitor_id: '55501' })
        .success
    ).toBe(false);
  });

  it('rejects a config with a malformed type, a missing or oversized id, a missing or bad version, or extra keys', () => {
    const config = { type: 'external_source', id: 'source-1', version: 3 };
    const invalidConfigs = [
      { ...config, type: 'External-Source' },
      { type: 'external_source', version: 3 },
      { ...config, id: '' },
      { ...config, id: 'x'.repeat(ID_MAX_LENGTH + 1) },
      { type: 'external_source', id: 'source-1' },
      { ...config, version: 0 },
      { ...config, version: 1.5 },
      { ...config, extra: true },
    ];

    for (const invalidConfig of invalidConfigs) {
      expect(
        createAlertEventInternalDataSchema.safeParse({ ...baseWithSource, config: invalidConfig })
          .success
      ).toBe(false);
    }
  });

  it('rejects top-level routing_tags', () => {
    expect(
      createAlertEventDataSchema.safeParse({ ...baseWithSource, routing_tags: ['sre'] }).success
    ).toBe(false);
  });

  it('allows vendor dimensions under data with explicit fingerprint_fields paths', () => {
    expect(
      createAlertEventDataSchema.safeParse({
        source: 'datadog',
        fingerprint_fields: ['data.monitor_id', 'data.scope'],
        data: { monitor_id: '55501', scope: 'host:web-01' },
      }).success
    ).toBe(true);
  });
});
