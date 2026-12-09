/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type { ApplicationsResponse } from '../../../../common/types/applications';
import type {
  MobileAppStartsResponse,
  MobileFreezesResponse,
} from '../../../../common/types/mobile';
import { SESSIONS_INDEX_PATTERN } from '../../../../common/sessions';
import {
  deleteMobileSummariesFixture,
  FREEZE_TOTALS,
  indexMobileSummariesFixture,
  MOBILE_APPS,
  SUMMARIES_APP,
} from '../../common/fixtures/mobile_data';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { findMobileApplication, testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

const {
  APPLICATIONS_IN_TIME_RANGE_PATH,
  COMMON_HEADERS,
  createRole,
  mobileAppStartsPath,
  mobileFreezesPath,
} = testData;

const SUMMARIZE_TEST_TIMEOUT_MS = 240_000;

/** Reads the browser session summaries but not the mobile ones. */
const NO_MOBILE_SUMMARIES_ROLE = {
  ...createRole({ digital_experience: ['read'], apm: ['read'] }),
  elasticsearch: {
    cluster: [],
    indices: [{ names: [SESSIONS_INDEX_PATTERN], privileges: ['read'] }],
  },
};

/** Reads the OTel traces but not the logs, which hold most of the mobile events. */
const NO_OTEL_LOGS_ROLE = {
  ...createRole({ digital_experience: ['read'], apm: ['read'] }),
  elasticsearch: {
    cluster: [],
    indices: [{ names: ['traces-*.otel-*'], privileges: ['read'] }],
  },
};

/** Reads the OTel logs but not the traces. */
const NO_OTEL_TRACES_ROLE = {
  ...NO_OTEL_LOGS_ROLE,
  elasticsearch: {
    cluster: [],
    indices: [{ names: ['logs-*.otel-*'], privileges: ['read'] }],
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

    apiTest(
      'reads no app starts from the logs without access to them',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(NO_OTEL_LOGS_ROLE);

        // Its app starts are logs, which the viewer API specs see
        const appStarts = await apiClient.get(mobileAppStartsPath(MOBILE_APPS.busyAndroid), {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
          responseType: 'json',
        });

        expect(appStarts).toHaveStatusCode(200);
        expect((appStarts.body as MobileAppStartsResponse).points).toStrictEqual([]);
      }
    );

    apiTest(
      'reads no freezes from the logs without access to them',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(NO_OTEL_LOGS_ROLE);

        // Its freezes are logs, which the viewer API specs see
        const response = await apiClient.get(mobileFreezesPath(MOBILE_APPS.freezesMobile), {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(200);
        const { points, totals } = response.body as MobileFreezesResponse;
        expect(points).toStrictEqual([]);
        expect(totals).toStrictEqual({ anr: 0, hang: 0 });
      }
    );

    apiTest(
      'reads every bucket of the freezes from the logs alone, without access to the traces',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(NO_OTEL_TRACES_ROLE);

        const response = await apiClient.get(mobileFreezesPath(MOBILE_APPS.freezesMobile), {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(200);
        const { points, totals, histogram } = response.body as MobileFreezesResponse;
        expect(totals).toStrictEqual(FREEZE_TOTALS);
        // The empty buckets too, from the date histogram over the logs
        expect(histogram.interval.unit).toBe('s');
        expect(points).toHaveLength(
          (histogram.end - histogram.start) / (histogram.interval.value * 1000)
        );
      }
    );
  }
);
