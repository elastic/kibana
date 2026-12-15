/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';

import type { ScoutUserRole, testData } from '../fixtures';
import {
  apiTest,
  getApplications,
  getCapabilitiesPath,
  getCapabilitiesRequestOptions,
  getFeatures,
  MANAGE_SECURITY_ROLE,
  READ_SECURITY_ROLE,
  USER_ROLES,
} from '../fixtures';

interface RoleCapabilitiesCase {
  title: string;
  role: ScoutUserRole;
  expected: testData.RolesCapabilities;
}

const CASES: RoleCapabilitiesCase[] = [
  {
    title: 'superuser role capabilities should have all role capabilities set to true',
    role: USER_ROLES.superuser,
    expected: { view: true, save: true },
  },
  {
    title: 'user without cluster privileges should have all role capabilities set to false',
    role: USER_ROLES.global_all,
    expected: { view: false, save: false },
  },
  {
    title:
      'user with read_security cluster privilege should have view role capabilities set to true',
    role: READ_SECURITY_ROLE,
    expected: { view: true, save: false },
  },
  {
    title:
      'user with manage_security cluster privilege should have view/save role capabilities set to true',
    role: MANAGE_SECURITY_ROLE,
    expected: { view: true, save: true },
  },
];

apiTest.describe('UI capabilities: role management', { tag: ['@local-stateful-classic'] }, () => {
  let applications: string[];

  apiTest.beforeAll(async ({ kbnClient }) => {
    applications = getApplications(await getFeatures(kbnClient));
  });

  CASES.forEach(({ title, role, expected }) => {
    apiTest(title, async ({ apiClient, samlAuth }) => {
      // The session's custom role is re-set on every call, so use the cookie right away.
      const { cookieHeader } = await samlAuth.asInteractiveUser(role);

      const response = await apiClient.post<testData.UiCapabilitiesResponse>(
        getCapabilitiesPath(),
        getCapabilitiesRequestOptions({ applications, authHeaders: cookieHeader })
      );

      expect(response).toHaveStatusCode(200);
      expect(response.body.roles).toStrictEqual(expected);
    });
  });
});
