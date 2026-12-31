/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/api';
import {
  suspendProcessOutputSchema,
  SuspendProcessStepId,
} from '../../../../common/workflows/step_types/endpoint/response_actions/suspend_process/suspend_process_step_common';
import {
  apiTest,
  CASE_TIMEOUT_MS,
  deleteLeftoverWorkflows,
  responseActionStepCases,
} from '../fixtures';

apiTest.describe('security.suspendProcess', { tag: ['@local-stateful-classic'] }, () => {
  apiTest.setTimeout(CASE_TIMEOUT_MS);

  apiTest.afterEach(async () => {
    await deleteLeftoverWorkflows();
  });

  for (const { title, run } of responseActionStepCases({
    stepType: SuspendProcessStepId,
    command: 'suspend-process',
    stepInput: '      pid: 4321',
    maxEndpointIds: 1,
    outputSchema: suspendProcessOutputSchema,
    expectSuccessResult: (result) => {
      expect(Number.isInteger(result.pid)).toBe(true);
      expect(result.pid).toBeGreaterThanOrEqual(1);
      expect(result.command).toMatch(/.+/);
      expect(Object.keys(result)).not.toContain('entity_id');
    },
    privileges: [
      {
        privilege: 'canSuspendProcess',
        subFeature: 'process_operations_all',
      },
      // The shared dispatch probes the response actions history before it posts the action, so a
      // starter without it fails with MISSING_PRIVILEGE and no action exists.
      {
        privilege: 'canReadActionsLogManagement',
        subFeature: 'actions_log_management_read',
      },
    ],
  })) {
    apiTest(title, run);
  }
});
