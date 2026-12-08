/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CreateAlertRuleInput } from '../../../../common/types/alerts';
import {
  createDefaultBuilderState,
  fromAlertRuleInput,
  parseBuilderThreshold,
  toAlertRuleInput,
  type AlertRuleBuilderState,
} from './builder_state';

const state = (patch: Partial<AlertRuleBuilderState>): AlertRuleBuilderState => ({
  ...createDefaultBuilderState(),
  serviceName: 'otel-shop',
  threshold: '2500',
  minSamples: '20',
  ...patch,
});

describe('builder_state', () => {
  it.each<CreateAlertRuleInput>([
    {
      templateId: 'web_vital',
      serviceName: 'otel-shop',
      vital: 'inp',
      threshold: 200,
      minSamples: 20,
      environment: 'production',
      groupBy: ['page'],
      filters: { country: [{ value: 'DE', exclude: true }] },
    },
    { templateId: 'js_error_rate', serviceName: 'otel-shop', threshold: 0.05, minSamples: 50 },
    {
      templateId: 'error_group_spike',
      serviceName: 'otel-shop',
      threshold: 10,
      minSamples: 1,
      errorType: 'TypeError',
    },
    {
      templateId: 'traffic_drop',
      serviceName: 'otel-shop',
      metric: 'page_loads',
      threshold: 100,
      minSamples: 1,
    },
    {
      templateId: 'mobile_crash_free_sessions',
      serviceName: 'shop-mobile',
      threshold: 0.99,
      minSamples: 100,
      osName: 'Android',
      release: '1.2.0',
    },
    {
      templateId: 'mobile_freeze_rate',
      serviceName: 'shop-mobile',
      freezeKind: 'hang',
      threshold: 0.01,
      minSamples: 100,
    },
  ])('round-trips a $templateId input', (input) => {
    expect(toAlertRuleInput(fromAlertRuleInput(input))).toEqual(input);
  });

  it('is incomplete without an application or with an invalid number', () => {
    expect(toAlertRuleInput(state({ serviceName: '' }))).toBeNull();
    expect(toAlertRuleInput(state({ threshold: '' }))).toBeNull();
    expect(toAlertRuleInput(state({ threshold: '-1' }))).toBeNull();
    expect(toAlertRuleInput(state({ minSamples: '0' }))).toBeNull();
    expect(toAlertRuleInput(state({ minSamples: '1.5' }))).toBeNull();
  });

  it('reads rate thresholds as percentages, capped at 100', () => {
    expect(parseBuilderThreshold({ templateId: 'js_error_rate', threshold: '5' })).toBe(0.05);
    expect(
      parseBuilderThreshold({ templateId: 'js_error_rate', threshold: '101' })
    ).toBeUndefined();
  });

  it('scopes to the error group only while asked to', () => {
    const errorGroup = { errorType: 'TypeError', errorGroupId: 'a'.repeat(64) };
    const base = { templateId: 'error_group_spike' as const, threshold: '10', errorGroup };

    expect(toAlertRuleInput(state({ ...base, scopeToErrorGroup: true }))).toMatchObject({
      errorType: 'TypeError',
      errorGroupId: 'a'.repeat(64),
    });
    expect(toAlertRuleInput(state({ ...base, scopeToErrorGroup: false }))).not.toHaveProperty(
      'errorType'
    );
  });

  it('drops the all-environments value', () => {
    expect(toAlertRuleInput(state({ environment: 'ENVIRONMENT_ALL' }))).not.toHaveProperty(
      'environment'
    );
  });
});
