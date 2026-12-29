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
  casesNoDelete,
  casesOnlyDelete,
  casesV2All,
  casesV3All,
  casesV3NoAssignee,
} from '../fixtures/roles';
import { PUBLIC_API_HEADERS, getCasePayload, getDeleteCasesUrl } from '../fixtures/requests';

interface Scenario {
  name: string;
  role: KibanaRole;
}

const canDelete: Scenario[] = [
  { name: 'casesAll', role: casesAll },
  { name: 'casesV2All', role: casesV2All },
  { name: 'casesOnlyDelete', role: casesOnlyDelete },
  { name: 'casesV3All', role: casesV3All },
  { name: 'casesV3NoAssignee', role: casesV3NoAssignee },
];
const cannotDelete: Scenario[] = [{ name: 'casesNoDelete', role: casesNoDelete }];

apiTest.describe('Cases feature privileges - delete', { tag: tags.stateful.classic }, () => {
  apiTest.afterEach(async ({ apiServices }) => {
    await apiServices.cases.cleanup.deleteAllCases();
  });

  for (const { name, role } of canDelete) {
    apiTest(`${name} can delete a case`, async ({ apiClient, apiServices, samlAuth }) => {
      const { data: createdCase } = await apiServices.cases.create(
        getCasePayload(GENERAL_CASES_OWNER)
      );
      const { cookieHeader } = await samlAuth.asInteractiveUser(role);
      const response = await apiClient.delete(getDeleteCasesUrl([createdCase.id]), {
        headers: { ...PUBLIC_API_HEADERS, ...cookieHeader },
      });
      expect(response).toHaveStatusCode(204);
    });
  }

  for (const { name, role } of cannotDelete) {
    apiTest(`${name} cannot delete a case`, async ({ apiClient, apiServices, samlAuth }) => {
      const { data: createdCase } = await apiServices.cases.create(
        getCasePayload(GENERAL_CASES_OWNER)
      );
      const { cookieHeader } = await samlAuth.asInteractiveUser(role);
      const response = await apiClient.delete(getDeleteCasesUrl([createdCase.id]), {
        headers: { ...PUBLIC_API_HEADERS, ...cookieHeader },
      });
      expect(response).toHaveStatusCode(403);
    });
  }
});
