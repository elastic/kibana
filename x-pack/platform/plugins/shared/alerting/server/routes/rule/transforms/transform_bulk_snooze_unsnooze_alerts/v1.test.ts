/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { transformBulkSnoozeUnsnoozeResponse, transformBulkSnoozeUnsnoozeRulesRequest } from './v1';

describe('transform_bulk_snooze_unsnooze_alerts', () => {
  it('transforms snake_case request rules to camelCase targets', () => {
    expect(
      transformBulkSnoozeUnsnoozeRulesRequest([
        { rule_id: 'r1', alert_instance_ids: ['a1', 'a2'] },
        { rule_id: 'r2', alert_instance_ids: ['b1'] },
      ])
    ).toEqual([
      { id: 'r1', alertInstanceIds: ['a1', 'a2'] },
      { id: 'r2', alertInstanceIds: ['b1'] },
    ]);
  });

  it('transforms camelCase application result to snake_case response body', () => {
    expect(
      transformBulkSnoozeUnsnoozeResponse({
        succeeded: [{ id: 'r1', alertInstanceIds: ['a1'] }],
        errors: [
          { ruleId: 'r2', message: 'Rule not found', statusCode: 404 },
          {
            ruleId: 'r3',
            alertInstanceId: 'c1',
            message: 'Alert not found',
            statusCode: 404,
          },
        ],
      })
    ).toEqual({
      succeeded: [{ rule_id: 'r1', alert_instance_ids: ['a1'] }],
      errors: [
        { rule_id: 'r2', message: 'Rule not found', status_code: 404 },
        {
          rule_id: 'r3',
          alert_instance_id: 'c1',
          message: 'Alert not found',
          status_code: 404,
        },
      ],
    });
  });
});
