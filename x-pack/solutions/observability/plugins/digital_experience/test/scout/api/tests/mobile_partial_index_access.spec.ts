/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type { ApplicationsResponse } from '../../../../common/types/applications';
import { SESSIONS_INDEX_PATTERN } from '../../../../common/sessions';
import {
  deleteMobileSummariesFixture,
  indexMobileSummariesFixture,
  SUMMARIES_APP,
} from '../../common/fixtures/mobile_data';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { findMobileApplication, testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

const { APPLICATIONS_IN_TIME_RANGE_PATH, COMMON_HEADERS, createRole } = testData;

const SUMMARIZE_TEST_TIMEOUT_MS = 240_000;

/** Reads the browser session summaries but not the mobile ones. */
const NO_MOBILE_SUMMARIES_ROLE = {
  ...createRole({ digital_experience: ['read'], apm: ['read'] }),
  elasticsearch: {
    cluster: [],
    indices: [{ names: [SESSIONS_INDEX_PATTERN], privileges: ['read'] }],
  },
};

apiTest.describe(
  'Digital Experience mobile APIs with partial index access',
  { tag: DIGITAL_EXPERIENCE_TAGS },
  () => {
    apiTest.beforeAll(async ({ apiServices }) => {
      await apiServices.core.settings(FLAG_ON_OVERRIDE);
    });

    apiTest.afterAll(async ({ apiServices }) => {
      await apiServices.core.settings(FLAG_RESET_OVERRIDE);
    });

    apiTest(
      'reports the mobile applications as partial when the mobile session summaries are unreadable',
      async ({ apiClient, esClient, kbnClient, samlAuth }) => {
        apiTest.setTimeout(SUMMARIZE_TEST_TIMEOUT_MS);
        await deleteMobileSummariesFixture(esClient, kbnClient);
        await indexMobileSummariesFixture(esClient, kbnClient);
        const { cookieHeader } = await samlAuth.asInteractiveUser(NO_MOBILE_SUMMARIES_ROLE);

        try {
          const response = await apiClient.get(APPLICATIONS_IN_TIME_RANGE_PATH, {
            headers: { ...COMMON_HEADERS, ...cookieHeader },
            responseType: 'json',
          });

          expect(response).toHaveStatusCode(200);
          const { applications, mobileAvailability } = response.body as ApplicationsResponse;
          expect(mobileAvailability).toBe('partial');
          expect(findMobileApplication(applications, SUMMARIES_APP)).toBeUndefined();
        } finally {
          await deleteMobileSummariesFixture(esClient, kbnClient);
        }
      }
    );
  }
);
