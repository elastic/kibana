/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  buildClassicKqlFilter,
  durationUsToMs,
  getAlertDurationMs,
  getClassicGrouping,
  getV2Grouping,
  validateKql,
} from './active_alert_fields';

describe('getClassicGrouping', () => {
  it('flattens kibana.alert.grouping', () => {
    expect(
      getClassicGrouping({ 'kibana.alert.grouping': { service: { name: 'checkout' } } })
    ).toEqual({ fields: ['service.name'], data: { 'service.name': 'checkout' } });
  });

  it('falls back to the instance id', () => {
    expect(getClassicGrouping({ 'kibana.alert.instance.id': 'host-1' })).toEqual({
      fields: ['kibana.alert.instance.id'],
      data: { 'kibana.alert.instance.id': 'host-1' },
    });
  });

  it('ignores the catch-all instance id', () => {
    expect(getClassicGrouping({ 'kibana.alert.instance.id': '*' }).fields).toEqual([]);
  });
});

describe('getV2Grouping', () => {
  it('reads the rule grouping fields from the episode data', () => {
    expect(getV2Grouping(['service.name'], '{"service":{"name":"checkout"}}')).toEqual({
      fields: ['service.name'],
      data: { service: { name: 'checkout' } },
    });
  });

  it('is empty for an ungrouped rule', () => {
    expect(getV2Grouping(undefined, '{"a":1}').fields).toEqual([]);
  });
});

describe('getAlertDurationMs', () => {
  it('prefers the recorded duration', () => {
    expect(getAlertDurationMs({ durationMs: 5000, startedAt: '2020-01-01T00:00:00Z' })).toBe(5000);
  });

  it('falls back to the time since start', () => {
    expect(
      getAlertDurationMs({
        startedAt: '2020-01-01T00:00:00Z',
        now: new Date('2020-01-01T00:01:00Z').getTime(),
      })
    ).toBe(60_000);
  });

  it('is undefined with neither', () => {
    expect(getAlertDurationMs({})).toBeUndefined();
  });
});

describe('durationUsToMs', () => {
  it('converts microseconds', () => {
    expect(durationUsToMs(2_000_000)).toBe(2000);
    expect(durationUsToMs(['3000'])).toBe(3);
    expect(durationUsToMs(undefined)).toBeUndefined();
  });
});

describe('KQL helpers', () => {
  it('validates syntax', () => {
    expect(validateKql('')).toEqual({ isValid: true });
    expect(validateKql('service.name: checkout')).toEqual({ isValid: true });
    expect(validateKql('service.name: (')).toEqual({ isValid: false });
  });

  it('builds an ES query for classic alerts', () => {
    expect(buildClassicKqlFilter('  ')).toBeUndefined();
    expect(buildClassicKqlFilter('kibana.alert.rule.name: foo')).toEqual({
      bool: { should: [{ match: { 'kibana.alert.rule.name': 'foo' } }], minimum_should_match: 1 },
    });
  });
});
