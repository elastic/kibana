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
import { CASES_URL, PUBLIC_API_HEADERS, getCasePayload } from '../fixtures/requests';

interface Scenario {
  name: string;
  role: KibanaRole;
}

const canCreate: Scenario[] = [
  { name: 'casesAll', role: casesAll },
  { name: 'casesV2All', role: casesV2All },
  { name: 'casesNoDelete', role: casesNoDelete },
  { name: 'casesV3All', role: casesV3All },
];
const cannotCreate: Scenario[] = [
  { name: 'casesOnlyDelete', role: casesOnlyDelete },
  { name: 'casesV3NoAssignee', role: casesV3NoAssignee },
];

apiTest.describe('Cases feature privileges - create', { tag: tags.stateful.classic }, () => {
  apiTest.afterEach(async ({ apiServices }) => {
    await apiServices.cases.cleanup.deleteAllCases();
  });

  for (const { name, role } of canCreate) {
    apiTest(`${name} can create a case`, async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(role);
      const response = await apiClient.post(CASES_URL, {
        headers: { ...PUBLIC_API_HEADERS, ...cookieHeader },
        body: getCasePayload(GENERAL_CASES_OWNER),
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
        body: getCasePayload(GENERAL_CASES_OWNER),
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(403);
    });
  }
});
