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
  getCase,
  getCasePayload,
  patchCase,
} from '@kbn/cases-plugin/test/scout/api/fixtures/requests';
import {
  obsCasesAll,
  obsCasesV2All,
  obsCasesV2NoCreateCommentWithReopen,
  obsCasesV2NoReopenWithCreateComment,
  obsCasesV3All,
} from '../../fixtures/cases_roles';

interface Scenario {
  name: string;
  role: KibanaRole;
}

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

apiTest.describe(
  'Observability Cases feature privileges - reopen',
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
          getCasePayload(OBSERVABILITY_OWNER)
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
