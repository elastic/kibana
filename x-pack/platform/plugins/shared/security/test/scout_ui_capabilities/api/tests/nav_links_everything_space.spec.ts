/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';

import type { NavLinksBuilder } from '../fixtures';
import {
  apiTest,
  createNavLinksBuilder,
  createScenarioSpaces,
  deleteScenarioSpaces,
  getApplications,
  getCapabilitiesPath,
  getCapabilitiesRequestOptions,
  getFeatures,
  NAV_LINKS_EXPECTATIONS,
  SCENARIOS,
  testData,
  USER_ROLES,
} from '../fixtures';

apiTest.describe(
  'UI capabilities: navLinks at everything_space',
  { tag: ['@local-stateful-classic'] },
  () => {
    let applications: string[];
    let features: testData.Feature[];
    let navLinksBuilder: NavLinksBuilder;

    apiTest.beforeAll(async ({ apiServices, kbnClient }) => {
      features = await getFeatures(kbnClient);
      applications = getApplications(features);
      navLinksBuilder = createNavLinksBuilder(features);
      await createScenarioSpaces(apiServices, features);
    });

    apiTest.afterAll(async ({ apiServices }) => {
      await deleteScenarioSpaces(apiServices);
    });

    SCENARIOS.filter(({ space }) => space === testData.EVERYTHING_SPACE_ID).forEach(
      ({ id, user, space }) => {
        apiTest(id, async ({ apiClient, samlAuth }) => {
          // The session's custom role is re-set on every call, so use the cookie right away.
          const { cookieHeader } = await samlAuth.asInteractiveUser(USER_ROLES[user]);

          const response = await apiClient.post<testData.UiCapabilitiesResponse>(
            getCapabilitiesPath(space),
            getCapabilitiesRequestOptions({ applications, authHeaders: cookieHeader })
          );

          expect(response).toHaveStatusCode(200);
          const { matcher, links } = NAV_LINKS_EXPECTATIONS[id]({
            builder: navLinksBuilder,
            features,
          });
          expect(response.body.navLinks)[matcher](links);
        });
      }
    );
  }
);
