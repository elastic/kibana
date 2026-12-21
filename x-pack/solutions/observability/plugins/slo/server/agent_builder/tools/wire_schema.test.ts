/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createSLOParamsSchema, updateSLOParamsSchema } from '@kbn/slo-schema';
import { sloCreateWireSchema, sloUpdateWireSchema } from './wire_schema';

const input = {
  name: 'checkout availability',
  description: 'Checkout requests that succeed',
  indicator: {
    type: 'sli.kql.custom',
    params: {
      index: 'logs-*',
      good: 'http.response.status_code < 500',
      total: '',
      timestampField: '@timestamp',
    },
  },
  timeWindow: { duration: '7d', type: 'rolling' },
  budgetingMethod: 'timeslices',
  objective: { target: 0.99, timesliceTarget: 0.95, timesliceWindow: '5m' },
  settings: { syncDelay: '1m', frequency: '1m' },
};

describe('SLO wire schemas', () => {
  it.each([
    ['create', sloCreateWireSchema, createSLOParamsSchema.shape.body],
    ['update', sloUpdateWireSchema, updateSLOParamsSchema.shape.body],
  ])('%s: parses its own output, which the SLO schema decodes', (_, wireSchema, sloSchema) => {
    const parsedOnce = wireSchema.parse(input);
    const parsedTwice = wireSchema.parse(parsedOnce);

    expect(parsedTwice).toEqual(parsedOnce);
    expect(sloSchema.parse(parsedTwice)).toEqual(sloSchema.parse(input));
  });

  it('keeps the update fields optional', () => {
    expect(sloUpdateWireSchema.safeParse({ name: 'new name' }).success).toBe(true);
  });

  it('rejects a duration that is not a string', () => {
    expect(
      sloCreateWireSchema.safeParse({ ...input, timeWindow: { duration: 7, type: 'rolling' } })
        .success
    ).toBe(false);
  });
});
