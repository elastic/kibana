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
  getCase,
  getCasePayload,
  patchCase,
} from '@kbn/cases-plugin/test/scout/api/fixtures/requests';
import {
  secAll,
  secCasesV2All,
  secCasesV2NoCreateCommentWithReopen,
  secCasesV2NoReopenWithCreateComment,
  secCasesV3All,
} from '../fixtures/roles';

interface Scenario {
  name: string;
  role: KibanaRole;
}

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

apiTest.describe(
  'Security Cases feature privileges - reopen',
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
          const { cookieHeader } = await samlAuth.asInteractiveUser(role);
          const getResponse = await getCase(apiClient, cookieHeader, createdCase.id);
          expect(getResponse).toHaveStatusCode(200);

          const response = await patchCase(apiClient, cookieHeader, {
            id: createdCase.id,
            version: getResponse.body.version,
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
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const getResponse = await getCase(apiClient, cookieHeader, createdCase.id);
        expect(getResponse).toHaveStatusCode(200);

        const response = await patchCase(apiClient, cookieHeader, {
          id: createdCase.id,
          version: getResponse.body.version,
          status: 'open',
        });
        expect(response).toHaveStatusCode(403);
      });
    }
  }
);
