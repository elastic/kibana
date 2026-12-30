/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, tags } from '@kbn/scout';
import type { KibanaRole } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { GENERAL_CASES_OWNER } from '../../../../common/constants';
import {
  casesAll,
  casesV2All,
  casesV2NoCreateCommentWithReopen,
  casesV3All,
  casesV3NoAssignee,
  casesV3ReadAndAssignee,
} from '../fixtures/roles';
import { getCasePayload, getCurrentUser, patchCase } from '../fixtures/requests';

interface Scenario {
  name: string;
  role: KibanaRole;
}

const cannotChangeAssignee: Scenario[] = [
  { name: 'casesV3NoAssignee', role: casesV3NoAssignee },
  { name: 'casesV2NoCreateCommentWithReopen', role: casesV2NoCreateCommentWithReopen },
];
const canChangeAssignee: Scenario[] = [
  { name: 'casesV3ReadAndAssignee', role: casesV3ReadAndAssignee },
  { name: 'casesAll', role: casesAll },
  { name: 'casesV2All', role: casesV2All },
  { name: 'casesV3All', role: casesV3All },
];

apiTest.describe('Cases feature privileges - assignees', { tag: tags.stateful.classic }, () => {
  apiTest.afterEach(async ({ apiServices }) => {
    await apiServices.cases.cleanup.deleteAllCases();
  });

  for (const { name, role } of cannotChangeAssignee) {
    apiTest(`${name} cannot change assignee`, async ({ apiClient, apiServices, samlAuth }) => {
      const { data: createdCase } = await apiServices.cases.create(
        getCasePayload(GENERAL_CASES_OWNER)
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
        getCasePayload(GENERAL_CASES_OWNER)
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
});
