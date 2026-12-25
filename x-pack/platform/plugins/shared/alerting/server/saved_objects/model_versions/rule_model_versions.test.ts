/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ruleModelVersions } from './rule_model_versions';

const mockRule = {
  name: 'my rule',
  enabled: true,
  consumer: 'alerts',
  tags: [],
  alertTypeId: '.test',
  apiKeyOwner: 'elastic',
  apiKey: null,
  createdBy: 'elastic',
  updatedBy: 'elastic',
  updatedAt: '2024-01-02T00:00:00.000Z',
  createdAt: '2024-01-01T00:00:00.000Z',
  muteAll: false,
  mutedInstanceIds: [],
  throttle: null,
  revision: 0,
  legacyId: null,
  actions: [],
  executionStatus: {
    status: 'pending',
    lastExecutionDate: '2024-01-01T00:00:00.000Z',
    error: null,
    warning: null,
  },
  params: {},
};

const mockIntervalSchedule = { interval: '1m' };
const mockRruleSchedule = {
  rrule: { freq: 3, interval: 1, tzid: 'UTC', byhour: [9], byminute: [0] },
};

const getForwardCompatibilityValidator =
  (version: '18' | '19') => (attributes: Record<string, unknown>) => {
    const forwardCompatibility = ruleModelVersions[version]?.schemas?.forwardCompatibility;
    if (!forwardCompatibility) {
      throw new Error('Missing forwardCompatibility schema');
    }
    return typeof forwardCompatibility === 'function'
      ? forwardCompatibility(attributes)
      : forwardCompatibility.validate(attributes);
  };

describe('rule model version 18', () => {
  const schemas = ruleModelVersions['18']?.schemas;
  const validateForwardCompatibility = getForwardCompatibilityValidator('18');

  it('reads rules with an interval or rrule schedule', () => {
    expect(() =>
      validateForwardCompatibility({ ...mockRule, schedule: mockIntervalSchedule })
    ).not.toThrow();
    expect(() =>
      validateForwardCompatibility({ ...mockRule, schedule: mockRruleSchedule })
    ).not.toThrow();
  });

  it('creates rules with an interval schedule', () => {
    expect(() =>
      schemas?.create?.validate({ ...mockRule, schedule: mockIntervalSchedule })
    ).not.toThrow();
  });

  // rrule rules are not counted by the schedule limit yet, so they can't be created or imported
  it('does not create rules with an rrule schedule', () => {
    expect(() => schemas?.create?.validate({ ...mockRule, schedule: mockRruleSchedule })).toThrow();
  });
});

describe('rule model version 19', () => {
  const schemas = ruleModelVersions['19']?.schemas;
  const validateForwardCompatibility = getForwardCompatibilityValidator('19');

  it('reads rules with an interval or rrule schedule', () => {
    expect(() =>
      validateForwardCompatibility({ ...mockRule, schedule: mockIntervalSchedule })
    ).not.toThrow();
    expect(() =>
      validateForwardCompatibility({ ...mockRule, schedule: mockRruleSchedule })
    ).not.toThrow();
  });

  it('creates rules with an interval or rrule schedule', () => {
    expect(() =>
      schemas?.create?.validate({ ...mockRule, schedule: mockIntervalSchedule })
    ).not.toThrow();
    expect(() =>
      schemas?.create?.validate({ ...mockRule, schedule: mockRruleSchedule })
    ).not.toThrow();
  });
});
