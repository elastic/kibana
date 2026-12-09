/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import type { KibanaRole } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { GENERAL_CASES_OWNER } from '../../../../common/constants';
import { apiTest } from '../fixtures';
import {
  casesAll,
  casesNoDelete,
  casesOnlyDelete,
  casesV2All,
  casesV3All,
  casesV3NoAssignee,
} from '../fixtures/roles';
import {
  CASES_URL,
  PUBLIC_API_HEADERS,
  getCasePayload,
  getDeleteCasesUrl,
} from '../fixtures/requests';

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
const canGet: Scenario[] = [
  { name: 'casesAll', role: casesAll },
  { name: 'casesV2All', role: casesV2All },
  { name: 'casesNoDelete', role: casesNoDelete },
  { name: 'casesV3All', role: casesV3All },
  { name: 'casesV3NoAssignee', role: casesV3NoAssignee },
];
const cannotCreate: Scenario[] = [
  { name: 'casesOnlyDelete', role: casesOnlyDelete },
  { name: 'casesV3NoAssignee', role: casesV3NoAssignee },
];
const cannotGet: Scenario[] = [{ name: 'casesOnlyDelete', role: casesOnlyDelete }];
const canDelete: Scenario[] = [
  { name: 'casesAll', role: casesAll },
  { name: 'casesV2All', role: casesV2All },
  { name: 'casesOnlyDelete', role: casesOnlyDelete },
  { name: 'casesV3All', role: casesV3All },
  { name: 'casesV3NoAssignee', role: casesV3NoAssignee },
];
const cannotDelete: Scenario[] = [{ name: 'casesNoDelete', role: casesNoDelete }];

apiTest.describe(
  'Cases feature privileges - create, get and delete',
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
          body: getCasePayload(GENERAL_CASES_OWNER),
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(200);
      });
    }

    for (const { name, role } of canGet) {
      apiTest(`${name} can get a case`, async ({ apiClient, apiServices, samlAuth }) => {
        const { data: createdCase } = await apiServices.cases.create(
          getCasePayload(GENERAL_CASES_OWNER)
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
          body: getCasePayload(GENERAL_CASES_OWNER),
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(403);
      });
    }

    for (const { name, role } of cannotGet) {
      apiTest(`${name} cannot get a case`, async ({ apiClient, apiServices, samlAuth }) => {
        const { data: createdCase } = await apiServices.cases.create(
          getCasePayload(GENERAL_CASES_OWNER)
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
  }
);
