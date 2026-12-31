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
import { addComment, getCasePayload } from '@kbn/cases-plugin/test/scout/api/fixtures/requests';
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

const canAddComments: Scenario[] = [
  { name: 'secAll', role: secAll },
  { name: 'secCasesV2All', role: secCasesV2All },
  { name: 'secCasesV2NoReopenWithCreateComment', role: secCasesV2NoReopenWithCreateComment },
  { name: 'secCasesV3All', role: secCasesV3All },
];
const cannotAddComments: Scenario[] = [
  { name: 'secCasesV2NoCreateCommentWithReopen', role: secCasesV2NoCreateCommentWithReopen },
];

apiTest.describe(
  'Security Cases feature privileges - comments',
  { tag: tags.stateful.classic },
  () => {
    apiTest.afterEach(async ({ apiServices }) => {
      await apiServices.cases.cleanup.deleteAllCases();
    });

    for (const { name, role } of canAddComments) {
      apiTest(`${name} can add comments`, async ({ apiClient, apiServices, samlAuth }) => {
        const { data: createdCase } = await apiServices.cases.create(
          getCasePayload(SECURITY_SOLUTION_OWNER)
        );
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const response = await addComment(
          apiClient,
          cookieHeader,
          createdCase.id,
          SECURITY_SOLUTION_OWNER
        );
        expect(response).toHaveStatusCode(200);
      });
    }

    for (const { name, role } of cannotAddComments) {
      apiTest(`${name} cannot add comments`, async ({ apiClient, apiServices, samlAuth }) => {
        const { data: createdCase } = await apiServices.cases.create(
          getCasePayload(SECURITY_SOLUTION_OWNER)
        );
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const response = await addComment(
          apiClient,
          cookieHeader,
          createdCase.id,
          SECURITY_SOLUTION_OWNER
        );
        expect(response).toHaveStatusCode(403);
      });
    }
  }
);
