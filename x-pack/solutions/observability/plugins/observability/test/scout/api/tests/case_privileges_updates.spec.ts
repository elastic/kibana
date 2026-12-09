/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, tags } from '@kbn/scout-oblt';
import type { ApiClientFixture, KibanaRole } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { OBSERVABILITY_OWNER } from '@kbn/cases-plugin/common/constants';
import {
  obsCasesAll,
  obsCasesOnlyDelete,
  obsCasesV2All,
  obsCasesV2NoCreateCommentWithReopen,
  obsCasesV2NoReopenWithCreateComment,
  obsCasesV3All,
} from '../fixtures/cases_roles';
import {
  CASES_URL,
  PUBLIC_API_HEADERS,
  getCasePayload,
  getCurrentUser,
} from '../fixtures/cases_requests';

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
  { name: 'obsCasesAll', role: obsCasesAll },
  { name: 'obsCasesV2All', role: obsCasesV2All },
  { name: 'obsCasesV3All', role: obsCasesV3All },
];
const canReopenClosed: Scenario[] = [
  { name: 'obsCasesV2NoCreateCommentWithReopen', role: obsCasesV2NoCreateCommentWithReopen },
];
const cannotReopen: Scenario[] = [
  { name: 'obsCasesV2NoReopenWithCreateComment', role: obsCasesV2NoReopenWithCreateComment },
];
const canAddComments: Scenario[] = [
  { name: 'obsCasesAll', role: obsCasesAll },
  { name: 'obsCasesV2All', role: obsCasesV2All },
  { name: 'obsCasesV2NoReopenWithCreateComment', role: obsCasesV2NoReopenWithCreateComment },
  { name: 'obsCasesV3All', role: obsCasesV3All },
];
const cannotAddComments: Scenario[] = [
  { name: 'obsCasesV2NoCreateCommentWithReopen', role: obsCasesV2NoCreateCommentWithReopen },
];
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
  'Observability Cases feature privileges - reopen, comments and assignees',
  { tag: tags.stateful.classic },
  () => {
    apiTest.afterEach(async ({ apiServices }) => {
      await apiServices.cases.cleanup.deleteAllCases();
    });

    for (const { name, role } of canReopen) {
      apiTest(`${name} can reopen a case`, async ({ apiClient, apiServices, samlAuth }) => {
        const { data: createdCase } = await apiServices.cases.create(
          getCasePayload(OBSERVABILITY_OWNER)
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
            getCasePayload(OBSERVABILITY_OWNER)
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
          getCasePayload(OBSERVABILITY_OWNER)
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
          getCasePayload(OBSERVABILITY_OWNER)
        );
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const response = await apiClient.post(`${CASES_URL}/${createdCase.id}/comments`, {
          headers: { ...PUBLIC_API_HEADERS, ...cookieHeader },
          body: { comment: 'test', owner: OBSERVABILITY_OWNER, type: 'user' },
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(200);
      });
    }

    for (const { name, role } of cannotAddComments) {
      apiTest(`${name} cannot add comments`, async ({ apiClient, apiServices, samlAuth }) => {
        const { data: createdCase } = await apiServices.cases.create(
          getCasePayload(OBSERVABILITY_OWNER)
        );
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const response = await apiClient.post(`${CASES_URL}/${createdCase.id}/comments`, {
          headers: { ...PUBLIC_API_HEADERS, ...cookieHeader },
          body: { comment: 'test', owner: OBSERVABILITY_OWNER, type: 'user' },
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(403);
      });
    }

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
