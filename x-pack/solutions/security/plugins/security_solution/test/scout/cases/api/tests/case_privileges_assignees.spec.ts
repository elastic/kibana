/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, tags } from '@kbn/scout-security';
import type { KibanaRole } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import { SECURITY_SOLUTION_OWNER } from '@kbn/cases-plugin/common/constants';
import {
  getCasePayload,
  getCurrentUser,
  patchCase,
} from '@kbn/cases-plugin/test/scout/api/fixtures/requests';
import {
  secAll,
  secCasesV2All,
  secCasesV2NoCreateCommentWithReopen,
  secCasesV3All,
  secReadCasesRead,
} from '../fixtures/roles';

interface Scenario {
  name: string;
  role: KibanaRole;
}

const cannotChangeAssignee: Scenario[] = [
  { name: 'secCasesV2NoCreateCommentWithReopen', role: secCasesV2NoCreateCommentWithReopen },
  { name: 'secReadCasesRead', role: secReadCasesRead },
];
const canChangeAssignee: Scenario[] = [
  { name: 'secAll', role: secAll },
  { name: 'secCasesV2All', role: secCasesV2All },
  { name: 'secCasesV3All', role: secCasesV3All },
];

apiTest.describe(
  'Security Cases feature privileges - assignees',
  { tag: tags.stateful.classic },
  () => {
    apiTest.afterEach(async ({ apiServices }) => {
      await apiServices.cases.cleanup.deleteAllCases();
    });

    for (const { name, role } of cannotChangeAssignee) {
      apiTest(`${name} cannot change assignee`, async ({ apiClient, apiServices, samlAuth }) => {
        const { data: createdCase } = await apiServices.cases.create(
          getCasePayload(SECURITY_SOLUTION_OWNER)
        );
        const adminSession = await samlAuth.asInteractiveUser('admin');
        const { profileUid: assigneeUid } = await getCurrentUser(
          apiClient,
          adminSession.cookieHeader
        );

        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const response = await patchCase(apiClient, cookieHeader, {
          id: createdCase.id,
          version: createdCase.version,
          assignees: [{ uid: assigneeUid }],
        });
        expect(response).toHaveStatusCode(403);
      });
    }

    for (const { name, role } of canChangeAssignee) {
      apiTest(`${name} can change assignee`, async ({ apiClient, apiServices, samlAuth }) => {
        const { data: createdCase } = await apiServices.cases.create(
          getCasePayload(SECURITY_SOLUTION_OWNER)
        );
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const { profileUid: assigneeUid } = await getCurrentUser(apiClient, cookieHeader);

        const response = await patchCase(apiClient, cookieHeader, {
          id: createdCase.id,
          version: createdCase.version,
          assignees: [{ uid: assigneeUid }],
        });
        expect(response).toHaveStatusCode(200);
      });
    }
  }
);
