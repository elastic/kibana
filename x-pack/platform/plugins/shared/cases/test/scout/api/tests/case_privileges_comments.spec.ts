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
import { addComment, getCasePayload } from '../fixtures/requests';

interface Scenario {
  name: string;
  role: KibanaRole;
}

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

apiTest.describe('Cases feature privileges - comments', { tag: tags.stateful.classic }, () => {
  apiTest.afterEach(async ({ apiServices }) => {
    await apiServices.cases.cleanup.deleteAllCases();
  });

  for (const { name, role } of canAddComments) {
    apiTest(`${name} can add comments`, async ({ apiClient, apiServices, samlAuth }) => {
      const { data: createdCase } = await apiServices.cases.create(
        getCasePayload(GENERAL_CASES_OWNER)
      );
      const { cookieHeader } = await samlAuth.asInteractiveUser(role);
      const response = await addComment(
        apiClient,
        cookieHeader,
        createdCase.id,
        GENERAL_CASES_OWNER
      );
      expect(response).toHaveStatusCode(200);
    });
  }

  for (const { name, role } of cannotAddComments) {
    apiTest(`${name} cannot add comments`, async ({ apiClient, apiServices, samlAuth }) => {
      const { data: createdCase } = await apiServices.cases.create(
        getCasePayload(GENERAL_CASES_OWNER)
      );
      const { cookieHeader } = await samlAuth.asInteractiveUser(role);
      const response = await addComment(
        apiClient,
        cookieHeader,
        createdCase.id,
        GENERAL_CASES_OWNER
      );
      expect(response).toHaveStatusCode(403);
    });
  }
});
