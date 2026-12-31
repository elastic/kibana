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
  secAll,
  secAllCasesNone,
  secAllCasesRead,
  secCasesV2All,
  secCasesV3All,
  secReadCasesAll,
  secReadCasesNone,
  secReadCasesRead,
} from '../fixtures/roles';

interface Scenario {
  name: string;
  role: KibanaRole;
}

const canCreate: Scenario[] = [
  { name: 'secAll', role: secAll },
  { name: 'secCasesV2All', role: secCasesV2All },
  { name: 'secReadCasesAll', role: secReadCasesAll },
  { name: 'secCasesV3All', role: secCasesV3All },
];
const cannotCreate: Scenario[] = [
  { name: 'secAllCasesRead', role: secAllCasesRead },
  { name: 'secAllCasesNone', role: secAllCasesNone },
  { name: 'secReadCasesRead', role: secReadCasesRead },
  { name: 'secReadCasesNone', role: secReadCasesNone },
];

apiTest.describe(
  'Security Cases feature privileges - create',
  { tag: tags.stateful.classic },
  () => {
    apiTest.afterEach(async ({ apiServices }) => {
      await apiServices.cases.cleanup.deleteAllCases();
    });

    for (const { name, role } of canCreate) {
      apiTest(`${name} can create a case`, async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const response = await apiClient.post(CASES_URL, {
          headers: { ...PUBLIC_API_HEADERS, ...cookieHeader },
          body: getCasePayload(SECURITY_SOLUTION_OWNER),
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(200);
      });
    }

    for (const { name, role } of cannotCreate) {
      apiTest(`${name} cannot create a case`, async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const response = await apiClient.post(CASES_URL, {
          headers: { ...PUBLIC_API_HEADERS, ...cookieHeader },
          body: getCasePayload(SECURITY_SOLUTION_OWNER),
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(403);
      });
    }
  }
);
