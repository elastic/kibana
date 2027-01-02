/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ALERT_EVENTS_MAPPINGS,
  ID_MAX_LENGTH,
  MAX_REASON_TEMPLATE_LENGTH,
  signalEventStatusSchema,
} from '@kbn/alerting-v2-schemas';
import {
  alertEventSchema,
  alertEventStatus,
  buildRuleEventDocument,
  getAlertEventsResourceDefinition,
} from './alert_events';

describe('signal event statuses', () => {
  it('match the stored event statuses, so Create Signal can write every one of them', () => {
    expect([...signalEventStatusSchema.options].sort()).toEqual(
      Object.values(alertEventStatus).sort()
    );
  });
});

describe('getAlertEventsResourceDefinition', () => {
  it('maps routing.tags and does not map top-level routing_tags', () => {
    const { mappings } = getAlertEventsResourceDefinition();

    expect(mappings.properties).not.toHaveProperty('routing_tags');
    expect(mappings.properties?.routing).toEqual({
      type: 'object',
      properties: {
        tags: { type: 'keyword', ignore_above: 128 },
      },
    });
    expect(mappings.properties?.rule).toEqual({
      type: 'object',
      properties: {
        id: { type: 'keyword' },
        version: { type: 'long' },
      },
    });
  });

  it('maps the config object with type, id, and version', () => {
    expect(getAlertEventsResourceDefinition().mappings.properties?.config).toEqual({
      type: 'object',
      properties: {
        type: { type: 'keyword' },
        id: { type: 'keyword' },
        version: { type: 'long' },
      },
    });
  });

  it('has no retention by default', () => {
    expect(getAlertEventsResourceDefinition().lifecycle).toEqual({});
  });

  it('manages its lifecycle so retention changes reach existing data streams', () => {
    expect(getAlertEventsResourceDefinition().manageLifecycle).toBe(true);
  });

  it('maps the rendered reason as a keyword with a text sub-field', () => {
    expect(ALERT_EVENTS_MAPPINGS.properties?.reason).toMatchObject({
      type: 'keyword',
      fields: { text: { type: 'text' } },
    });
  });

  it('keeps the reason ignore_above equal to MAX_REASON_TEMPLATE_LENGTH; changing either needs a data stream version bump', () => {
    expect(ALERT_EVENTS_MAPPINGS.properties?.reason).toMatchObject({
      ignore_above: MAX_REASON_TEMPLATE_LENGTH,
    });
  });

  it('sets data_retention when a retention is provided', () => {
    expect(getAlertEventsResourceDefinition({ dataRetention: '90d' }).lifecycle).toEqual({
      data_retention: '90d',
    });
  });
});

describe('buildRuleEventDocument', () => {
  const baseParams = {
    '@timestamp': '2025-01-01T00:00:00.000Z',
    rule: { id: 'rule-1', version: 1 },
    group_hash: 'group-1',
    data: { 'host.name': 'host-a' },
    status: 'breached' as const,
    source: 'internal',
    type: 'signal' as const,
    space_id: 'default',
  };

  it('builds a rule event document with only the required fields', () => {
    expect(buildRuleEventDocument(baseParams)).toEqual({
      '@timestamp': '2025-01-01T00:00:00.000Z',
      rule: { id: 'rule-1', version: 1 },
      group_hash: 'group-1',
      data: { 'host.name': 'host-a' },
      status: 'breached',
      source: 'internal',
      type: 'signal',
      space_id: 'default',
    });
  });

  it('passes scheduled_timestamp through when provided', () => {
    expect(buildRuleEventDocument(baseParams)).not.toHaveProperty('scheduled_timestamp');

    expect(
      buildRuleEventDocument({ ...baseParams, scheduled_timestamp: '2024-12-31T23:59:00.000Z' })
        .scheduled_timestamp
    ).toBe('2024-12-31T23:59:00.000Z');
  });

  it('includes episode only when provided', () => {
    expect(buildRuleEventDocument(baseParams)).not.toHaveProperty('alert');

    const alert = buildRuleEventDocument({
      ...baseParams,
      type: 'alert',
      status: 'recovered',
      alert: { id: 'episode-1', status: 'inactive' },
    }).alert;

    expect(alert).toEqual({ id: 'episode-1', status: 'inactive' });
    expect(alert).not.toHaveProperty('status_count');
  });

  it('includes alert.status_count only when the alert status_count is provided', () => {
    expect(
      buildRuleEventDocument({
        ...baseParams,
        type: 'alert',
        alert: { id: 'episode-1', status: 'pending', status_count: 2 },
      }).alert
    ).toEqual({ id: 'episode-1', status: 'pending', status_count: 2 });
  });

  it('passes reason through when provided', () => {
    expect(buildRuleEventDocument(baseParams)).not.toHaveProperty('reason');

    expect(buildRuleEventDocument({ ...baseParams, reason: 'CPU on host-a is high' }).reason).toBe(
      'CPU on host-a is high'
    );
  });

  it('passes severity through when provided', () => {
    expect(buildRuleEventDocument(baseParams)).not.toHaveProperty('severity');

    expect(buildRuleEventDocument({ ...baseParams, severity: 'high' }).severity).toBe('high');
  });

  it('passes config through when provided', () => {
    expect(buildRuleEventDocument(baseParams)).not.toHaveProperty('config');

    const { rule, ...ruleLessParams } = baseParams;
    const config = { type: 'external_source', id: 'source-1', version: 2 };
    const doc = buildRuleEventDocument({ ...ruleLessParams, source: 'pagerduty', config });

    expect(doc.config).toEqual(config);
    expect(doc).not.toHaveProperty('rule');
  });
});

describe('alertEventSchema', () => {
  const eventWithReason = (reason: string) => ({
    '@timestamp': '2026-07-01T12:00:00.000Z',
    group_hash: 'group-1',
    data: {},
    status: 'breached' as const,
    source: 'internal',
    type: 'alert' as const,
    space_id: 'default',
    reason,
  });

  it('accepts a reason up to the template limit and rejects a longer one', () => {
    expect(
      alertEventSchema.safeParse(eventWithReason('a'.repeat(MAX_REASON_TEMPLATE_LENGTH))).success
    ).toBe(true);
    expect(
      alertEventSchema.safeParse(eventWithReason('a'.repeat(MAX_REASON_TEMPLATE_LENGTH + 1)))
        .success
    ).toBe(false);
  });

  it('validates an external event document with no rule and a vendor source', () => {
    const externalEvent = {
      '@timestamp': '2026-07-01T12:00:00.000Z',
      group_hash: 'pd-group-hash',
      data: { 'pd.incident.id': 'PD-123' },
      status: 'breached' as const,
      source: 'pagerduty',
      type: 'alert' as const,
      space_id: 'default',
      alert: { id: 'pd-episode-1', status: 'active' as const },
    };

    const result = alertEventSchema.safeParse(externalEvent);
    expect(result.success).toBe(true);
  });

  it('validates an external event document with a config object', () => {
    const event = {
      '@timestamp': '2026-07-01T12:00:00.000Z',
      config: { type: 'external_source', id: 'source-1', version: 2 },
      group_hash: 'pd-group-hash',
      data: {},
      status: 'breached' as const,
      source: 'pagerduty',
      type: 'alert' as const,
      space_id: 'default',
    };
    const isValidConfig = (config: Record<string, unknown>) =>
      alertEventSchema.safeParse({ ...event, config }).success;

    expect(alertEventSchema.safeParse(event).success).toBe(true);
    expect(isValidConfig({ ...event.config, type: 'anomaly_detector' })).toBe(true);
    expect(isValidConfig({ ...event.config, id: 'a'.repeat(ID_MAX_LENGTH) })).toBe(true);
  });

  it.each([
    ['an empty type', { type: '' }],
    ['a type with uppercase letters', { type: 'External_Source' }],
    ['a type with dashes', { type: 'external-source' }],
    ['a type starting with a digit', { type: '1_source' }],
    ['a type longer than 128 characters', { type: 'a'.repeat(129) }],
    ['an empty id', { id: '' }],
    ['an id longer than ID_MAX_LENGTH', { id: 'a'.repeat(ID_MAX_LENGTH + 1) }],
    ['a version of 0', { version: 0 }],
    ['a non-integer version', { version: 1.5 }],
    ['an unknown key', { name: 'PagerDuty' }],
  ])('rejects a config with %s', (_label, override) => {
    const event = {
      '@timestamp': '2026-07-01T12:00:00.000Z',
      config: { type: 'external_source', id: 'source-1', version: 1, ...override },
      group_hash: 'pd-group-hash',
      data: {},
      status: 'breached' as const,
      source: 'pagerduty',
      type: 'alert' as const,
      space_id: 'default',
    };

    expect(alertEventSchema.safeParse(event).success).toBe(false);
  });

  it.each(['type', 'id', 'version'])('rejects a config without %s', (key) => {
    const config: Record<string, unknown> = { type: 'external_source', id: 'source-1', version: 1 };
    delete config[key];

    const event = {
      '@timestamp': '2026-07-01T12:00:00.000Z',
      config,
      group_hash: 'pd-group-hash',
      data: {},
      status: 'breached' as const,
      source: 'pagerduty',
      type: 'alert' as const,
      space_id: 'default',
    };

    expect(alertEventSchema.safeParse(event).success).toBe(false);
  });

  it('validates routing tags on an event document and rejects an empty list', () => {
    const event = {
      '@timestamp': '2026-07-01T12:00:00.000Z',
      group_hash: 'pd-group-hash',
      data: {},
      status: 'breached' as const,
      source: 'pagerduty',
      type: 'alert' as const,
      space_id: 'default',
      routing: { tags: ['sre'] },
    };

    expect(alertEventSchema.safeParse(event).success).toBe(true);
    expect(alertEventSchema.safeParse({ ...event, routing: { tags: [] } }).success).toBe(false);
  });

  it('validates an internal event document with a rule object', () => {
    const internalEvent = {
      '@timestamp': '2026-07-01T12:00:00.000Z',
      rule: { id: 'rule-1', version: 3 },
      group_hash: 'rule-group-hash',
      data: {},
      status: 'breached' as const,
      source: 'internal',
      type: 'alert' as const,
      space_id: 'default',
    };

    const result = alertEventSchema.safeParse(internalEvent);
    expect(result.success).toBe(true);
  });
});
