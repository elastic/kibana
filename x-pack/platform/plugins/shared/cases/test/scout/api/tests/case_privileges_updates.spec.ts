/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import type { ApiClientFixture, KibanaRole } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { GENERAL_CASES_OWNER } from '../../../../common/constants';
import { apiTest } from '../fixtures';
import {
  casesAll,
  casesV2All,
  casesV2NoCreateCommentWithReopen,
  casesV2NoReopenWithCreateComment,
  casesV3All,
  casesV3NoAssignee,
  casesV3ReadAndAssignee,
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
  { name: 'casesAll', role: casesAll },
  { name: 'casesV2All', role: casesV2All },
  { name: 'casesV3All', role: casesV3All },
];
const canReopenClosed: Scenario[] = [
  { name: 'casesV2NoCreateCommentWithReopen', role: casesV2NoCreateCommentWithReopen },
  { name: 'casesV3NoAssignee', role: casesV3NoAssignee },
];
const cannotReopen: Scenario[] = [
  { name: 'casesV2NoReopenWithCreateComment', role: casesV2NoReopenWithCreateComment },
];
const canAddComments: Scenario[] = [
  { name: 'casesAll', role: casesAll },
  { name: 'casesV2All', role: casesV2All },
  { name: 'casesV2NoReopenWithCreateComment', role: casesV2NoReopenWithCreateComment },
  { name: 'casesV3All', role: casesV3All },
  { name: 'casesV3NoAssignee', role: casesV3NoAssignee },
];
const cannotAddComments: Scenario[] = [
  { name: 'casesV2NoCreateCommentWithReopen', role: casesV2NoCreateCommentWithReopen },
];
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

apiTest.describe(
  'Cases feature privileges - reopen, comments and assignees',
  { tag: tags.stateful.classic },
  () => {
    apiTest.afterEach(async ({ apiServices }) => {
      await apiServices.cases.cleanup.deleteAllCases();
    });

    for (const { name, role } of canReopen) {
      apiTest(`${name} can reopen a case`, async ({ apiClient, apiServices, samlAuth }) => {
        const { data: createdCase } = await apiServices.cases.create(
          getCasePayload(GENERAL_CASES_OWNER)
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
            getCasePayload(GENERAL_CASES_OWNER)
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
          getCasePayload(GENERAL_CASES_OWNER)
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
          getCasePayload(GENERAL_CASES_OWNER)
        );
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const response = await apiClient.post(`${CASES_URL}/${createdCase.id}/comments`, {
          headers: { ...PUBLIC_API_HEADERS, ...cookieHeader },
          body: { comment: 'test', owner: GENERAL_CASES_OWNER, type: 'user' },
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(200);
      });
    }

    for (const { name, role } of cannotAddComments) {
      apiTest(`${name} cannot add comments`, async ({ apiClient, apiServices, samlAuth }) => {
        const { data: createdCase } = await apiServices.cases.create(
          getCasePayload(GENERAL_CASES_OWNER)
        );
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const response = await apiClient.post(`${CASES_URL}/${createdCase.id}/comments`, {
          headers: { ...PUBLIC_API_HEADERS, ...cookieHeader },
          body: { comment: 'test', owner: GENERAL_CASES_OWNER, type: 'user' },
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(403);
      });
    }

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
  }
);
