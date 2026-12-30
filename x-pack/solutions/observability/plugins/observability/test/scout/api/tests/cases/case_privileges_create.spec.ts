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
  CASES_URL,
  PUBLIC_API_HEADERS,
  getCasePayload,
} from '@kbn/cases-plugin/test/scout/api/fixtures/requests';
import {
  obsCasesAll,
  obsCasesNoDelete,
  obsCasesOnlyDelete,
  obsCasesV2All,
  obsCasesV3All,
} from '../../fixtures/cases_roles';

interface Scenario {
  name: string;
  role: KibanaRole;
}

const canCreate: Scenario[] = [
  { name: 'obsCasesAll', role: obsCasesAll },
  { name: 'obsCasesV2All', role: obsCasesV2All },
  { name: 'obsCasesNoDelete', role: obsCasesNoDelete },
  { name: 'obsCasesV3All', role: obsCasesV3All },
];
const cannotCreate: Scenario[] = [{ name: 'obsCasesOnlyDelete', role: obsCasesOnlyDelete }];

apiTest.describe(
  'Observability Cases feature privileges - create',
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
          body: getCasePayload(OBSERVABILITY_OWNER),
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
          body: getCasePayload(OBSERVABILITY_OWNER),
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(403);
      });
    }
  }
);
