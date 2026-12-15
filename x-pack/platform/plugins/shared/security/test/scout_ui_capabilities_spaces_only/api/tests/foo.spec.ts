/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import type { UiCapabilitiesResponse } from '../fixtures';
import {
  apiTest,
  createSpaces,
  deleteSpaces,
  FOO_EXPECTATIONS,
  getApplications,
  getCapabilitiesPath,
  getCapabilitiesRequestOptions,
  getFeatures,
  SPACE_IDS,
} from '../fixtures';

// Elasticsearch security is disabled, which FIPS mode doesn't support.
apiTest.describe(
  'UI capabilities (spaces only): foo',
  { tag: ['@local-stateful-classic', tags.limit.except.fips] },
  () => {
    let applications: string[];

    apiTest.beforeAll(async ({ apiServices, kbnClient }) => {
      // The basic license hides licensed features by default, but spaces can disable them all.
      const allFeatures = await getFeatures(kbnClient, { ignoreValidLicenses: true });
      applications = getApplications(await getFeatures(kbnClient));
      await createSpaces(
        apiServices,
        allFeatures.map(({ id }) => id)
      );
    });

    apiTest.afterAll(async ({ apiServices }) => {
      await deleteSpaces(apiServices);
    });

    SPACE_IDS.forEach((spaceId) => {
      apiTest(spaceId, async ({ apiClient }) => {
        // Security is disabled, so there are no credentials to send.
        const response = await apiClient.post<UiCapabilitiesResponse>(
          getCapabilitiesPath(spaceId),
          getCapabilitiesRequestOptions({ applications, authHeaders: {} })
        );

        expect(response).toHaveStatusCode(200);
        expect(response.body.foo).toStrictEqual(FOO_EXPECTATIONS[spaceId]);
      });
    });
  }
);
