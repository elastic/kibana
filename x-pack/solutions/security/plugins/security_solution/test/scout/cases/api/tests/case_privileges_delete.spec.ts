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
  PUBLIC_API_HEADERS,
  getCasePayload,
  getDeleteCasesUrl,
} from '@kbn/cases-plugin/test/scout/api/fixtures/requests';
import {
  secAll,
  secAllCasesNoDelete,
  secAllCasesOnlyDelete,
  secAllCasesRead,
  secCasesV2All,
  secCasesV3All,
} from '../fixtures/roles';

interface Scenario {
  name: string;
  role: KibanaRole;
}

const canDelete: Scenario[] = [
  { name: 'secAll', role: secAll },
  { name: 'secCasesV2All', role: secCasesV2All },
  { name: 'secAllCasesOnlyDelete', role: secAllCasesOnlyDelete },
  { name: 'secCasesV3All', role: secCasesV3All },
];
const cannotDelete: Scenario[] = [
  { name: 'secAllCasesRead', role: secAllCasesRead },
  { name: 'secAllCasesNoDelete', role: secAllCasesNoDelete },
];

apiTest.describe(
  'Security Cases feature privileges - delete',
  { tag: tags.stateful.classic },
  () => {
    apiTest.afterEach(async ({ apiServices }) => {
      await apiServices.cases.cleanup.deleteAllCases();
    });

    for (const { name, role } of canDelete) {
      apiTest(`${name} can delete a case`, async ({ apiClient, apiServices, samlAuth }) => {
        const { data: createdCase } = await apiServices.cases.create(
          getCasePayload(SECURITY_SOLUTION_OWNER)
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
          getCasePayload(SECURITY_SOLUTION_OWNER)
        );
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const response = await apiClient.delete(getDeleteCasesUrl([createdCase.id]), {
          headers: { ...PUBLIC_API_HEADERS, ...cookieHeader },
        });
        expect(response).toHaveStatusCode(403);
      });
    }
  }
);
