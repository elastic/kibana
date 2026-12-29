/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CUSTOM_FIELD_NAME, getTelemetryFieldName } from './get_telemetry_field_name';

describe('getTelemetryFieldName', () => {
  it.each([
    'host.name',
    'kibana.alert.rule.name',
    'kibana.alert.risk_score',
    'kibana.alert.ancestors.id',
    'kibana.alert.rule.threat.tactic.name',
  ])('should return %s for a schema field', (fieldName) => {
    expect(getTelemetryFieldName(fieldName)).toBe(fieldName);
  });

  it.each(['my_company.secret_field', 'host.name.custom', 'kibana.customer_secret', 'constructor'])(
    'should return custom for %s',
    (fieldName) => {
      expect(getTelemetryFieldName(fieldName)).toBe(CUSTOM_FIELD_NAME);
    }
  );
});
