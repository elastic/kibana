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
  getDeleteCasesUrl,
} from '@kbn/cases-plugin/test/scout/api/fixtures/requests';
import {
  secAll,
  secAllCasesNoDelete,
  secAllCasesNone,
  secAllCasesOnlyDelete,
  secAllCasesRead,
  secCasesV2All,
  secCasesV3All,
  secRead,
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
const canGet: Scenario[] = [
  { name: 'secAllCasesRead', role: secAllCasesRead },
  { name: 'secReadCasesAll', role: secReadCasesAll },
  { name: 'secReadCasesRead', role: secReadCasesRead },
  { name: 'secRead', role: secRead },
  { name: 'secCasesV3All', role: secCasesV3All },
];
const cannotCreate: Scenario[] = [
  { name: 'secAllCasesRead', role: secAllCasesRead },
  { name: 'secAllCasesNone', role: secAllCasesNone },
  { name: 'secReadCasesRead', role: secReadCasesRead },
  { name: 'secRead', role: secRead },
  { name: 'secReadCasesNone', role: secReadCasesNone },
];
const cannotGet: Scenario[] = [
  { name: 'secAllCasesNone', role: secAllCasesNone },
  { name: 'secReadCasesNone', role: secReadCasesNone },
  { name: 'secAllCasesOnlyDelete', role: secAllCasesOnlyDelete },
];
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
  'Security Cases feature privileges - create, get and delete',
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
