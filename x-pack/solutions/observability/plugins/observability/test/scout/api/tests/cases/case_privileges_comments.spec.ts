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
import { addComment, getCasePayload } from '@kbn/cases-plugin/test/scout/api/fixtures/requests';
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

const canAddComments: Scenario[] = [
  { name: 'obsCasesAll', role: obsCasesAll },
  { name: 'obsCasesV2All', role: obsCasesV2All },
  { name: 'obsCasesV2NoReopenWithCreateComment', role: obsCasesV2NoReopenWithCreateComment },
  { name: 'obsCasesV3All', role: obsCasesV3All },
];
const cannotAddComments: Scenario[] = [
  { name: 'obsCasesV2NoCreateCommentWithReopen', role: obsCasesV2NoCreateCommentWithReopen },
];

apiTest.describe(
  'Observability Cases feature privileges - comments',
  { tag: tags.stateful.classic },
  () => {
    apiTest.afterEach(async ({ apiServices }) => {
      await apiServices.cases.cleanup.deleteAllCases();
    });

    for (const { name, role } of canAddComments) {
      apiTest(`${name} can add comments`, async ({ apiClient, apiServices, samlAuth }) => {
        const { data: createdCase } = await apiServices.cases.create(
          getCasePayload(OBSERVABILITY_OWNER)
        );
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const response = await addComment(
          apiClient,
          cookieHeader,
          createdCase.id,
          OBSERVABILITY_OWNER
        );
        expect(response).toHaveStatusCode(200);
      });
    }

    for (const { name, role } of cannotAddComments) {
      apiTest(`${name} cannot add comments`, async ({ apiClient, apiServices, samlAuth }) => {
        const { data: createdCase } = await apiServices.cases.create(
          getCasePayload(OBSERVABILITY_OWNER)
        );
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const response = await addComment(
          apiClient,
          cookieHeader,
          createdCase.id,
          OBSERVABILITY_OWNER
        );
        expect(response).toHaveStatusCode(403);
      });
    }
  }
);
