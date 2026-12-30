/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createSignalEventDataSchema,
  createSignalEventInternalDataSchema,
} from './create_signal_event_data_schema';

describe('createSignalEventDataSchema', () => {
  it('accepts a signal with only a source', () => {
    expect(createSignalEventDataSchema.safeParse({ source: 'datadog' }).success).toBe(true);
  });

  it('accepts the source, data, timestamp and severity', () => {
    const result = createSignalEventDataSchema.safeParse({
      source: 'datadog',
      data: { message: 'disk almost full' },
      timestamp: '2026-11-06T10:00:00.000Z',
      severity: 'high',
    });
    expect(result.success).toBe(true);
  });

  it('accepts an optional fingerprint or fingerprint_fields', () => {
    expect(
      createSignalEventDataSchema.safeParse({ source: 'datadog', fingerprint: 'fp-1' }).success
    ).toBe(true);
    expect(
      createSignalEventDataSchema.safeParse({
        source: 'datadog',
        fingerprint_fields: ['host'],
        data: { host: 'web-01' },
      }).success
    ).toBe(true);
  });

  it('rejects a missing source', () => {
    expect(createSignalEventDataSchema.safeParse({}).success).toBe(false);
  });

  it('rejects the reserved source prefix', () => {
    expect(createSignalEventDataSchema.safeParse({ source: 'elastic_monitoring' }).success).toBe(
      false
    );
  });

  it('rejects an alert lifecycle status', () => {
    expect(
      createSignalEventDataSchema.safeParse({ source: 'datadog', alert_status: 'active' }).success
    ).toBe(false);
  });

  it('rejects a rule id', () => {
    expect(
      createSignalEventDataSchema.safeParse({ source: 'datadog', rule_id: 'rule-1' }).success
    ).toBe(false);
  });

  it('rejects routing tags', () => {
    expect(
      createSignalEventDataSchema.safeParse({ source: 'datadog', routing: { tags: ['sre'] } })
        .success
    ).toBe(false);
  });

  it('rejects top-level routing_tags', () => {
    expect(
      createSignalEventDataSchema.safeParse({ source: 'datadog', routing_tags: ['sre'] }).success
    ).toBe(false);
  });

  it('rejects config, so only server code can set it', () => {
    expect(
      createSignalEventDataSchema.safeParse({
        source: 'datadog',
        config: { type: 'alerting_external_source', id: 'source-1', version: 3 },
      }).success
    ).toBe(false);
  });

  it('rejects an invalid severity and unknown keys', () => {
    expect(
      createSignalEventDataSchema.safeParse({ source: 'datadog', severity: 'urgent' }).success
    ).toBe(false);
    expect(createSignalEventDataSchema.safeParse({ source: 'datadog', extra: 1 }).success).toBe(
      false
    );
  });

  it.each(['breached', 'recovered', 'no_data'])('accepts the signal status %s', (status) => {
    const result = createSignalEventDataSchema.safeParse({ source: 'datadog', status });
    expect(result.success).toBe(true);
    expect(result.data?.status).toBe(status);
  });

  it('leaves the status unset when the caller sends none, so the client can default it', () => {
    const result = createSignalEventDataSchema.safeParse({ source: 'datadog' });
    expect(result.data).not.toHaveProperty('status');
  });

  it('rejects a status that is not a signal status', () => {
    expect(
      createSignalEventDataSchema.safeParse({ source: 'datadog', status: 'active' }).success
    ).toBe(false);
  });
});

describe('createSignalEventInternalDataSchema', () => {
  it('accepts a source under the reserved prefix', () => {
    expect(
      createSignalEventInternalDataSchema.safeParse({ source: 'elastic.nightshift_detection' })
        .success
    ).toBe(true);
  });

  it('still rejects an empty source, a lifecycle status, a rule id and unknown keys', () => {
    expect(createSignalEventInternalDataSchema.safeParse({ source: '' }).success).toBe(false);
    expect(
      createSignalEventInternalDataSchema.safeParse({ source: 'datadog', alert_status: 'active' })
        .success
    ).toBe(false);
    expect(
      createSignalEventInternalDataSchema.safeParse({ source: 'datadog', rule_id: 'rule-1' })
        .success
    ).toBe(false);
    expect(
      createSignalEventInternalDataSchema.safeParse({ source: 'datadog', extra: 1 }).success
    ).toBe(false);
  });

  it('accepts an optional external_source config, with or without a version', () => {
    const config = { type: 'alerting_external_source', id: 'source-1', version: 3 };

    expect(
      createSignalEventInternalDataSchema.safeParse({ source: 'datadog', config }).data?.config
    ).toEqual(config);
    expect(
      createSignalEventInternalDataSchema.safeParse({
        source: 'datadog',
        config: { type: 'alerting_external_source', id: 'source-1' },
      }).success
    ).toBe(true);
  });

  it('rejects a config with an unknown type, a missing id or extra keys', () => {
    expect(
      createSignalEventInternalDataSchema.safeParse({
        source: 'datadog',
        config: { type: 'datadog', id: 'source-1' },
      }).success
    ).toBe(false);
    expect(
      createSignalEventInternalDataSchema.safeParse({
        source: 'datadog',
        config: { type: 'alerting_external_source' },
      }).success
    ).toBe(false);
    expect(
      createSignalEventInternalDataSchema.safeParse({
        source: 'datadog',
        config: { type: 'alerting_external_source', id: 'source-1', extra: true },
      }).success
    ).toBe(false);
  });

  it('accepts the same status values as the external schema', () => {
    expect(
      createSignalEventInternalDataSchema.safeParse({ source: 'datadog', status: 'no_data' })
        .success
    ).toBe(true);
    expect(
      createSignalEventInternalDataSchema.safeParse({ source: 'datadog', status: 'active' }).success
    ).toBe(false);
  });
});
