/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { IsolateHostStepId } from '../../../../common/workflows/step_types/endpoint/response_actions/isolate_host/isolate_host_step_common';
import {
  apiTest,
  CASE_TIMEOUT_MS,
  deleteLeftoverWorkflows,
  responseActionStepCases,
} from '../fixtures';

apiTest.describe('security.isolateHost', { tag: ['@local-stateful-classic'] }, () => {
  apiTest.setTimeout(CASE_TIMEOUT_MS);

  apiTest.afterEach(async () => {
    await deleteLeftoverWorkflows();
  });

  for (const { title, run } of responseActionStepCases({
    stepType: IsolateHostStepId,
    command: 'isolate',
    privileges: [
      {
        privilege: 'canIsolateHost',
        subFeature: 'host_isolation_all',
        enforcedBy: 'dispatch',
      },
      // The shared dispatch probes the response actions history before it posts the action, so a
      // starter without it fails with MISSING_PRIVILEGE and no action exists.
      {
        privilege: 'canReadActionsLogManagement',
        subFeature: 'actions_log_management_read',
        enforcedBy: 'dispatch',
      },
    ],
  })) {
    apiTest(title, run);
  }
});
