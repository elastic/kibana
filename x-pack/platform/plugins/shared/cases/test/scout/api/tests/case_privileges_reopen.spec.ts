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
  casesV2NoReopenWithCreateComment,
  casesV3All,
  casesV3NoAssignee,
} from '../fixtures/roles';
import { getCasePayload, patchCase } from '../fixtures/requests';

interface Scenario {
  name: string;
  role: KibanaRole;
}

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

apiTest.describe('Cases feature privileges - reopen', { tag: tags.stateful.classic }, () => {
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
});
