/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EXECUTION_RUN_AS_MODES, isScheduleStartedExecution } from './execution_identity';

describe('execution_identity', () => {
  it('exports the supported run-as filter modes', () => {
    expect(EXECUTION_RUN_AS_MODES).toEqual(['owner', 'initiator', 'service_account']);
  });

  it.each([
    { executedBy: undefined, triggeredBy: 'scheduled', expected: true },
    { executedBy: '', triggeredBy: 'scheduled', expected: true },
    { executedBy: 'alice', triggeredBy: 'scheduled', expected: false },
    { executedBy: undefined, triggeredBy: 'manual', expected: false },
    { executedBy: undefined, triggeredBy: undefined, expected: false },
  ])(
    'isScheduleStartedExecution(%j) returns $expected',
    ({ executedBy, triggeredBy, expected }) => {
      expect(isScheduleStartedExecution({ executedBy, triggeredBy })).toBe(expected);
    }
  );
});
