/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getBreachEsqlQuery } from '@kbn/alerting-v2-schemas';
import { buildAlertRuleData } from '../../../../common/alert_templates';
import type { DigitalExperienceServices } from '../../../types';
import { createAlertRuleBuilder } from './alert_rule_builder';
import { createDefaultBuilderState } from './builder_state';

const builder = createAlertRuleBuilder(() => Promise.resolve({} as DigitalExperienceServices));
// The builder's validation reads only its own state.
const flyoutState = {} as Parameters<NonNullable<typeof builder.validate>>[0];

describe('createAlertRuleBuilder', () => {
  it('reopens a rule it built from its breach query', () => {
    const { query, time_field: timeField } = buildAlertRuleData({
      templateId: 'traffic_drop',
      serviceName: 'otel-shop',
      metric: 'page_loads',
      threshold: 100,
      minSamples: 1,
    });

    expect(builder.parseState({ query: getBreachEsqlQuery(query), timeField })).toMatchObject({
      serviceName: 'otel-shop',
      templateId: 'traffic_drop',
      metric: 'page_loads',
      threshold: '100',
      minSamples: '1',
    });
  });

  it('falls back to ES|QL for a query it did not build', () => {
    expect(builder.parseState({ query: 'FROM logs-* | LIMIT 1', timeField: '@timestamp' })).toBe(
      null
    );
  });

  it('is valid only once the state describes a complete rule', () => {
    const state = createDefaultBuilderState();
    expect(builder.validate?.(flyoutState, undefined)).toBe(false);
    expect(builder.validate?.(flyoutState, state)).toBe(false);
    expect(
      builder.validate?.(flyoutState, {
        ...state,
        serviceName: 'otel-shop',
        threshold: '2500',
        minSamples: '20',
      })
    ).toBe(true);
  });
});
