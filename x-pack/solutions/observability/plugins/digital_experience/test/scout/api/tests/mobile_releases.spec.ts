/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type { MobileReleasesResponse } from '../../../../common/types/mobile';
import { CRASH_APPS, IOS_CRASHED_RELEASE } from '../../common/fixtures/mobile_crash_data';
import {
  BUSY_COLD_START,
  BUSY_CRASH_RATE,
  BUSY_RELEASE,
  BUSY_SESSIONS,
  EARLIER_TIMESTAMP,
  LATER_TIMESTAMP,
  MOBILE_APPS,
  TAIL_CRASHED_SESSIONS,
  TAIL_NAMED_RELEASES,
  TAIL_OTHER_SESSIONS,
  TIMESTAMP,
} from '../../common/fixtures/mobile_data';
import { mobileFilters } from '../../common/fixtures/mobile_filters';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

const { COMMON_HEADERS, NEW_YORK_TIME_ZONE, THIRTY_DAYS, TIME_RANGE, mobileReleasesPath } =
  testData;

apiTest.describe('Digital Experience mobile releases API', { tag: DIGITAL_EXPERIENCE_TAGS }, () => {
  apiTest.beforeAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_ON_OVERRIDE);
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_RESET_OVERRIDE);
  });

  apiTest(
    'answers the releases of an application with their sessions, users and error rate, and where they first appear',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const response = await apiClient.get(mobileReleasesPath(MOBILE_APPS.reactNative), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      const { releases, series, markers, histogram } = response.body as MobileReleasesResponse;
      // Four sessions, below the floor of 100 for a crash or error rate.
      expect(releases).toStrictEqual([
        {
          release: '1.0.0',
          isOther: false,
          sessions: 4,
          users: 3,
          crashRate: null,
          errorRate: null,
          freezesReported: false,
          freezeRate: null,
          coldStart: null,
          coldStarts: 0,
        },
      ]);
      expect(series.map(({ release }) => release)).toStrictEqual(['1.0.0']);
      expect(series[0].points.reduce((sum, { sessions }) => sum + sessions, 0)).toBeGreaterThan(0);
      expect(markers.map(({ release }) => release)).toStrictEqual(['1.0.0']);
      expect(histogram).toMatchObject({
        start: Date.parse(TIME_RANGE.rangeFrom),
        end: Date.parse(TIME_RANGE.rangeTo),
      });
    }
  );

  apiTest('marks each release at its first document, in order', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

    const response = await apiClient.get(mobileReleasesPath(MOBILE_APPS.nightlyAndroid), {
      headers: { ...COMMON_HEADERS, ...cookieHeader },
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(200);
    // `build-b` is first indexed before `build-a`, each marked at its document's time.
    expect((response.body as MobileReleasesResponse).markers).toStrictEqual([
      { release: 'build-b', firstSeen: Date.parse(EARLIER_TIMESTAMP) },
      { release: 'build-a', firstSeen: Date.parse(TIMESTAMP) },
    ]);
  });

  apiTest(
    'gives no marker to a release with documents before the range',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const response = await apiClient.get(mobileReleasesPath(MOBILE_APPS.boundaryAndroid), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      // 1.0.0 has a session at the range's start and two in the hour before it
      const { releases, markers } = response.body as MobileReleasesResponse;
      expect(releases.map(({ release, sessions }) => ({ release, sessions }))).toStrictEqual([
        { release: '1.0.0', sessions: 1 },
      ]);
      expect(markers).toStrictEqual([]);
    }
  );

  apiTest(
    'dates and attributes delayed iOS crashes to when and on which release they happened, before the range too',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const response = await apiClient.get(mobileReleasesPath(CRASH_APPS.ios), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      const { releases, markers } = response.body as MobileReleasesResponse;
      expect(releases.map(({ release, sessions }) => ({ release, sessions }))).toStrictEqual([
        { release: '8.5.0', sessions: 2 },
        { release: IOS_CRASHED_RELEASE, sessions: 1 },
      ]);
      // A report sent in the range shows 8.5.0 crashed before it, so only 8.4.0 is marked: at its
      // crash, which 8.5.0 sent after the range.
      expect(markers).toStrictEqual([
        { release: IOS_CRASHED_RELEASE, firstSeen: Date.parse('2021-01-18T12:55:00.000Z') },
      ]);
    }
  );

  apiTest(
    'counts an iOS report without a release on the release that sent it, with no marker',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const response = await apiClient.get(mobileReleasesPath(CRASH_APPS.iosRelease), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      // 9.1.0 only sent, after the range, a sessionless report of a crash in it without a
      // `Version:` line: its device still counts, but it's no sighting of 9.1.0
      const { releases, markers } = response.body as MobileReleasesResponse;
      expect(releases.find(({ release }) => release === '9.1.0')).toMatchObject({
        sessions: 0,
        users: 1,
      });
      expect(markers.map(({ release }) => release)).not.toContain('9.1.0');
    }
  );

  apiTest(
    'names the top 5 releases by sessions and groups the rest as one Other row, each session once',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const response = await apiClient.get(mobileReleasesPath(MOBILE_APPS.android), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      const { releases, series } = response.body as MobileReleasesResponse;
      // Seven releases: 2.9.0 has two sessions; the other six share one session, so the ties go
      // by release, highest first, and 2.10.0 and 2.010.0 are left for "Other".
      const named = releases.filter(({ isOther }) => !isOther);
      expect(named[0]).toStrictEqual({
        release: '2.9.0',
        isOther: false,
        sessions: 2,
        users: 2,
        crashRate: null,
        errorRate: null,
        freezesReported: false,
        freezeRate: null,
        coldStart: null,
        coldStarts: 0,
      });
      expect(new Set(named.map(({ release }) => release))).toStrictEqual(
        new Set(['2.9.0', 'v3.0.0', 'debug', '3.0.0-beta', '3.0.0+45'])
      );
      // One row last, with the session of both releases counted once
      expect(releases).toHaveLength(6);
      expect(releases[5]).toStrictEqual({
        release: '',
        isOther: true,
        sessions: 1,
        users: 1,
        crashRate: null,
        errorRate: null,
        freezesReported: false,
        freezeRate: null,
        coldStart: null,
        coldStarts: 0,
      });
      expect(series.map(({ isOther }) => isOther)).toStrictEqual([
        false,
        false,
        false,
        false,
        false,
        true,
      ]);
      // The tail's session in each bucket it has a document in: 2.10.0 at one time, then both,
      // still one session
      const otherSeries = series[5];
      expect(otherSeries.points.filter(({ sessions }) => sessions > 0)).toStrictEqual([
        { timestamp: Date.parse(TIMESTAMP), sessions: 1, crashRate: null, errorRate: null },
        { timestamp: Date.parse(LATER_TIMESTAMP), sessions: 1, crashRate: null, errorRate: null },
      ]);
    }
  );

  apiTest(
    'computes the crash rate of the Other row and of its time bucket from the sessions of all its releases',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const response = await apiClient.get(mobileReleasesPath(MOBILE_APPS.tailAndroid), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      const { releases, series } = response.body as MobileReleasesResponse;
      expect(
        new Set(releases.filter(({ isOther }) => !isOther).map(({ release }) => release))
      ).toStrictEqual(new Set(TAIL_NAMED_RELEASES));
      // Each release of the tail is below the floors, all of them together above; the rate is of
      // all their sessions, not an average of each release's
      const otherCrashRate = TAIL_CRASHED_SESSIONS / TAIL_OTHER_SESSIONS;
      const other = releases.find(({ isOther }) => isOther);
      expect(other?.sessions).toBe(TAIL_OTHER_SESSIONS);
      expect(other?.crashRate).toBeCloseTo(otherCrashRate);
      const otherPoint = series
        .find(({ isOther }) => isOther)
        ?.points.find(({ timestamp }) => timestamp === Date.parse(TIMESTAMP));
      expect(otherPoint?.crashRate).toBeCloseTo(otherCrashRate);
    }
  );

  apiTest(
    'answers a row per included release, out of the top 5, with no Other row',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const response = await apiClient.get(
        mobileReleasesPath(MOBILE_APPS.android, {
          filters: mobileFilters({ release: ['2.9.0', '2.10.0'] }),
        }),
        { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
      );

      expect(response).toHaveStatusCode(200);
      const { releases, series } = response.body as MobileReleasesResponse;
      expect(
        releases.map(({ release, isOther, sessions }) => ({ release, isOther, sessions }))
      ).toStrictEqual([
        { release: '2.9.0', isOther: false, sessions: 2 },
        { release: '2.10.0', isOther: false, sessions: 1 },
      ]);
      expect(series.map(({ isOther }) => isOther)).toStrictEqual([false, false]);
    }
  );

  apiTest(
    'computes the crash, error and freeze rates and cold start of a release, and the rates of its time bucket, above the floors',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const response = await apiClient.get(mobileReleasesPath(MOBILE_APPS.busyAndroid), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      const { releases, series } = response.body as MobileReleasesResponse;
      // Three crashed sessions and an exception in every tenth of its sessions, all in the same minute
      expect(releases).toStrictEqual([
        {
          release: BUSY_RELEASE,
          isOther: false,
          sessions: BUSY_SESSIONS,
          users: BUSY_SESSIONS,
          crashRate: BUSY_CRASH_RATE,
          errorRate: 0.1,
          freezesReported: false,
          // Above the floor, but its SDK reported no ANR nor hang, so may not detect them
          freezeRate: null,
          // The guard leaves out the background launch, and `hot` counts in no average
          coldStart: BUSY_COLD_START.avg,
          coldStarts: BUSY_COLD_START.count,
        },
      ]);
      expect(series[0].points.filter(({ sessions }) => sessions > 0)).toStrictEqual([
        {
          timestamp: Date.parse(TIMESTAMP),
          sessions: BUSY_SESSIONS,
          crashRate: BUSY_CRASH_RATE,
          errorRate: 0.1,
        },
      ]);
    }
  );

  apiTest(
    'tells which releases run on a platform whose SDK reports freezes',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const response = await apiClient.get(mobileReleasesPath(MOBILE_APPS.freezesMobile), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      const { releases } = response.body as MobileReleasesResponse;
      // Its ANRs and hangs report freezes on both platforms; below the floor, there's still no rate
      expect(releases.length).toBeGreaterThan(0);
      releases.forEach((release) =>
        expect(release).toMatchObject({ freezesReported: true, freezeRate: null })
      );
    }
  );

  apiTest(
    "lines the buckets up with the user's time zone, the empty ones too",
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const response = await apiClient.get(
        mobileReleasesPath(MOBILE_APPS.busyAndroid, {
          start: THIRTY_DAYS.start,
          end: THIRTY_DAYS.end,
          timeZone: NEW_YORK_TIME_ZONE,
        }),
        { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
      );

      expect(response).toHaveStatusCode(200);
      const { histogram, series } = response.body as MobileReleasesResponse;
      // 12-hour buckets from New York's midnight and noon (05:00 and 17:00 UTC in January)
      expect(histogram.interval).toStrictEqual({ value: 12 * 60 * 60, unit: 's' });
      const twelveHours = 12 * 60 * 60 * 1000;
      const populated = Date.parse('2021-01-18T05:00:00.000Z');
      // All 60 buckets of the 30 days, the empty ones with no sessions nor rate
      expect(series[0].points).toStrictEqual(
        Array.from(
          { length: 60 },
          (_, index) => Date.parse(THIRTY_DAYS.start) + index * twelveHours
        ).map((timestamp) =>
          timestamp === populated
            ? { timestamp, sessions: BUSY_SESSIONS, crashRate: BUSY_CRASH_RATE, errorRate: 0.1 }
            : { timestamp, sessions: 0, crashRate: null, errorRate: null }
        )
      );
    }
  );

  apiTest('respects the release and environment filters', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
    const getReleases = async (query: Record<string, string>) => {
      const response = await apiClient.get(mobileReleasesPath(MOBILE_APPS.reactNative, query), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body as MobileReleasesResponse;
    };

    expect(
      (await getReleases({ filters: mobileFilters({ release: ['1.0.0'] }) })).releases
    ).toHaveLength(1);
    expect(
      (await getReleases({ filters: mobileFilters({ release: ['9.9.9'] }) })).releases
    ).toStrictEqual([]);
    expect(
      (await getReleases({ filters: mobileFilters({ network: ['cell'] }) })).releases
    ).toMatchObject([{ release: '1.0.0', sessions: 1 }]);
    expect((await getReleases({ environment: 'no-such-environment' })).releases).toStrictEqual([]);
  });

  apiTest('answers 400 for a range that starts after it ends', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

    const response = await apiClient.get(
      mobileReleasesPath(MOBILE_APPS.reactNative, {
        start: TIME_RANGE.rangeTo,
        end: TIME_RANGE.rangeFrom,
      }),
      { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
    );

    expect(response).toHaveStatusCode(400);
  });
});
