/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type { MobileCrashRateResponse } from '../../../../common/types/mobile';
import { CRASH_APPS, IOS_CRASHED_RELEASE } from '../../common/fixtures/mobile_crash_data';
import {
  BUSY_CRASHED_SESSIONS,
  BUSY_CRASH_RATE,
  BUSY_SESSIONS,
  MOBILE_APPS,
  TIMESTAMP,
} from '../../common/fixtures/mobile_data';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

const {
  COMMON_HEADERS,
  DIGITAL_EXPERIENCE_ONLY_ROLE,
  TIME_RANGE,
  mobileCrashRatePath,
  mobileKpisPath,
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
