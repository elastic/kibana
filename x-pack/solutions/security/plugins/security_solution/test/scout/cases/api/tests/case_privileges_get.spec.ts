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
  CASES_URL,
  PUBLIC_API_HEADERS,
  getCasePayload,
} from '@kbn/cases-plugin/test/scout/api/fixtures/requests';
import {
  secAllCasesNone,
  secAllCasesOnlyDelete,
  secAllCasesRead,
  secCasesV3All,
  secReadCasesAll,
  secReadCasesNone,
  secReadCasesRead,
} from '../fixtures/roles';

interface Scenario {
  name: string;
  role: KibanaRole;
}

const canGet: Scenario[] = [
  { name: 'secAllCasesRead', role: secAllCasesRead },
  { name: 'secReadCasesAll', role: secReadCasesAll },
  { name: 'secReadCasesRead', role: secReadCasesRead },
  { name: 'secCasesV3All', role: secCasesV3All },
];
const cannotGet: Scenario[] = [
  { name: 'secAllCasesNone', role: secAllCasesNone },
  { name: 'secReadCasesNone', role: secReadCasesNone },
  { name: 'secAllCasesOnlyDelete', role: secAllCasesOnlyDelete },
];

apiTest.describe('Security Cases feature privileges - get', { tag: tags.stateful.classic }, () => {
  apiTest.afterEach(async ({ apiServices }) => {
    await apiServices.cases.cleanup.deleteAllCases();
  });

  for (const { name, role } of canGet) {
    apiTest(`${name} can get a case`, async ({ apiClient, apiServices, samlAuth }) => {
      const { data: createdCase } = await apiServices.cases.create(
        getCasePayload(SECURITY_SOLUTION_OWNER)
      );
      const { cookieHeader } = await samlAuth.asInteractiveUser(role);
      const response = await apiClient.get(`${CASES_URL}/${createdCase.id}`, {
        headers: { ...PUBLIC_API_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body.owner).toBe(createdCase.owner);
    });
  }

  for (const { name, role } of cannotGet) {
    apiTest(`${name} cannot get a case`, async ({ apiClient, apiServices, samlAuth }) => {
      const { data: createdCase } = await apiServices.cases.create(
        getCasePayload(SECURITY_SOLUTION_OWNER)
      );
      const { cookieHeader } = await samlAuth.asInteractiveUser(role);
      const response = await apiClient.get(`${CASES_URL}/${createdCase.id}`, {
        headers: { ...PUBLIC_API_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(403);
    });
  }
});
