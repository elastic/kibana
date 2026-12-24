/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, type ApiClientFixture } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import {
  MOBILE_CRASH_GROUPS_INDEX_PATTERN,
  MOBILE_SESSIONS_INDEX_PATTERN,
} from '../../../../common/sessions';
import type {
  MobileSessionDetailResponse,
  MobileSessionListResponse,
  MobileSessionsHistogramResponse,
} from '../../../../common/mobile/sessions';
import { MOBILE_FILTER_NAMES } from '../../../../common/mobile/mobile_filters';
import type { ExperienceCounts } from '../../../../common/experience_score';
import type { ApplicationsResponse } from '../../../../common/types/applications';
import type {
  MobileAppStartsResponse,
  MobileCrashGroupDetailResponse,
  MobileCrashGroupsResponse,
  MobileCrashRateResponse,
  MobileFilterOptionsResponse,
  MobileFreezeRatesResponse,
  MobileFreezesResponse,
  MobileKpisResponse,
  MobileReleasesResponse,
  MobileRenderingResponse,
  MobileViewsResponse,
} from '../../../../common/types/mobile';
import type { MobileRequestFilterOptionsResponse } from '../../../../common/types/network';
import { EXPECTED_CRASH_FINGERPRINTS } from '../../../../common/mobile/crash_fingerprint.test_helpers';
import {
  deleteMobileSummariesFixture,
  getMobileSummariesSetup,
  indexMobileSummariesFixture,
  type MobileSummariesSetup,
  summariesFingerprintSession,
  SUMMARIES_ANDROID_DEVICE_MODEL,
  SUMMARIES_APP,
  SUMMARIES_COUNTRY,
  SUMMARIES_CRASH_OFFSETS_MS,
  SUMMARIES_ENVIRONMENT,
  SUMMARIES_EXPECTED,
  SUMMARIES_FILTERS_APP,
  SUMMARIES_FILTERS_DEVICE,
  SUMMARIES_FILTERS_RELEASE,
  SUMMARIES_FINGERPRINTS_APP,
  SUMMARIES_IOS_CRASH_OS_VERSION,
  SUMMARIES_IOS_CRASH_SESSION,
  SUMMARIES_SERVICES,
  SUMMARIES_VIEWS_APP,
  SUMMARIES_VIEWS_CART_LOADS,
  SUMMARIES_VIEWS_CHECKOUT_LOADS,
  SUMMARIES_VIEWS_SCREEN,
} from '../../common/fixtures/mobile_data';
import { mobileFilters } from '../../common/fixtures/mobile_filters';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { findMobileApplication, testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

const {
  APPLICATIONS_PATH,
  COMMON_HEADERS,
  mobileAppStartsPath,
  mobileCrashGroupsPath,
  mobileCrashRatePath,
  mobileFilterOptionsPath,
  mobileFreezeRatesPath,
  mobileFreezesPath,
  mobileKpisPath,
  mobileNetworkFilterOptionsPath,
  mobileReleasesPath,
  mobileRenderingPath,
  mobileSessionDetailPath,
  mobileSessionsHistogramPath,
  mobileSessionsPath,
  mobileViewsPath,
  withQuery,
} = testData;

const DAY_MS = 24 * 60 * 60 * 1000;
const SUMMARIZE_TEST_TIMEOUT_MS = 240_000;

/** The filter options of no session: every filter, none with a value. */
const NO_FILTER_OPTIONS = Object.fromEntries(MOBILE_FILTER_NAMES.map((name) => [name, []]));

const rangeQuery = (days: number) => {
  const end = Date.now();
  return { start: new Date(end - days * DAY_MS).toISOString(), end: new Date(end).toISOString() };
};

apiTest.describe(
  'Digital Experience mobile views read from the mobile session summaries',
  { tag: DIGITAL_EXPERIENCE_TAGS },
  () => {
    let summariesStartMs = 0;
    let summariesSetup: MobileSummariesSetup | undefined;

    // The tests that remove the summaries stay last.
    apiTest.beforeAll(async ({ apiServices, esClient, kbnClient }) => {
      apiTest.setTimeout(SUMMARIZE_TEST_TIMEOUT_MS);
      await apiServices.core.settings(FLAG_ON_OVERRIDE);
      summariesSetup = await getMobileSummariesSetup(kbnClient);
      summariesStartMs = await indexMobileSummariesFixture(esClient, kbnClient);
    });

    apiTest.afterAll(async ({ apiServices, esClient, kbnClient }) => {
      await apiServices.core.settings(FLAG_RESET_OVERRIDE);
      await deleteMobileSummariesFixture(esClient, kbnClient, summariesSetup);
    });

    const getKpis = async (
      apiClient: ApiClientFixture,
      cookieHeader: Record<string, string>,
      query: Record<string, string>,
      serviceName: string = SUMMARIES_APP
    ) => {
      const response = await apiClient.get(mobileKpisPath(serviceName, query), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body as MobileKpisResponse;
    };

    const getFilterOptions = async (
      apiClient: ApiClientFixture,
      cookieHeader: Record<string, string>,
      query: Record<string, string>,
      serviceName: string = SUMMARIES_APP
    ) => {
      const response = await apiClient.get(mobileFilterOptionsPath(serviceName, query), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return (response.body as MobileFilterOptionsResponse).options;
    };

    const getCrashRate = async (
      apiClient: ApiClientFixture,
      cookieHeader: Record<string, string>,
      query: Record<string, string>
    ) => {
      const response = await apiClient.get(mobileCrashRatePath(SUMMARIES_APP, query), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body as MobileCrashRateResponse;
    };

    const getReleases = async (
      apiClient: ApiClientFixture,
      cookieHeader: Record<string, string>,
      query: Record<string, string>
    ) => {
      const response = await apiClient.get(mobileReleasesPath(SUMMARIES_APP, query), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body as MobileReleasesResponse;
    };

    apiTest(
      'summarizes the session of the iOS crash report once, whatever the case of its id',
      async ({ esClient }) => {
        const sessionId = SUMMARIES_IOS_CRASH_SESSION;
        const { hits: sessions } = await esClient.search({
          index: MOBILE_SESSIONS_INDEX_PATTERN,
          query: { term: { 'session.id': sessionId } },
        });
        const { hits: groups } = await esClient.search({
          index: MOBILE_CRASH_GROUPS_INDEX_PATTERN,
          query: { term: { 'session.id': sessionId } },
        });

        expect(sessions.hits).toHaveLength(1);
        expect(sessions.hits[0]._source).toMatchObject({ event_count: 3, native_crash_count: 1 });
        expect(groups.hits).toHaveLength(1);
        expect(groups.hits[0]._source).toMatchObject({ kind: 'crash', count: 1 });
      }
    );

    apiTest(
      'answers the KPIs of the last 24 hours from the summaries, the iOS crash counted once',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const kpis = await getKpis(apiClient, cookieHeader, rangeQuery(1));

        expect(kpis).toMatchObject({
          hasData: true,
          isPartial: false,
          sessions: { value: SUMMARIES_EXPECTED.sessions },
          users: { value: SUMMARIES_EXPECTED.users },
          crashRate: { value: SUMMARIES_EXPECTED.crashRate },
          crashFreeSessions: { value: SUMMARIES_EXPECTED.crashFreeSessions },
          crashFreeUsers: { value: SUMMARIES_EXPECTED.crashFreeUsers },
          coldStart: SUMMARIES_EXPECTED.coldStart,
          warmStart: SUMMARIES_EXPECTED.warmStart,
          failedHttpRequests: { value: SUMMARIES_EXPECTED.failedHttpRequests },
          requestLatency: { value: SUMMARIES_EXPECTED.requestLatency },
          platforms: SUMMARIES_EXPECTED.platforms,
          environments: SUMMARIES_EXPECTED.environments,
        });
      }
    );

    apiTest(
      'lists the values of every filter from the summaries, each with its sessions',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const options = await getFilterOptions(apiClient, cookieHeader, rangeQuery(1));

        expect(options).toStrictEqual(SUMMARIES_EXPECTED.filterOptions);
      }
    );

    apiTest(
      "narrows each filter's values by the other filters, but not by its own",
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const options = await getFilterOptions(apiClient, cookieHeader, {
          ...rangeQuery(1),
          filters: mobileFilters({ os: ['iOS'] }),
        });

        expect(options.release).toStrictEqual([{ key: '1.0.0', count: 2 }]);
        expect(options.os).toStrictEqual(SUMMARIES_EXPECTED.filterOptions.os);
        expect(options.network).toStrictEqual([{ key: 'wifi', count: 1 }]);
        expect(options.country).toStrictEqual([]);
      }
    );

    apiTest('narrows the filter values by the environment', async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
      const optionsIn = (environment: string) =>
        getFilterOptions(apiClient, cookieHeader, { ...rangeQuery(1), environment });

      expect(await optionsIn(SUMMARIES_ENVIRONMENT)).toStrictEqual(
        SUMMARIES_EXPECTED.filterOptions
      );
      expect(await optionsIn('dx-no-such-environment')).toStrictEqual(NO_FILTER_OPTIONS);
    });

    apiTest(
      'narrows the KPIs and the filter values by a KQL query on the session summaries',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
        const query = { ...rangeQuery(1), kuery: 'os.name : "iOS"' };

        const kpis = await getKpis(apiClient, cookieHeader, query);
        const options = await getFilterOptions(apiClient, cookieHeader, query);
        const invalid = await apiClient.get(
          mobileKpisPath(SUMMARIES_APP, { ...rangeQuery(1), kuery: 'os.name :' }),
          { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
        );

        expect(kpis.sessions.value).toBe(2);
        // Unlike the OS filter, the query narrows the OS values too
        expect(options.os).toStrictEqual([{ key: 'iOS', count: 2 }]);
        expect(options.release).toStrictEqual([{ key: '1.0.0', count: 2 }]);
        expect(invalid).toHaveStatusCode(400);
      }
    );

    apiTest(
      'narrows the KPIs by each filter of the session, its values included or excluded',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
        const sessionsOf = async (filters: string) =>
          (await getKpis(apiClient, cookieHeader, { ...rangeQuery(1), filters })).sessions.value;

        expect(await sessionsOf(mobileFilters({ os: ['iOS'] }))).toBe(2);
        expect(await sessionsOf(mobileFilters({}, { os: ['iOS'] }))).toBe(3);
        expect(await sessionsOf(mobileFilters({ release: ['2.0.0'] }))).toBe(3);
        expect(await sessionsOf(mobileFilters({ osVersion: ['iOS 18'] }))).toBe(2);
        expect(await sessionsOf(mobileFilters({ device: [SUMMARIES_ANDROID_DEVICE_MODEL] }))).toBe(
          3
        );
        expect(await sessionsOf(mobileFilters({ network: ['wifi', 'cell'] }))).toBe(3);
        expect(await sessionsOf(mobileFilters({}, { country: [SUMMARIES_COUNTRY] }))).toBe(4);
        expect(
          await sessionsOf(
            mobileFilters({ os: ['Android'], network: ['cell'] }, { release: ['1.0.0'] })
          )
        ).toBe(1);
      }
    );

    apiTest(
      'narrows the KPIs by the OS major and by each condition of the filters, on sessions that tell them apart',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
        const sessionsOf = async (filters: string) =>
          (
            await getKpis(
              apiClient,
              cookieHeader,
              { ...rangeQuery(1), filters },
              SUMMARIES_FILTERS_APP
            )
          ).sessions.value;

        // iOS 17 and iOS 18, one session each
        expect(await sessionsOf(mobileFilters({ os: ['iOS'] }))).toBe(2);
        expect(await sessionsOf(mobileFilters({ osVersion: ['iOS 18'] }))).toBe(1);
        expect(await sessionsOf(mobileFilters({ osVersion: ['iOS 17'] }))).toBe(1);
        // On cell: iOS 18, Android 14, and Android 15 by its last event, a span
        expect(await sessionsOf(mobileFilters({ network: ['cell'] }))).toBe(3);
        expect(await sessionsOf(mobileFilters({ osVersion: ['Android 15'] }))).toBe(2);
        expect(
          await sessionsOf(mobileFilters({ osVersion: ['Android 15'], network: ['cell'] }))
        ).toBe(1);
      }
    );

    apiTest(
      'lists the OS versions of two majors of the same OS apart',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const { osVersion } = await getFilterOptions(
          apiClient,
          cookieHeader,
          rangeQuery(1),
          SUMMARIES_FILTERS_APP
        );

        expect([...osVersion].sort((a, b) => a.key.localeCompare(b.key))).toStrictEqual([
          { key: 'Android 14', count: 1 },
          { key: 'Android 15', count: 2 },
          { key: 'iOS 17', count: 1 },
          { key: 'iOS 18', count: 1 },
        ]);
      }
    );

    apiTest(
      'answers 20 days without a comparison, as the previous period is out of the summaries',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const kpis = await getKpis(apiClient, cookieHeader, rangeQuery(20));

        expect(kpis.sessions).toStrictEqual({
          value: SUMMARIES_EXPECTED.sessions,
          previous: null,
          delta: null,
        });
        expect(kpis.crashRate.previous).toBeNull();
        expect(kpis.crashRate.delta).toBeNull();
        expect(kpis.coldStart).toMatchObject({ previous: null, delta: null });
      }
    );

    apiTest(
      'answers the crash rate points of the last 24 hours from the summaries',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const { points } = await getCrashRate(apiClient, cookieHeader, rangeQuery(1));

        expect(points.reduce((total, { sessions }) => total + sessions, 0)).toBe(
          SUMMARIES_EXPECTED.sessions
        );
        expect(points.reduce((total, { crashedSessions }) => total + crashedSessions, 0)).toBe(
          SUMMARIES_EXPECTED.crashedSessions
        );
      }
    );

    const getAppStarts = async (
      apiClient: ApiClientFixture,
      cookieHeader: Record<string, string>,
      query: Record<string, string>
    ) => {
      const response = await apiClient.get(mobileAppStartsPath(SUMMARIES_APP, query), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body as MobileAppStartsResponse;
    };

    const getFreezes = async (
      apiClient: ApiClientFixture,
      cookieHeader: Record<string, string>,
      query: Record<string, string>,
      serviceName = SUMMARIES_APP
    ) => {
      const response = await apiClient.get(mobileFreezesPath(serviceName, query), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body as MobileFreezesResponse;
    };

    apiTest(
      'answers the app start points of the last 24 hours from the summaries',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const { points } = await getAppStarts(apiClient, cookieHeader, rangeQuery(1));

        const sum = (type: 'cold' | 'warm') =>
          points.reduce((total, point) => total + point[type].count, 0);
        expect(sum('cold')).toBe(SUMMARIES_EXPECTED.coldStart.count);
        expect(sum('warm')).toBe(SUMMARIES_EXPECTED.warmStart.count);
        // The three cold starts (1 s, 2 s and 3 s) average 2 s over the day
        const coldMs = points.reduce((total, { cold }) => total + (cold.avg ?? 0) * cold.count, 0);
        expect(coldMs / SUMMARIES_EXPECTED.coldStart.count).toBe(
          SUMMARIES_EXPECTED.coldStart.value
        );
      }
    );

    apiTest(
      'answers the freezes of the last 24 hours from the summaries, with their totals',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const { points, totals } = await getFreezes(apiClient, cookieHeader, rangeQuery(1));

        // One ANR on Android and one hang on iOS
        expect(totals).toStrictEqual({ anr: 1, hang: 1 });
        expect(points.reduce((total, { anr }) => total + anr, 0)).toBe(1);
        expect(points.reduce((total, { hang }) => total + hang, 0)).toBe(1);
      }
    );

    apiTest(
      'answers the sessions of each release of the last 24 hours from the summaries',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const { releases, series, markers } = await getReleases(
          apiClient,
          cookieHeader,
          rangeQuery(1)
        );

        expect(
          releases.map(({ release, sessions }) => ({ key: release, count: sessions }))
        ).toStrictEqual(SUMMARIES_EXPECTED.releases);
        expect(releases.every(({ isOther }) => !isOther)).toBe(true);
        series.forEach(({ release, points }) => {
          const expected = SUMMARIES_EXPECTED.releases.find(({ key }) => key === release);
          expect(points.reduce((total, { sessions }) => total + sessions, 0)).toBe(expected?.count);
        });
        // Both releases first showed up within a day of the first summary
        expect(markers).toStrictEqual([]);
      }
    );

    apiTest(
      'lists only the included releases, and leaves the excluded ones out',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
        const releasesOf = async (filters: string) =>
          (await getReleases(apiClient, cookieHeader, { ...rangeQuery(1), filters })).releases.map(
            ({ release, sessions, isOther }) => ({ release, sessions, isOther })
          );

        expect(await releasesOf(mobileFilters({ release: ['1.0.0'] }))).toStrictEqual([
          { release: '1.0.0', sessions: 2, isOther: false },
        ]);
        expect(await releasesOf(mobileFilters({}, { release: ['1.0.0'] }))).toStrictEqual([
          { release: '2.0.0', sessions: 3, isOther: false },
        ]);
      }
    );

    apiTest(
      'answers the releases of the last 20 days, whose previous period is out of the summaries',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const { releases } = await getReleases(apiClient, cookieHeader, rangeQuery(20));

        expect(
          releases.map(({ release, sessions }) => ({ key: release, count: sessions }))
        ).toStrictEqual(SUMMARIES_EXPECTED.releases);
      }
    );

    const getFreezeRates = async (
      apiClient: ApiClientFixture,
      cookieHeader: Record<string, string>,
      query: Record<string, string>
    ) => {
      const response = await apiClient.get(mobileFreezeRatesPath(SUMMARIES_APP, query), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body as MobileFreezeRatesResponse;
    };

    apiTest(
      'answers the freeze rates of the last 24 hours from the summaries',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
        const { freezeRates } = SUMMARIES_EXPECTED;

        const { anr, hang, devices, hangDurations, hangThresholds } = await getFreezeRates(
          apiClient,
          cookieHeader,
          rangeQuery(1)
        );

        // The rates themselves wait for the users they need
        expect(anr).toMatchObject({ hasUsers: true, isReported: true, isDaily: false, rate: null });
        expect(devices).toStrictEqual([
          {
            model: SUMMARIES_ANDROID_DEVICE_MODEL,
            users: freezeRates.androidUsers,
            anrUsers: freezeRates.anrUsers,
            rate: null,
          },
        ]);
        expect(hang).toStrictEqual({
          isReported: true,
          users: freezeRates.iosUsers,
          sessions: freezeRates.iosSessions,
          userRate: null,
          sessionRate: null,
        });
        expect(hangDurations).toStrictEqual(freezeRates.hangDurations);
        expect(hangThresholds).toStrictEqual(freezeRates.hangThresholds);
      }
    );

    apiTest(
      'answers the freeze rates of each platform by the OS of the session',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const android = await getFreezeRates(apiClient, cookieHeader, {
          ...rangeQuery(1),
          filters: mobileFilters({ os: ['Android'] }),
        });
        const ios = await getFreezeRates(apiClient, cookieHeader, {
          ...rangeQuery(1),
          filters: mobileFilters({ os: ['iOS'] }),
        });

        expect(android.devices).toHaveLength(1);
        expect(android.hang).toMatchObject({ users: 0, sessions: 0 });
        expect(ios.anr.hasUsers).toBe(false);
        expect(ios.devices).toStrictEqual([]);
        expect(ios.hang).toMatchObject({ users: 2, sessions: 2 });
      }
    );

    const getCrashGroups = async (
      apiClient: ApiClientFixture,
      cookieHeader: Record<string, string>,
      query: Record<string, string>,
      serviceName: string = SUMMARIES_APP
    ) => {
      const response = await apiClient.get(mobileCrashGroupsPath(serviceName, query), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body as MobileCrashGroupsResponse;
    };

    const crashedAt = (offsetMs: number) => new Date(summariesStartMs + offsetMs).toISOString();

    apiTest(
      'lists the crash groups of the last 24 hours from the crash group summaries, with their new release',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const { crashGroups, isPartial } = await getCrashGroups(
          apiClient,
          cookieHeader,
          rangeQuery(1)
        );

        expect(isPartial).toBe(false);
        expect(crashGroups).toHaveLength(3);
        const byType = Object.fromEntries(crashGroups.map((group) => [group.type, group]));
        // Each crash is the only one of its group, so the users, sessions and events are one
        const android = SUMMARIES_CRASH_OFFSETS_MS.android;
        expect(byType['java.lang.IllegalStateException']).toMatchObject({
          message: 'boom',
          users: 1,
          sessions: 1,
          events: 1,
          firstSeen: { time: crashedAt(android), release: '2.0.0' },
          lastSeen: { time: crashedAt(android), release: '2.0.0' },
          // The summaries don't reach the lookback's start yet, so an older release's crashes
          // could be gone and no group is new; get_crash_groups.test.ts covers new groups.
          newInRelease: null,
        });
        expect(byType['java.lang.NullPointerException']).toMatchObject({
          message: 'missing cart',
          users: 1,
          sessions: 1,
          events: 1,
          firstSeen: { time: crashedAt(android) },
          newInRelease: null,
        });
        // The iOS report was sent later, but it happened ten seconds in; an iOS report's
        // fingerprint changes with every build, so it is never new.
        expect(byType.SIGSEGV).toMatchObject({
          users: 1,
          sessions: 1,
          events: 1,
          firstSeen: { time: crashedAt(SUMMARIES_CRASH_OFFSETS_MS.ios) },
          lastSeen: { time: crashedAt(SUMMARIES_CRASH_OFFSETS_MS.ios) },
          newInRelease: null,
        });
      }
    );

    apiTest(
      'stores the fingerprint of each golden crash case that ES|QL computes in its crash group summary',
      async ({ esClient }) => {
        const expected = Object.entries(EXPECTED_CRASH_FINGERPRINTS);
        const { hits } = await esClient.search<{ session: { id: string }; fingerprint: string }>({
          index: MOBILE_CRASH_GROUPS_INDEX_PATTERN,
          size: expected.length * 2,
          query: { term: { 'service.name': SUMMARIES_FINGERPRINTS_APP } },
          _source: ['session.id', 'fingerprint'],
        });

        const fingerprints = Object.fromEntries(
          hits.hits.map(({ _source }) => [_source?.session.id, _source?.fingerprint])
        );
        expect(fingerprints).toStrictEqual(
          Object.fromEntries(
            expected.map(([name, fingerprint]) => [summariesFingerprintSession(name), fingerprint])
          )
        );
      }
    );

    apiTest(
      'lists the pickers of the crashes from the crash group summaries, each without its own filter',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const all = await getCrashGroups(apiClient, cookieHeader, rangeQuery(1));
        const { filterOptions, environments } = await getCrashGroups(apiClient, cookieHeader, {
          ...rangeQuery(1),
          filters: mobileFilters({ os: ['iOS'], release: ['2.0.0'] }),
        });

        // The network and country of each crash's session
        expect(all.filterOptions).toStrictEqual({
          release: [
            { key: '2.0.0', count: 2 },
            { key: '1.0.0', count: 1 },
          ],
          os: [
            { key: 'Android', count: 2 },
            { key: 'iOS', count: 1 },
          ],
          // The iOS crash's own OS, not its session's
          osVersion: [
            { key: 'Android 15', count: 2 },
            { key: 'iOS 17', count: 1 },
          ],
          device: [{ key: SUMMARIES_ANDROID_DEVICE_MODEL, count: 2 }],
          network: [
            { key: 'wifi', count: 2 },
            { key: 'cell', count: 1 },
          ],
          country: [{ key: SUMMARIES_COUNTRY, count: 1 }],
          // Only the views app sends screens
          screen: [],
        });
        // The releases of the iOS crashes, whatever the release filter, and the OS of the 2.0.0 ones
        expect(filterOptions.release).toStrictEqual([{ key: '1.0.0', count: 1 }]);
        expect(filterOptions.os).toStrictEqual([{ key: 'Android', count: 2 }]);
        expect(environments).toStrictEqual([SUMMARIES_ENVIRONMENT]);
      }
    );

    apiTest(
      'narrows the crash groups by the OS, the OS version and the release of the crash, not of its session',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
        const iosCrashMajor = `iOS ${SUMMARIES_IOS_CRASH_OS_VERSION.split('.')[0]}`;

        const ios = await getCrashGroups(apiClient, cookieHeader, {
          ...rangeQuery(1),
          filters: mobileFilters({ os: ['iOS'] }),
        });
        const newest = await getCrashGroups(apiClient, cookieHeader, {
          ...rangeQuery(1),
          filters: mobileFilters({ release: ['2.0.0'] }),
        });
        const crashedOn = await getCrashGroups(apiClient, cookieHeader, {
          ...rangeQuery(1),
          filters: mobileFilters({ osVersion: [iosCrashMajor] }),
        });
        const sessionsOn = await getKpis(apiClient, cookieHeader, {
          ...rangeQuery(1),
          filters: mobileFilters({ osVersion: [iosCrashMajor] }),
        });

        expect(ios.crashGroups.map(({ type }) => type)).toStrictEqual(['SIGSEGV']);
        // The iOS report crashed on iOS 17, while its session's resource is on iOS 18
        expect(crashedOn.crashGroups.map(({ type }) => type)).toStrictEqual(['SIGSEGV']);
        expect(sessionsOn.sessions.value).toBe(0);
        expect(newest.crashGroups.map(({ type }) => type).sort()).toStrictEqual([
          'java.lang.IllegalStateException',
          'java.lang.NullPointerException',
        ]);
        // The summaries don't reach the lookback's start yet, so none is new by any release
        expect(newest.crashGroups.every(({ newInRelease }) => newInRelease === null)).toBe(true);
      }
    );

    apiTest(
      'narrows the crash groups by the network and country of the session that crashed',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
        const typesOf = async (filters: string) =>
          (await getCrashGroups(apiClient, cookieHeader, { ...rangeQuery(1), filters })).crashGroups
            .map(({ type }) => type)
            .sort();

        expect(await typesOf(mobileFilters({ network: ['cell'] }))).toStrictEqual([
          'java.lang.NullPointerException',
        ]);
        expect(await typesOf(mobileFilters({ country: [SUMMARIES_COUNTRY] }))).toStrictEqual([
          'java.lang.IllegalStateException',
        ]);
        expect(await typesOf(mobileFilters({}, { network: ['cell'] }))).toStrictEqual([
          'SIGSEGV',
          'java.lang.IllegalStateException',
        ]);
      }
    );

    apiTest(
      'narrows the crash groups and a crash group detail by a KQL query on the crash group summaries',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
        const query = { ...rangeQuery(1), kuery: 'release : "1.0.0"' };
        const { crashGroups } = await getCrashGroups(apiClient, cookieHeader, rangeQuery(1));
        const ios = crashGroups.find(({ type }) => type === 'SIGSEGV');

        const narrowed = await getCrashGroups(apiClient, cookieHeader, query);
        const detail = await getCrashGroupDetail(
          apiClient,
          cookieHeader,
          ios?.fingerprint ?? '',
          query
        );
        const otherDetail = await getCrashGroupDetail(
          apiClient,
          cookieHeader,
          ios?.fingerprint ?? '',
          { ...rangeQuery(1), kuery: 'release : "2.0.0"' }
        );
        const invalid = await apiClient.get(
          mobileCrashGroupsPath(SUMMARIES_APP, { ...rangeQuery(1), kuery: 'release :' }),
          { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
        );

        expect(narrowed.crashGroups.map(({ type }) => type)).toStrictEqual(['SIGSEGV']);
        expect(narrowed.filterOptions.release).toStrictEqual([{ key: '1.0.0', count: 1 }]);
        expect(detail.latestCrash).toMatchObject({ release: '1.0.0' });
        expect(otherDetail.latestCrash).toBeNull();
        expect(invalid).toHaveStatusCode(400);
      }
    );

    const getCrashGroupDetail = async (
      apiClient: ApiClientFixture,
      cookieHeader: Record<string, string>,
      fingerprint: string,
      query: Record<string, string>,
      serviceName: string = SUMMARIES_APP
    ) => {
      const response = await apiClient.get(
        mobileCrashGroupsPath(serviceName, { ...query, fingerprint }),
        { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
      );
      expect(response).toHaveStatusCode(200);
      return response.body as MobileCrashGroupDetailResponse;
    };

    apiTest(
      "answers a crash group's breakdowns and latest crash from its summaries and its one session",
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
        const query = rangeQuery(1);
        const { crashGroups } = await getCrashGroups(apiClient, cookieHeader, query);
        const ios = crashGroups.find(({ type }) => type === 'SIGSEGV');
        const android = crashGroups.find(({ type }) => type === 'java.lang.NullPointerException');

        const iosDetail = await getCrashGroupDetail(
          apiClient,
          cookieHeader,
          ios?.fingerprint ?? '',
          query
        );
        const androidDetail = await getCrashGroupDetail(
          apiClient,
          cookieHeader,
          android?.fingerprint ?? '',
          query
        );

        // The iOS report was sent later, in uppercase, but it happened ten seconds in.
        expect(iosDetail.latestCrash).toMatchObject({
          time: crashedAt(SUMMARIES_CRASH_OFFSETS_MS.ios),
          sessionId: SUMMARIES_IOS_CRASH_SESSION.toUpperCase(),
          osVersion: SUMMARIES_IOS_CRASH_OS_VERSION,
        });
        expect(iosDetail.osVersions).toStrictEqual({
          top: [{ key: SUMMARIES_IOS_CRASH_OS_VERSION, count: 1 }],
          other: 0,
        });
        expect(iosDetail.releases).toStrictEqual({ top: [{ key: '1.0.0', count: 1 }], other: 0 });
        // The iOS sessions have no device model: its crash is counted in "Other".
        expect(iosDetail.deviceModels).toStrictEqual({ top: [], other: 1 });
        // The session's taps are lowercase, its crash report's id uppercase; both are listed.
        expect(iosDetail.beforeCrash.map(({ kind }) => kind)).toStrictEqual(['tap', 'tap']);
        expect(androidDetail.latestCrash).toMatchObject({
          time: crashedAt(SUMMARIES_CRASH_OFFSETS_MS.android),
          type: 'java.lang.NullPointerException',
          release: '2.0.0',
          osVersion: '15',
          deviceModel: SUMMARIES_ANDROID_DEVICE_MODEL,
        });
        expect(androidDetail.releases).toStrictEqual({
          top: [{ key: '2.0.0', count: 1 }],
          other: 0,
        });
        expect(androidDetail.osVersions).toStrictEqual({
          top: [{ key: '15', count: 1 }],
          other: 0,
        });
        expect(androidDetail.deviceModels).toStrictEqual({
          top: [{ key: SUMMARIES_ANDROID_DEVICE_MODEL, count: 1 }],
          other: 0,
        });
      }
    );

    apiTest(
      'sums repeated crashes in one stored group and keeps the device name apart from its filter id',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
        const query = rangeQuery(1);
        const response = await getCrashGroups(
          apiClient,
          cookieHeader,
          query,
          SUMMARIES_FILTERS_APP
        );
        const repeated = response.crashGroups.find(
          ({ type }) => type === 'java.lang.IllegalStateException'
        );

        expect(repeated).toMatchObject({ users: 1, sessions: 1, events: 2 });
        expect(response.filterOptions).toMatchObject({
          release: [{ key: SUMMARIES_FILTERS_RELEASE, count: 3 }],
          device: [{ key: SUMMARIES_FILTERS_DEVICE.identifier, count: 3 }],
          network: [{ key: 'cell', count: 3 }],
        });

        const byDevice = await getCrashGroups(
          apiClient,
          cookieHeader,
          {
            ...query,
            filters: mobileFilters({ device: [SUMMARIES_FILTERS_DEVICE.identifier] }),
          },
          SUMMARIES_FILTERS_APP
        );
        expect(byDevice.crashGroups.map(({ type }) => type).sort()).toStrictEqual([
          'java.lang.IllegalStateException',
          'java.lang.NullPointerException',
        ]);

        const detail = await getCrashGroupDetail(
          apiClient,
          cookieHeader,
          repeated?.fingerprint ?? '',
          query,
          SUMMARIES_FILTERS_APP
        );
        expect(detail.deviceModels).toStrictEqual({
          top: [{ key: SUMMARIES_FILTERS_DEVICE.name, count: 2 }],
          other: 0,
        });

        const freezes = await getCrashGroups(
          apiClient,
          cookieHeader,
          { ...query, kind: 'freezes' },
          SUMMARIES_FILTERS_APP
        );
        expect(freezes.crashGroups).toStrictEqual([]);

        const overviewFreezes = await getFreezes(
          apiClient,
          cookieHeader,
          query,
          SUMMARIES_FILTERS_APP
        );
        expect(overviewFreezes.totals).toStrictEqual({ anr: 0, hang: 0 });
      }
    );

    apiTest(
      'groups the ANRs and hangs by their kind, apart from the crashes',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const { crashGroups, filterOptions } = await getCrashGroups(apiClient, cookieHeader, {
          ...rangeQuery(1),
          kind: 'freezes',
        });

        // One ANR on Android and one hang on iOS
        expect(crashGroups).toHaveLength(2);
        expect(
          crashGroups.map(({ users, sessions, events }) => ({ users, sessions, events }))
        ).toStrictEqual([
          { users: 1, sessions: 1, events: 1 },
          { users: 1, sessions: 1, events: 1 },
        ]);
        expect(crashGroups.map(({ type }) => type)).toContain('Hang');
        expect(filterOptions.os.map(({ key }) => key).sort()).toStrictEqual(['Android', 'iOS']);
      }
    );

    const getApplications = async (
      apiClient: ApiClientFixture,
      cookieHeader: Record<string, string>,
      query: { start: string; end: string }
    ) => {
      const response = await apiClient.get(withQuery(APPLICATIONS_PATH, query), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body as ApplicationsResponse;
    };

    const getViewsResponse = async <TResponse>(
      apiClient: ApiClientFixture,
      cookieHeader: Record<string, string>,
      path: string
    ) => {
      const response = await apiClient.get(path, {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body as TResponse;
    };

    apiTest(
      'ranks the screens and the rendering of their visits from the raw events',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
        const query = rangeQuery(1);

        const views = await getViewsResponse<MobileViewsResponse>(
          apiClient,
          cookieHeader,
          mobileViewsPath(SUMMARIES_VIEWS_APP, query)
        );
        expect(views).toStrictEqual({
          byUsage: [
            { screen: SUMMARIES_VIEWS_SCREEN, loads: SUMMARIES_VIEWS_CHECKOUT_LOADS, users: 1 },
            { screen: 'Cart', loads: SUMMARIES_VIEWS_CART_LOADS, users: 1 },
          ],
          byErrors: [
            {
              screen: SUMMARIES_VIEWS_SCREEN,
              errors: 2,
              loads: SUMMARIES_VIEWS_CHECKOUT_LOADS,
              errorRate: 2 / SUMMARIES_VIEWS_CHECKOUT_LOADS,
            },
          ],
          // Cart has too few loads to be ranked
          slowest: [
            {
              screen: SUMMARIES_VIEWS_SCREEN,
              loads: SUMMARIES_VIEWS_CHECKOUT_LOADS,
              averageLoadTimeMs: 1500,
            },
          ],
          crashes: [{ screen: SUMMARIES_VIEWS_SCREEN, crashes: 1 }],
          isPartial: false,
          failedTables: [],
        });

        const { points, isPartial } = await getViewsResponse<MobileRenderingResponse>(
          apiClient,
          cookieHeader,
          mobileRenderingPath(SUMMARIES_VIEWS_APP, query)
        );
        // Three visits of 600 frames, 30 of them slow each, and one visit with 2 frozen frames, which
        // are over 16 ms too
        expect(points.filter(({ visits }) => visits > 0)).toStrictEqual([
          expect.objectContaining({
            visits: 3,
            frozenVisitRate: 1 / 3,
            slowFrameRate: (3 * 30 + 2) / (3 * 600),
          }),
        ]);
        expect(isPartial).toBe(false);
      }
    );

    apiTest(
      'filters by a screen: the sessions that showed it and the crash groups on it',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
        const query = rangeQuery(1);
        const sessionsOn = async (screen: string) =>
          (
            await getKpis(
              apiClient,
              cookieHeader,
              { ...query, filters: mobileFilters({ screen: [screen] }) },
              SUMMARIES_VIEWS_APP
            )
          ).sessions.value;
        const crashGroupsOn = async (filters: string) =>
          (
            await getCrashGroups(
              apiClient,
              cookieHeader,
              { ...query, filters },
              SUMMARIES_VIEWS_APP
            )
          ).crashGroups.length;

        const options = await getFilterOptions(apiClient, cookieHeader, query, SUMMARIES_VIEWS_APP);
        expect(options.screen.map(({ key }) => key).sort()).toStrictEqual([
          'Cart',
          SUMMARIES_VIEWS_SCREEN,
        ]);
        expect(await sessionsOn(SUMMARIES_VIEWS_SCREEN)).toBe(1);
        expect(await sessionsOn('Cart')).toBe(1);
        expect(await crashGroupsOn(mobileFilters({ screen: [SUMMARIES_VIEWS_SCREEN] }))).toBe(1);
        expect(await crashGroupsOn(mobileFilters({ screen: ['Cart'] }))).toBe(0);
        expect(await crashGroupsOn(mobileFilters({}, { screen: [SUMMARIES_VIEWS_SCREEN] }))).toBe(
          0
        );

        // The Network tab lists the screens of its requests; this app makes none
        const network = await getViewsResponse<MobileRequestFilterOptionsResponse>(
          apiClient,
          cookieHeader,
          mobileNetworkFilterOptionsPath(SUMMARIES_VIEWS_APP, query)
        );
        expect(network.options.screen).toStrictEqual([]);
      }
    );

    apiTest(
      'lists the mobile application of the last 24 hours from the summaries',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const { applications, mobileAvailability } = await getApplications(
          apiClient,
          cookieHeader,
          rangeQuery(1)
        );

        expect(mobileAvailability).toBe('complete');
        expect(findMobileApplication(applications, SUMMARIES_APP)).toMatchObject({
          source: 'otel',
          platforms: SUMMARIES_EXPECTED.platforms,
          environments: SUMMARIES_EXPECTED.environments,
          latestRelease: '2.0.0',
          sessions: { count: SUMMARIES_EXPECTED.sessions },
          users: { count: SUMMARIES_EXPECTED.users },
          crashFreeSessions: {
            value: SUMMARIES_EXPECTED.crashFreeSessions,
            previous: null,
            delta: null,
          },
        });
      }
    );

    apiTest(
      'lists the mobile application of the last 20 days without a previous period',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const { applications } = await getApplications(apiClient, cookieHeader, rangeQuery(20));

        expect(findMobileApplication(applications, SUMMARIES_APP)).toMatchObject({
          sessions: { count: SUMMARIES_EXPECTED.sessions },
          crashFreeSessions: { value: SUMMARIES_EXPECTED.crashFreeSessions, previous: null },
        });
      }
    );

    apiTest(
      'lists mobile sessions, filters by crashes, returns histogram buckets, and loads a session timeline',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
        const range = rangeQuery(20);
        const requestOptions = {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
          responseType: 'json' as const,
        };

        const listRes = await apiClient.get(
          mobileSessionsPath(SUMMARIES_APP, range),
          requestOptions
        );
        expect(listRes).toHaveStatusCode(200);
        const list = listRes.body as MobileSessionListResponse;
        expect(list.total).toBe(SUMMARIES_EXPECTED.sessions);
        expect(list.kpis.totalSessions).toBe(SUMMARIES_EXPECTED.sessions);
        expect(list.kpis.totalUsers).toBeGreaterThan(0);

        // Every session has a rating, whether the background-only sessions the list hides by
        // default are in it or not. The counts are not compared with the Overview's here: it gives
        // none for a range the summaries don't reach the start of yet, as these don't.
        const countsOf = ({ good, tolerating, frustrated }: ExperienceCounts) =>
          good + tolerating + frustrated;
        expect(countsOf(list.kpis.experienceCounts)).toBe(list.kpis.totalSessions);
        const withBackgroundRes = await apiClient.get(
          mobileSessionsPath(SUMMARIES_APP, { ...range, includeBackground: 'true' }),
          requestOptions
        );
        expect(withBackgroundRes).toHaveStatusCode(200);
        const withBackground = withBackgroundRes.body as MobileSessionListResponse;
        expect(countsOf(withBackground.kpis.experienceCounts)).toBe(
          withBackground.kpis.totalSessions
        );
        expect(withBackground.kpis.totalSessions).toBeGreaterThanOrEqual(list.kpis.totalSessions);

        for (const experience of ['good', 'tolerating', 'frustrated'] as const) {
          const ratedRes = await apiClient.get(
            mobileSessionsPath(SUMMARIES_APP, { ...range, experience }),
            requestOptions
          );
          expect(ratedRes).toHaveStatusCode(200);
          const rated = ratedRes.body as MobileSessionListResponse;
          expect(rated.total).toBe(list.kpis.experienceCounts[experience]);
          expect(rated.sessions.every((session) => session.experience === experience)).toBe(true);
          // The counts of the ratings stay those of the scope while one is picked.
          expect(rated.kpis.experienceCounts).toStrictEqual(list.kpis.experienceCounts);

          // The chart counts the sessions of the rating too, as the list does.
          const ratedHistogramRes = await apiClient.get(
            mobileSessionsHistogramPath(SUMMARIES_APP, { ...range, experience }),
            requestOptions
          );
          expect(ratedHistogramRes).toHaveStatusCode(200);
          const ratedHistogram = ratedHistogramRes.body as MobileSessionsHistogramResponse;
          expect(ratedHistogram.buckets.reduce((sum, { sessions }) => sum + sessions, 0)).toBe(
            rated.total
          );
        }

        const crashedRes = await apiClient.get(
          mobileSessionsPath(SUMMARIES_APP, { ...range, withCrashes: 'true' }),
          requestOptions
        );
        expect(crashedRes).toHaveStatusCode(200);
        const crashed = crashedRes.body as MobileSessionListResponse;
        expect(crashed.sessions.length).toBeGreaterThan(0);
        expect(crashed.sessions.every(({ crashCount }) => crashCount > 0)).toBe(true);

        const histogramRes = await apiClient.get(
          mobileSessionsHistogramPath(SUMMARIES_APP, range),
          requestOptions
        );
        expect(histogramRes).toHaveStatusCode(200);
        const histogram = histogramRes.body as MobileSessionsHistogramResponse;
        expect(histogram.buckets.length).toBeGreaterThan(0);

        const detailRes = await apiClient.get(
          mobileSessionDetailPath(SUMMARIES_APP, SUMMARIES_IOS_CRASH_SESSION),
          requestOptions
        );
        expect(detailRes).toHaveStatusCode(200);
        const detail = detailRes.body as MobileSessionDetailResponse;
        expect(detail.session.sessionId).toBe(SUMMARIES_IOS_CRASH_SESSION.toLowerCase());
        expect(detail.counts.crash).toBeGreaterThan(0);

        const missingRes = await apiClient.get(
          mobileSessionDetailPath(SUMMARIES_APP, 'non-existent-session-id'),
          requestOptions
        );
        expect(missingRes).toHaveStatusCode(404);
      }
    );

    apiTest(
      'lists none of its mobile applications with status 200 once its summaries are removed',
      async ({ apiClient, esClient, kbnClient, samlAuth }) => {
        await deleteMobileSummariesFixture(esClient, kbnClient, summariesSetup);
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const { applications } = await getApplications(apiClient, cookieHeader, rangeQuery(1));

        // A deployment that had mobile sessions set up keeps its other applications' summaries
        expect(
          SUMMARIES_SERVICES.map((serviceName) => findMobileApplication(applications, serviceName))
        ).toStrictEqual(SUMMARIES_SERVICES.map(() => undefined));
      }
    );

    apiTest(
      'answers no crash rate points with status 200 when the summaries are not set up',
      async ({ apiClient, esClient, kbnClient, samlAuth }) => {
        await deleteMobileSummariesFixture(esClient, kbnClient, summariesSetup);
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const { points } = await getCrashRate(apiClient, cookieHeader, rangeQuery(1));

        expect(points).toStrictEqual([]);
      }
    );

    apiTest(
      'answers no releases with status 200 when the summaries are not set up',
      async ({ apiClient, esClient, kbnClient, samlAuth }) => {
        await deleteMobileSummariesFixture(esClient, kbnClient, summariesSetup);
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const { releases, series, markers } = await getReleases(
          apiClient,
          cookieHeader,
          rangeQuery(1)
        );

        expect(releases).toStrictEqual([]);
        expect(series).toStrictEqual([]);
        expect(markers).toStrictEqual([]);
      }
    );

    apiTest(
      'answers no app start points with status 200 when the summaries are not set up',
      async ({ apiClient, esClient, kbnClient, samlAuth }) => {
        await deleteMobileSummariesFixture(esClient, kbnClient, summariesSetup);
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const { points } = await getAppStarts(apiClient, cookieHeader, rangeQuery(1));

        expect(points).toStrictEqual([]);
      }
    );

    apiTest(
      'answers no freezes with status 200 when the summaries are not set up',
      async ({ apiClient, esClient, kbnClient, samlAuth }) => {
        await deleteMobileSummariesFixture(esClient, kbnClient, summariesSetup);
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const { points, totals } = await getFreezes(apiClient, cookieHeader, rangeQuery(1));

        expect(points).toStrictEqual([]);
        expect(totals).toStrictEqual({ anr: 0, hang: 0 });
      }
    );

    apiTest(
      'answers no freeze rates with status 200 when the summaries are not set up',
      async ({ apiClient, esClient, kbnClient, samlAuth }) => {
        await deleteMobileSummariesFixture(esClient, kbnClient, summariesSetup);
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const { anr, hang, devices, hangDurations, hangThresholds } = await getFreezeRates(
          apiClient,
          cookieHeader,
          rangeQuery(1)
        );

        expect(anr).toMatchObject({ hasUsers: false, isReported: false, points: [], rate: null });
        expect(hang).toMatchObject({ isReported: false, users: 0, sessions: 0 });
        expect(devices).toStrictEqual([]);
        expect(hangDurations.every(({ hangs }) => hangs === 0)).toBe(true);
        expect(hangThresholds).toStrictEqual([]);
      }
    );

    apiTest(
      'answers no crash groups with status 200 when the summaries are not set up',
      async ({ apiClient, esClient, kbnClient, samlAuth }) => {
        await deleteMobileSummariesFixture(esClient, kbnClient, summariesSetup);
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const crashes = await getCrashGroups(apiClient, cookieHeader, rangeQuery(1));
        const freezes = await getCrashGroups(apiClient, cookieHeader, {
          ...rangeQuery(1),
          kind: 'freezes',
        });

        [crashes, freezes].forEach((response) => {
          expect(response.crashGroups).toStrictEqual([]);
          expect(response.filterOptions).toStrictEqual(NO_FILTER_OPTIONS);
          expect(response.environments).toStrictEqual([]);
        });
      }
    );

    apiTest(
      'answers an empty crash group detail with status 200 when the summaries are not set up',
      async ({ apiClient, esClient, kbnClient, samlAuth }) => {
        await deleteMobileSummariesFixture(esClient, kbnClient, summariesSetup);
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const detail = await getCrashGroupDetail(
          apiClient,
          cookieHeader,
          'a'.repeat(64),
          rangeQuery(1)
        );

        expect(detail.latestCrash).toBeNull();
        expect(detail.beforeCrash).toStrictEqual([]);
        [detail.releases, detail.osVersions, detail.deviceModels].forEach((breakdown) =>
          expect(breakdown).toStrictEqual({ top: [], other: 0 })
        );
      }
    );

    apiTest(
      'answers empty KPIs with status 200 when the summaries are not set up',
      async ({ apiClient, esClient, kbnClient, samlAuth }) => {
        await deleteMobileSummariesFixture(esClient, kbnClient, summariesSetup);
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const kpis = await getKpis(apiClient, cookieHeader, rangeQuery(1));

        const options = await getFilterOptions(apiClient, cookieHeader, rangeQuery(1));

        expect(kpis.hasData).toBe(false);
        expect(kpis.environments).toStrictEqual([]);
        expect(options).toStrictEqual(NO_FILTER_OPTIONS);
      }
    );
  }
);
