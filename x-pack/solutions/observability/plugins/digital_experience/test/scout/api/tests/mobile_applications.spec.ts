/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type { ApplicationsResponse } from '../../../../common/types/applications';
import {
  CRASH_FINGERPRINT_CASES,
  isJavascriptCrashOf,
} from '../../../../common/mobile/crash_fingerprint.test_helpers';
import type { MobileCrashRateResponse, MobileKpisResponse } from '../../../../common/types/mobile';
import { CRASH_APPS, IOS_CRASHED_RELEASE } from '../../common/fixtures/mobile_crash_data';
import {
  BUSY_CRASHED_SESSIONS,
  BUSY_CRASH_RATE,
  BUSY_SESSIONS,
  EXPECTED_MOBILE_ROWS,
  MOBILE_APPS,
  TIMESTAMP,
} from '../../common/fixtures/mobile_data';
import { mobileFilters } from '../../common/fixtures/mobile_filters';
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
      'answers the KPIs of a mobile application, all platforms or one OS, and lists its OS names',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
        const getKpis = async (query: Record<string, string>) => {
          const response = await apiClient.get(mobileKpisPath(MOBILE_APPS.reactNative, query), {
            headers: { ...COMMON_HEADERS, ...cookieHeader },
            responseType: 'json',
          });
          expect(response).toHaveStatusCode(200);
          return response.body as MobileKpisResponse;
        };

        // Two Android sessions, one with a log event and a span, an iPhone one and an iPad one with
        // only a span; an exception is not a crash.
        const all = await getKpis({});
        expect(all).toMatchObject({
          hasData: true,
          isPartial: false,
          sessions: { value: 4 },
          users: { value: 3 },
          crashRate: { value: 0 },
          crashFreeSessions: { value: 1 },
          crashFreeUsers: { value: 1 },
          errorRate: { value: 0.25 },
          releases: [{ key: '1.0.0', count: 4 }],
          platforms: ['android', 'ios'],
        });
        // Each OS with its sessions, for the picker.
        expect([...all.osNames].sort((a, b) => a.key.localeCompare(b.key))).toStrictEqual([
          { key: 'Android', count: 2 },
          { key: 'iOS', count: 1 },
          { key: 'iPadOS', count: 1 },
        ]);
        // Each OS version, by its OS name and major, and each connection, with its sessions.
        expect([...all.osVersions].sort((a, b) => a.key.localeCompare(b.key))).toStrictEqual([
          { key: 'Android 14', count: 1 },
          { key: 'Android 15', count: 1 },
          { key: 'iOS 18', count: 1 },
          { key: 'iPadOS 17', count: 1 },
        ]);
        expect(all.networkTypes).toStrictEqual([
          { key: 'wifi', count: 3 },
          { key: 'cell', count: 1 },
        ]);
        // The OS filter narrows the KPIs, not the OS names.
        const android = await getKpis({ filters: mobileFilters({ os: ['Android'] }) });
        expect(android).toMatchObject({
          sessions: { value: 2 },
          users: { value: 1 },
          errorRate: { value: 0.5 },
        });
        expect(android.osNames).toHaveLength(3);
        // The other pickers, and their sessions, are those of the OS.
        expect(android.releases).toStrictEqual([{ key: '1.0.0', count: 2 }]);
        expect(android.osVersions.map(({ key }) => key).sort()).toStrictEqual([
          'Android 14',
          'Android 15',
        ]);
        expect(android.networkTypes.map(({ key }) => key).sort()).toStrictEqual(['cell', 'wifi']);
        expect((await getKpis({ filters: mobileFilters({ os: ['iPadOS'] }) })).sessions.value).toBe(
          1
        );
        // Several values of a filter, and an excluded one.
        expect(
          (await getKpis({ filters: mobileFilters({ os: ['iOS', 'iPadOS'] }) })).sessions.value
        ).toBe(2);
        expect(
          (await getKpis({ filters: mobileFilters({}, { os: ['Android'] }) })).sessions.value
        ).toBe(2);
        expect(
          (await getKpis({ filters: mobileFilters({ osVersion: ['Android 14'] }) })).errorRate.value
        ).toBe(1);
        const cell = await getKpis({ filters: mobileFilters({ network: ['cell'] }) });
        expect(cell).toMatchObject({ sessions: { value: 1 }, errorRate: { value: 0 } });
        // The network picker keeps every connection while one is picked.
        expect(cell.networkTypes).toHaveLength(2);
        expect(
          (await getKpis({ filters: mobileFilters({ release: ['1.0.0'] }) })).sessions.value
        ).toBe(4);
        expect((await getKpis({ filters: mobileFilters({ release: ['9.9.9'] }) })).hasData).toBe(
          false
        );
        // The header's platforms are the application's, whatever the filters.
        expect(
          (await getKpis({ filters: mobileFilters({ os: ['iPadOS'] }) })).platforms
        ).toStrictEqual(['android', 'ios']);
      }
    );

    apiTest(
      'counts crashed sessions and users once per crash loop',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const kpisResponse = await apiClient.get(mobileKpisPath(CRASH_APPS.android), {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
          responseType: 'json',
        });
        expect(kpisResponse).toHaveStatusCode(200);
        // 5 crashed sessions (one device crashed 4 times in one session) and 1 crash-free session across 6 users.
        const androidKpis = kpisResponse.body as MobileKpisResponse;
        expect(androidKpis).toMatchObject({
          sessions: { value: 6, previous: 1, delta: 5 },
          users: { value: 6, previous: 1, delta: 5 },
          crashRate: { previous: 1 },
          crashFreeSessions: { previous: 0 },
          crashFreeUsers: { previous: 0 },
        });
        expect(androidKpis.crashRate.value).toBeCloseTo(5 / 6);
        expect(androidKpis.crashRate.delta).toBeCloseTo(-1 / 6);
        expect(androidKpis.crashFreeSessions.value).toBeCloseTo(1 / 6);
        expect(androidKpis.crashFreeSessions.delta).toBeCloseTo(1 / 6);
        expect(androidKpis.crashFreeUsers.value).toBeCloseTo(1 / 6);
        expect(androidKpis.crashFreeUsers.delta).toBeCloseTo(1 / 6);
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
      'normalizes iOS session ID case and attributes delayed iOS crashes to when and on which release they happened',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
        const getIosKpis = async (query: Record<string, string> = {}) => {
          const response = await apiClient.get(mobileKpisPath(CRASH_APPS.ios, query), {
            headers: { ...COMMON_HEADERS, ...cookieHeader },
            responseType: 'json',
          });
          expect(response).toHaveStatusCode(200);
          return response.body as MobileKpisResponse;
        };

        // Uppercase/lowercase `crash-ios-session-2` counts once; the crash sent at 13:20 counts in
        // [12:00, 13:00), the one sent at 12:10 from 11:30 counts in previous, and the 2-day-late one in neither.
        expect(await getIosKpis()).toMatchObject({
          sessions: { value: 2, previous: 1, delta: 1 },
          users: { value: 2, previous: 1, delta: 1 },
          crashRate: { value: 1, previous: 1, delta: 0 },
          crashFreeSessions: { value: 0, previous: 0, delta: 0 },
          crashFreeUsers: { value: 0, previous: 0, delta: 0 },
        });
        // Sent by 8.5.0 after updating, but attributed to 8.4.0 from the PLCrashReporter header.
        expect(
          await getIosKpis({ filters: mobileFilters({ release: [IOS_CRASHED_RELEASE] }) })
        ).toMatchObject({
          hasData: true,
          sessions: { value: 1 },
          crashRate: { value: 1 },
          crashFreeSessions: { value: 0 },
        });
        // And to the OS that crashed, from its `OS Version:` line.
        expect(
          await getIosKpis({ filters: mobileFilters({ osVersion: ['iOS 16'] }) })
        ).toMatchObject({
          hasData: true,
          sessions: { value: 1 },
          crashRate: { value: 1 },
          crashFreeSessions: { value: 0 },
        });
        // Both 8.5.0 users crashed: device 2 in its sessionless crash, which counts no session.
        expect(await getIosKpis({ filters: mobileFilters({ release: ['8.5.0'] }) })).toMatchObject({
          sessions: { value: 2 },
          users: { value: 2 },
          crashRate: { value: 0.5 },
          crashFreeSessions: { value: 0.5 },
          crashFreeUsers: { value: 0 },
        });

        // The crash sent at 13:20 is in the bucket it happened in, on the release that crashed;
        // one session is below the bucket floor for a rate.
        const seriesResponse = await apiClient.get(
          mobileCrashRatePath(CRASH_APPS.ios, {
            filters: mobileFilters({ release: [IOS_CRASHED_RELEASE] }),
          }),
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
      'counts native crashes only, leaving fatal React Native JavaScript errors out of the crash rates',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const response = await apiClient.get(mobileKpisPath(CRASH_APPS.fingerprints), {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(200);
        // One installation and session per fingerprint case, each with one crash: the sessions and
        // users of JavaScript errors are crash-free.
        const cases = Object.values(CRASH_FINGERPRINT_CASES);
        const javascriptCrashes = cases.filter(isJavascriptCrashOf).length;
        expect(javascriptCrashes).toBeGreaterThan(0);
        expect(javascriptCrashes).toBeLessThan(cases.length);
        const { sessions, users, crashRate, crashFreeSessions, crashFreeUsers } =
          response.body as MobileKpisResponse;
        expect(sessions.value).toBe(cases.length);
        expect(users.value).toBe(cases.length);
        expect(crashRate.value).toBeCloseTo((cases.length - javascriptCrashes) / cases.length);
        expect(crashFreeSessions.value).toBeCloseTo(javascriptCrashes / cases.length);
        expect(crashFreeUsers.value).toBeCloseTo(javascriptCrashes / cases.length);
      }
    );

    apiTest(
      'counts a session on the edge of a period in that period only',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const response = await apiClient.get(mobileKpisPath(MOBILE_APPS.boundaryAndroid), {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(200);
        // The time range's start, not its end; the previous period's start and last millisecond.
        expect((response.body as MobileKpisResponse).sessions).toStrictEqual({
          value: 1,
          previous: 2,
          delta: -1,
        });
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
