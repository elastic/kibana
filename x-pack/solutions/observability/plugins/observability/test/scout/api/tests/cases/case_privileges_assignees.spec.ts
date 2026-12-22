/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, tags } from '@kbn/scout-oblt';
import type { KibanaRole } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { OBSERVABILITY_OWNER } from '@kbn/cases-plugin/common/constants';
import {
  getCasePayload,
  getCurrentUser,
  patchCase,
} from '@kbn/cases-plugin/test/scout/api/fixtures/requests';
import {
  obsCasesAll,
  obsCasesOnlyDelete,
  obsCasesV2All,
  obsCasesV2NoCreateCommentWithReopen,
  obsCasesV3All,
} from '../../fixtures/cases_roles';

interface Scenario {
  name: string;
  role: KibanaRole;
}

const cannotChangeAssignee: Scenario[] = [
  { name: 'obsCasesV2NoCreateCommentWithReopen', role: obsCasesV2NoCreateCommentWithReopen },
  { name: 'obsCasesOnlyDelete', role: obsCasesOnlyDelete },
];
const canChangeAssignee: Scenario[] = [
  { name: 'obsCasesV2All', role: obsCasesV2All },
  { name: 'obsCasesAll', role: obsCasesAll },
  { name: 'obsCasesV3All', role: obsCasesV3All },
];

apiTest.describe(
  'Observability Cases feature privileges - assignees',
  { tag: tags.stateful.classic },
  () => {
    apiTest.afterEach(async ({ apiServices }) => {
      await apiServices.cases.cleanup.deleteAllCases();
    });

    for (const { name, role } of cannotChangeAssignee) {
      apiTest(`${name} cannot change assignee`, async ({ apiClient, apiServices, samlAuth }) => {
        const { data: createdCase } = await apiServices.cases.create(
          getCasePayload(OBSERVABILITY_OWNER)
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
          getCasePayload(OBSERVABILITY_OWNER)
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
