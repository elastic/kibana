/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, tags } from '@kbn/scout-security';
import type { ApiClientFixture, KibanaRole } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import { SECURITY_SOLUTION_OWNER } from '@kbn/cases-plugin/common/constants';
import {
  secAll,
  secCasesV2All,
  secCasesV2NoCreateCommentWithReopen,
  secCasesV2NoReopenWithCreateComment,
  secCasesV3All,
  secRead,
} from '../fixtures/roles';
import {
  CASES_URL,
  PUBLIC_API_HEADERS,
  getCasePayload,
  getCurrentUser,
} from '../fixtures/requests';

interface Scenario {
  name: string;
  role: KibanaRole;
}

type CookieHeader = Record<string, string>;

const patchCase = (
  apiClient: ApiClientFixture,
  cookieHeader: CookieHeader,
  caseUpdate: { id: string; version: string; status?: string; assignees?: Array<{ uid: string }> }
) =>
  apiClient.patch(CASES_URL, {
    headers: { ...PUBLIC_API_HEADERS, ...cookieHeader },
    body: { cases: [caseUpdate] },
    responseType: 'json',
  });

const canReopen: Scenario[] = [
  { name: 'secAll', role: secAll },
  { name: 'secCasesV2All', role: secCasesV2All },
  { name: 'secCasesV3All', role: secCasesV3All },
];
const canReopenClosed: Scenario[] = [
  { name: 'secCasesV2NoCreateCommentWithReopen', role: secCasesV2NoCreateCommentWithReopen },
];
const cannotReopen: Scenario[] = [
  { name: 'secCasesV2NoReopenWithCreateComment', role: secCasesV2NoReopenWithCreateComment },
];
const canAddComments: Scenario[] = [
  { name: 'secAll', role: secAll },
  { name: 'secCasesV2All', role: secCasesV2All },
  { name: 'secCasesV2NoReopenWithCreateComment', role: secCasesV2NoReopenWithCreateComment },
  { name: 'secCasesV3All', role: secCasesV3All },
];
const cannotAddComments: Scenario[] = [
  { name: 'secCasesV2NoCreateCommentWithReopen', role: secCasesV2NoCreateCommentWithReopen },
];
const cannotChangeAssignee: Scenario[] = [
  { name: 'secCasesV2NoCreateCommentWithReopen', role: secCasesV2NoCreateCommentWithReopen },
  { name: 'secRead', role: secRead },
];
const canChangeAssignee: Scenario[] = [
  { name: 'secAll', role: secAll },
  { name: 'secCasesV2All', role: secCasesV2All },
  { name: 'secCasesV3All', role: secCasesV3All },
];

apiTest.describe(
  'Security Cases feature privileges - reopen, comments and assignees',
  { tag: tags.stateful.classic },
  () => {
    apiTest.afterEach(async ({ apiServices }) => {
      await apiServices.cases.cleanup.deleteAllCases();
    });

    for (const { name, role } of canReopen) {
      apiTest(`${name} can reopen a case`, async ({ apiClient, apiServices, samlAuth }) => {
        const { data: createdCase } = await apiServices.cases.create(
          getCasePayload(SECURITY_SOLUTION_OWNER)
        );
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);

        const closeResponse = await patchCase(apiClient, cookieHeader, {
          id: createdCase.id,
          version: createdCase.version,
          status: 'closed',
        });
        expect(closeResponse).toHaveStatusCode(200);

        const reopenResponse = await patchCase(apiClient, cookieHeader, {
          id: createdCase.id,
          version: closeResponse.body[0].version,
          status: 'open',
        });
        expect(reopenResponse).toHaveStatusCode(200);
      });
    }

    for (const { name, role } of canReopenClosed) {
      apiTest(
        `${name} can reopen a case, if it's closed`,
        async ({ apiClient, apiServices, samlAuth }) => {
          const { data: createdCase } = await apiServices.cases.create(
            getCasePayload(SECURITY_SOLUTION_OWNER)
          );
          await apiServices.cases.update([
            { id: createdCase.id, version: createdCase.version, status: 'closed' },
          ]);
          const { data: closedCase } = await apiServices.cases.get(createdCase.id);

          const { cookieHeader } = await samlAuth.asInteractiveUser(role);
          const response = await patchCase(apiClient, cookieHeader, {
            id: closedCase.id,
            version: closedCase.version,
            status: 'open',
          });
          expect(response).toHaveStatusCode(200);
        }
      );
    }

    for (const { name, role } of cannotReopen) {
      apiTest(`${name} cannot reopen a case`, async ({ apiClient, apiServices, samlAuth }) => {
        const { data: createdCase } = await apiServices.cases.create(
          getCasePayload(SECURITY_SOLUTION_OWNER)
        );
        await apiServices.cases.update([
          { id: createdCase.id, version: createdCase.version, status: 'closed' },
        ]);
        const { data: closedCase } = await apiServices.cases.get(createdCase.id);

        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const response = await patchCase(apiClient, cookieHeader, {
          id: closedCase.id,
          version: closedCase.version,
          status: 'open',
        });
        expect(response).toHaveStatusCode(403);
      });
    }

    for (const { name, role } of canAddComments) {
      apiTest(`${name} can add comments`, async ({ apiClient, apiServices, samlAuth }) => {
        const { data: createdCase } = await apiServices.cases.create(
          getCasePayload(SECURITY_SOLUTION_OWNER)
        );
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const response = await apiClient.post(`${CASES_URL}/${createdCase.id}/comments`, {
          headers: { ...PUBLIC_API_HEADERS, ...cookieHeader },
          body: { comment: 'test', owner: SECURITY_SOLUTION_OWNER, type: 'user' },
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(200);
      });
    }

    for (const { name, role } of cannotAddComments) {
      apiTest(`${name} cannot add comments`, async ({ apiClient, apiServices, samlAuth }) => {
        const { data: createdCase } = await apiServices.cases.create(
          getCasePayload(SECURITY_SOLUTION_OWNER)
        );
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const response = await apiClient.post(`${CASES_URL}/${createdCase.id}/comments`, {
          headers: { ...PUBLIC_API_HEADERS, ...cookieHeader },
          body: { comment: 'test', owner: SECURITY_SOLUTION_OWNER, type: 'user' },
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(403);
      });
    }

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
