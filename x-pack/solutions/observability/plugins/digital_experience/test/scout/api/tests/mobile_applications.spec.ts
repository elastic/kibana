/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type { ApplicationsResponse } from '../../../../common/types/applications';
import type { MobileCrashRateResponse } from '../../../../common/types/mobile';
import { CRASH_APPS, IOS_CRASHED_RELEASE } from '../../common/fixtures/mobile_crash_data';
import {
  BUSY_CRASHED_SESSIONS,
  BUSY_CRASH_RATE,
  BUSY_SESSIONS,
  EXPECTED_MOBILE_ROWS,
  MOBILE_APPS,
  TIMESTAMP,
} from '../../common/fixtures/mobile_data';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { findMobileApplication, testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

const {
  APPLICATIONS_IN_TIME_RANGE_PATH,
  APPLICATIONS_PATH,
  COMMON_HEADERS,
  DIGITAL_EXPERIENCE_ONLY_ROLE,
  TIME_RANGE,
  mobileCrashRatePath,
  mobileKpisPath,
  withQuery,
} = testData;

apiTest.describe(
  'Digital Experience applications API with mobile data',
  { tag: DIGITAL_EXPERIENCE_TAGS },
  () => {
    apiTest.beforeAll(async ({ apiServices }) => {
      await apiServices.core.settings(FLAG_ON_OVERRIDE);
    });

    apiTest.afterAll(async ({ apiServices }) => {
      await apiServices.core.settings(FLAG_RESET_OVERRIDE);
    });

    apiTest(
      'returns a row per mobile application, with its platforms and EDOT as its source, and never a backend Java service nor EDOT Browser on an iPhone',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const response = await apiClient.get(APPLICATIONS_IN_TIME_RANGE_PATH, {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(200);
        const { applications, mobileAvailability } = response.body as ApplicationsResponse;
        expect(mobileAvailability).toBe('complete');
        for (const expected of EXPECTED_MOBILE_ROWS) {
          expect(findMobileApplication(applications, expected.serviceName)).toMatchObject({
            ...expected,
            source: 'otel',
          });
        }
        const androidCrashFree = findMobileApplication(
          applications,
          CRASH_APPS.android
        )?.crashFreeSessions;
        expect(androidCrashFree?.value).toBeCloseTo(1 / 6);
        expect(androidCrashFree?.previous).toBe(0);
        expect(androidCrashFree?.delta).toBeCloseTo(1 / 6);
        // The 8.5.0 report 9.0.0 sent after the range counts for 8.5.0, so 9.0.0 isn't the latest,
        // nor 9.1.0, whose report has no release.
        expect(findMobileApplication(applications, CRASH_APPS.iosRelease)?.latestRelease).toBe(
          '8.5.0'
        );
        const mobileNames = applications
          .filter(({ applicationType }) => applicationType === 'mobile')
          .map(({ serviceName }) => serviceName);
        expect(mobileNames).not.toContain(MOBILE_APPS.backendJava);
        expect(mobileNames).not.toContain(MOBILE_APPS.browserOnIphone);
      }
    );

    apiTest(
      'lists a mobile application whose only crash in the range was sent after it, on the release of its report',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
        // After its on-time crash at 12:30, only reports sent after the range are left: 9.0.0's of
        // 8.5.0 from 12:50, and 9.1.0's from 12:52 without a `Version:` line, so not 9.1.0 running.
        const start = new Date(Date.parse(TIME_RANGE.rangeTo) - 15 * 60 * 1000).toISOString();

        const response = await apiClient.get(
          withQuery(APPLICATIONS_PATH, { start, end: TIME_RANGE.rangeTo }),
          { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
        );

        expect(response).toHaveStatusCode(200);
        const { applications } = response.body as ApplicationsResponse;
        expect(findMobileApplication(applications, CRASH_APPS.iosRelease)?.latestRelease).toBe(
          '8.5.0'
        );
      }
    );

    apiTest(
      'answers the crash rate over time, the empty buckets too',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const response = await apiClient.get(mobileCrashRatePath(MOBILE_APPS.busyAndroid), {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(200);
        const { points, histogram } = response.body as MobileCrashRateResponse;
        const start = Date.parse(TIME_RANGE.rangeFrom);
        const end = Date.parse(TIME_RANGE.rangeTo);
        expect(histogram).toMatchObject({ start, end, interval: { value: 60, unit: 's' } });
        // Every minute of the range in order, every session in the bucket of `TIMESTAMP`, the
        // others empty and without a rate
        const intervalMs = 60 * 1000;
        expect(points).toStrictEqual(
          Array.from(
            { length: (end - start) / intervalMs },
            (_, index) => start + index * intervalMs
          ).map((timestamp) =>
            timestamp === Date.parse(TIMESTAMP)
              ? {
                  timestamp,
                  sessions: BUSY_SESSIONS,
                  crashedSessions: BUSY_CRASHED_SESSIONS,
                  crashRate: BUSY_CRASH_RATE,
                }
              : { timestamp, sessions: 0, crashedSessions: 0, crashRate: null }
          )
        );
      }
    );

    apiTest(
      'attributes delayed iOS crashes to when and on which release they happened in the crash rate over time',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        // The crash sent at 13:20 is in the bucket it happened in, on the release that crashed;
        // one session is below the bucket floor for a rate.
        const seriesResponse = await apiClient.get(
          mobileCrashRatePath(CRASH_APPS.ios, { release: IOS_CRASHED_RELEASE }),
          { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
        );
        expect(seriesResponse).toHaveStatusCode(200);
        const { points } = seriesResponse.body as MobileCrashRateResponse;
        expect(points.filter(({ sessions }) => sessions > 0)).toStrictEqual([
          {
            timestamp: Date.parse('2021-01-18T12:55:00.000Z'),
            sessions: 1,
            crashedSessions: 1,
            crashRate: null,
          },
        ]);
      }
    );

    apiTest(
      'answers 403 for the KPIs without the APM privilege',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(DIGITAL_EXPERIENCE_ONLY_ROLE);

        const response = await apiClient.get(mobileKpisPath(MOBILE_APPS.reactNative), {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(403);
      }
    );

    apiTest(
      'answers 400 for the KPIs of a range that starts after it ends',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const response = await apiClient.get(
          mobileKpisPath(MOBILE_APPS.reactNative, {
            start: TIME_RANGE.rangeTo,
            end: TIME_RANGE.rangeFrom,
          }),
          { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
        );

        expect(response).toHaveStatusCode(400);
      }
    );
  }
);
