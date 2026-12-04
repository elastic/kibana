/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { countBy } from 'lodash';
import { apiTest, type ApiClientFixture } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import {
  CRASH_FINGERPRINT_CASES,
  EXPECTED_CRASH_FINGERPRINTS,
  isIosReportOf,
} from '../../../../common/mobile/crash_fingerprint.test_helpers';
import type {
  MobileCrashGroupDetailResponse,
  MobileCrashGroupsResponse,
} from '../../../../common/types/mobile';
import {
  BREAKDOWN_DEVICE_MODELS,
  CRASH_APPS,
  IOS_CRASHED_OS_VERSION,
  IOS_CRASHED_RELEASE,
  IOS_LATE_CRASH_ENVIRONMENT,
  NPE_LATEST_SESSION,
} from '../../common/fixtures/mobile_crash_data';
import {
  FREEZE_ENVIRONMENT,
  LATER_TIMESTAMP,
  LATEST_ANR,
  MOBILE_APPS,
} from '../../common/fixtures/mobile_data';
import { mobileFilters } from '../../common/fixtures/mobile_filters';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

const { COMMON_HEADERS, mobileCrashGroupsPath } = testData;

apiTest.describe('Digital Experience mobile crashes API', { tag: DIGITAL_EXPERIENCE_TAGS }, () => {
  let headers: Record<string, string>;

  apiTest.beforeAll(async ({ apiServices, samlAuth }) => {
    await apiServices.core.settings(FLAG_ON_OVERRIDE);
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
    headers = { ...COMMON_HEADERS, ...cookieHeader };
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_RESET_OVERRIDE);
  });

  const getGroups = async (
    apiClient: ApiClientFixture,
    serviceName: string,
    query: Record<string, string> = {}
  ) => {
    const response = await apiClient.get(mobileCrashGroupsPath(serviceName, query), {
      headers,
      responseType: 'json',
    });
    expect(response).toHaveStatusCode(200);
    return response.body as MobileCrashGroupsResponse;
  };

  const getDetail = async (
    apiClient: ApiClientFixture,
    serviceName: string,
    fingerprint: string,
    query: Record<string, string> = {}
  ) => {
    const response = await apiClient.get(
      mobileCrashGroupsPath(serviceName, { ...query, fingerprint }),
      { headers, responseType: 'json' }
    );
    expect(response).toHaveStatusCode(200);
    return response.body as MobileCrashGroupDetailResponse;
  };

  apiTest(
    'ranks the crash groups by affected users, ignoring line numbers, and marks new the one only the newest release has',
    async ({ apiClient }) => {
      const { crashGroups, isPartial } = await getGroups(apiClient, CRASH_APPS.android);

      expect(isPartial).toBe(false);
      // A crash at line 88 or 91 of the same frames is one group; the crash loop on one device has
      // more events but fewer users.
      expect(crashGroups).toHaveLength(3);
      expect(crashGroups[0]).toMatchObject({
        type: 'java.lang.NullPointerException',
        message: 'TrackRecorder is null',
        users: 3,
        events: 3,
        sessions: 3,
        firstSeen: { time: '2021-01-18T12:20:00.000Z', release: '4.2.0' },
        lastSeen: { time: '2021-01-18T12:40:00.000Z', release: '4.2.0' },
        newInRelease: '4.2.0',
      });
      expect(crashGroups[1]).toMatchObject({
        type: 'java.lang.IllegalStateException',
        users: 1,
        events: 4,
        sessions: 1,
        firstSeen: { time: '2021-01-18T12:05:00.000Z', release: '4.1.0' },
        newInRelease: null,
      });
      // In the range on the newest release only, but the older release had it before the range:
      // first seen then, and not new.
      expect(crashGroups[2]).toMatchObject({
        type: 'java.lang.IllegalArgumentException',
        events: 1,
        firstSeen: { time: '2021-01-18T11:30:00.000Z', release: '4.1.0' },
        lastSeen: { time: '2021-01-18T12:45:00.000Z', release: '4.2.0' },
        newInRelease: null,
      });
    }
  );

  apiTest(
    'narrows the groups to a release, and still marks new by every release',
    async ({ apiClient }) => {
      const older = await getGroups(apiClient, CRASH_APPS.android, {
        filters: mobileFilters({ release: ['4.1.0'] }),
      });
      expect(older.crashGroups.map(({ type }) => type)).toStrictEqual([
        'java.lang.IllegalStateException',
      ]);
      expect(older.crashGroups[0].newInRelease).toBeNull();

      // The crash the older release had before the range stays not new with the newest release
      // picked: the new check looks at every release.
      // The first crash is looked for on every release too.
      const newest = await getGroups(apiClient, CRASH_APPS.android, {
        filters: mobileFilters({ release: ['4.2.0'] }),
      });
      expect(
        newest.crashGroups.map(({ type, firstSeen, newInRelease }) => ({
          type,
          firstRelease: firstSeen.release,
          newInRelease,
        }))
      ).toStrictEqual([
        { type: 'java.lang.NullPointerException', firstRelease: '4.2.0', newInRelease: '4.2.0' },
        { type: 'java.lang.IllegalArgumentException', firstRelease: '4.1.0', newInRelease: null },
      ]);
    }
  );

  apiTest(
    'groups the iOS reports of one crash whatever their addresses, by when it happened rather than when it was sent',
    async ({ apiClient }) => {
      const { crashGroups } = await getGroups(apiClient, CRASH_APPS.ios);

      // Sent on the next launch with the legacy name, sent after the range ended, and without a
      // session: one group. The crash sent in the range that happened before it is left out of
      // the counts, but is the group's first crash. The SIGABRT sent two days late is in none.
      expect(crashGroups).toHaveLength(1);
      expect(crashGroups[0]).toMatchObject({
        type: 'SIGSEGV',
        users: 2,
        events: 3,
        sessions: 2,
        firstSeen: { time: '2021-01-18T11:30:00.000Z' },
        // Sent by the updated app, but its report says which release crashed.
        lastSeen: { time: '2021-01-18T12:55:00.000Z', release: IOS_CRASHED_RELEASE },
        // An iOS report's fingerprint changes with every build.
        newInRelease: null,
      });
    }
  );

  apiTest(
    'leaves out a crash sent more than a day late, though the range covers when it happened',
    async ({ apiClient }) => {
      const { crashGroups } = await getGroups(apiClient, CRASH_APPS.ios, {
        start: '2021-01-16T00:00:00.000Z',
        end: '2021-01-18T13:00:00.000Z',
      });

      expect(crashGroups.length).toBeGreaterThan(0);
      expect(crashGroups.map(({ type }) => type)).not.toContain('SIGABRT');
    }
  );

  apiTest(
    "keeps a crash sent more than a day late in its group's history, dated when it happened",
    async ({ apiClient }) => {
      const { crashGroups } = await getGroups(apiClient, CRASH_APPS.lateHistory);

      // Only the crash on time is counted; the late one shows the group crashed on 1.0.0 first.
      expect(crashGroups).toHaveLength(1);
      expect(crashGroups[0]).toMatchObject({
        events: 1,
        firstSeen: { time: '2021-01-16T12:10:00.000Z', release: '1.0.0' },
        lastSeen: { release: '2.0.0' },
        newInRelease: null,
      });
    }
  );

  apiTest(
    'marks new on the release a late iOS report crashed on, not the update that sent it',
    async ({ apiClient }) => {
      const { crashGroups } = await getGroups(apiClient, CRASH_APPS.iosRelease);

      // 9.0.0 only sent the report and launched after the range: 8.5.0 is the newest release.
      expect(crashGroups.find(({ type }) => type === 'NSInvalidArgumentException')).toMatchObject({
        newInRelease: '8.5.0',
      });
    }
  );

  apiTest(
    'filters iOS crashes by the release that crashed, not the one that sent them',
    async ({ apiClient }) => {
      const crashed = await getGroups(apiClient, CRASH_APPS.ios, {
        filters: mobileFilters({ release: [IOS_CRASHED_RELEASE] }),
      });
      expect(crashed.crashGroups.map(({ events }) => events)).toStrictEqual([1]);
      const [group] = crashed.crashGroups;
      const detail = await getDetail(apiClient, CRASH_APPS.ios, group.fingerprint, {
        filters: mobileFilters({ release: [IOS_CRASHED_RELEASE] }),
      });
      // The OS too: its report's, not the updated one of the launch that sent it.
      expect(detail.latestCrash).toMatchObject({
        release: IOS_CRASHED_RELEASE,
        osVersion: IOS_CRASHED_OS_VERSION,
        sessionId: 'CRASH-IOS-SESSION-2',
      });
      expect(detail.osVersions).toStrictEqual({
        top: [{ key: IOS_CRASHED_OS_VERSION, count: 1 }],
        other: 0,
      });
      expect(detail.releases).toStrictEqual({
        top: [{ key: IOS_CRASHED_RELEASE, count: 1 }],
        other: 0,
      });

      const sending = await getGroups(apiClient, CRASH_APPS.ios, {
        filters: mobileFilters({ release: ['8.5.0'] }),
      });
      expect(sending.crashGroups.map(({ events }) => events)).toStrictEqual([2]);
      // The OS and environment pickers too, with the crashes sent after the range: the OS names
      // and versions in the release that crashed, every environment whatever the filters.
      expect(sending.osNames).toStrictEqual([{ key: 'iOS', count: 2 }]);
      expect(sending.osVersions).toStrictEqual([{ key: 'iOS 17', count: 2 }]);
      expect(crashed.osVersions).toStrictEqual([{ key: 'iOS 16', count: 1 }]);
      // The OS version filter is on the OS that crashed too.
      const onCrashedOs = await getGroups(apiClient, CRASH_APPS.ios, {
        filters: mobileFilters({ osVersion: ['iOS 16'] }),
      });
      expect(onCrashedOs.crashGroups.map(({ events }) => events)).toStrictEqual([1]);
      expect(sending.environments).toContain(IOS_LATE_CRASH_ENVIRONMENT);
      // The picker lists the release that crashed, which no resource has, whatever the filter.
      expect(sending.releases).toStrictEqual([
        { key: '8.5.0', count: 2 },
        { key: IOS_CRASHED_RELEASE, count: 1 },
      ]);
    }
  );

  apiTest(
    'computes the fingerprints an ingest-time fingerprint must match, and prefers a stored one',
    async ({ apiClient }) => {
      const { crashGroups } = await getGroups(apiClient, CRASH_APPS.fingerprints);

      // One crash per case, so each fingerprint has as many crashes as the cases that share it:
      // both crashes of a pair grouped, none dropped.
      const casesPerFingerprint = countBy(Object.values(EXPECTED_CRASH_FINGERPRINTS));
      expect(
        Object.fromEntries(crashGroups.map(({ fingerprint, events }) => [fingerprint, events]))
      ).toStrictEqual(casesPerFingerprint);
      // Every case is on the app's only release, so each group is new unless it is of iOS reports,
      // told apart in Elasticsearch as `isIosReportOf` tells them apart here.
      const iosFingerprints = new Set(
        (Object.keys(CRASH_FINGERPRINT_CASES) as Array<keyof typeof CRASH_FINGERPRINT_CASES>)
          .filter((name) => isIosReportOf(CRASH_FINGERPRINT_CASES[name]))
          .map((name) => EXPECTED_CRASH_FINGERPRINTS[name])
      );
      expect(
        Object.fromEntries(
          crashGroups.map(({ fingerprint, newInRelease }) => [fingerprint, newInRelease])
        )
      ).toStrictEqual(
        Object.fromEntries(
          Object.keys(casesPerFingerprint).map((fingerprint) => [
            fingerprint,
            iosFingerprints.has(fingerprint) ? null : '1.0.0',
          ])
        )
      );
    }
  );

  apiTest(
    "answers a group's latest crash, its breakdowns and its session before the crash",
    async ({ apiClient }) => {
      const [npe] = (await getGroups(apiClient, CRASH_APPS.android)).crashGroups;

      const detail = await getDetail(apiClient, CRASH_APPS.android, npe.fingerprint);

      expect(detail.latestCrash).toMatchObject({
        time: '2021-01-18T12:40:00.000Z',
        type: 'java.lang.NullPointerException',
        release: '4.2.0',
        sessionId: NPE_LATEST_SESSION,
      });
      expect(detail.latestCrash?.stacktrace).toContain('MainActivity.onResume(MainActivity.kt:88)');
      expect(detail.releases).toStrictEqual({ top: [{ key: '4.2.0', count: 3 }], other: 0 });
      // Its session's POST was sent three times, once with the same document id in another index,
      // and is listed once; the GET in another trace reuses its span id, and is listed too.
      expect(detail.osVersions).toStrictEqual({
        top: [
          { key: '15', count: 2 },
          { key: '14', count: 1 },
        ],
        other: 0,
      });
      expect(detail.deviceModels.top.map(({ key }) => key)).toStrictEqual(['Pixel 8', 'SM-S911B']);
      // Oldest first, never the tap after the crash, nor another session's tap just before it.
      expect(
        detail.beforeCrash.map(({ kind, name, page, statusCode }) => ({
          kind,
          name,
          page,
          statusCode,
        }))
      ).toStrictEqual([
        { kind: 'screen', name: 'Map', page: 'Map', statusCode: null },
        { kind: 'request', name: 'POST', page: 'Map', statusCode: 503 },
        { kind: 'request', name: 'GET', page: 'Map', statusCode: 200 },
        { kind: 'tap', name: 'Start recording', page: 'Map', statusCode: null },
      ]);
      expect(detail.beforeCrash[1]).toMatchObject({
        detail: 'https://api.example.com/tracks?id=7',
        durationMs: 420,
      });
    }
  );

  apiTest(
    "finds an iOS session's events whatever the case of its id, which EDOT iOS writes in uppercase",
    async ({ apiClient }) => {
      const [group] = (await getGroups(apiClient, CRASH_APPS.ios)).crashGroups;

      const detail = await getDetail(apiClient, CRASH_APPS.ios, group.fingerprint);

      // The crash's id is uppercase; the earlier screen's is lowercase. The OSLog fault is listed
      // by its text, as it has no severity number; the info log isn't.
      expect(detail.latestCrash?.sessionId).toBe('CRASH-IOS-SESSION-2');
      expect(detail.beforeCrash.map(({ kind, name }) => ({ kind, name }))).toStrictEqual([
        { kind: 'screen', name: 'Accounts - view appearing' },
        { kind: 'log', name: 'FAULT' },
        { kind: 'screen', name: 'Transfer - view appearing' },
      ]);
    }
  );

  apiTest("doesn't group ANRs nor hangs as crashes", async ({ apiClient }) => {
    // ERROR logs with an exception and `elastic.error.kind`, but no crash event
    const { crashGroups } = await getGroups(apiClient, MOBILE_APPS.freezesMobile);

    expect(crashGroups).toStrictEqual([]);
  });

  apiTest(
    "groups the ANRs and hangs when asked, with their pickers, and reads a group's latest freeze with its duration, threshold and fatal",
    async ({ apiClient }) => {
      const { crashGroups, osNames, environments } = await getGroups(
        apiClient,
        MOBILE_APPS.freezesMobile,
        { kind: 'freezes' }
      );

      // The handled exception of the same app is no freeze
      expect(crashGroups.map(({ type, users, events }) => ({ type, users, events }))).toStrictEqual(
        [
          { type: 'ApplicationNotResponding', users: 3, events: 3 },
          { type: 'AppHang', users: 1, events: 1 },
        ]
      );
      expect(osNames.map(({ key }) => key).sort()).toStrictEqual(['Android', 'iOS']);
      expect(environments).toContain(FREEZE_ENVIRONMENT);

      const detail = await getDetail(
        apiClient,
        MOBILE_APPS.freezesMobile,
        crashGroups[0].fingerprint,
        { kind: 'freezes' }
      );
      expect(detail.latestCrash).toMatchObject({
        time: LATER_TIMESTAMP,
        type: 'ApplicationNotResponding',
        sessionId: LATEST_ANR.sessionId,
        durationMs: LATEST_ANR.durationMs,
        thresholdMs: LATEST_ANR.thresholdMs,
        fatal: true,
      });
    }
  );

  apiTest('answers 400 for a kind other than crashes or freezes', async ({ apiClient }) => {
    const response = await apiClient.get(
      mobileCrashGroupsPath(MOBILE_APPS.freezesMobile, { kind: 'errors' }),
      { headers, responseType: 'json' }
    );

    expect(response).toHaveStatusCode(400);
  });

  apiTest('has no latest crash for a fingerprint without crashes', async ({ apiClient }) => {
    const detail = await getDetail(apiClient, CRASH_APPS.android, 'no-such-group');

    expect(detail.latestCrash).toBeNull();
    expect(detail.beforeCrash).toStrictEqual([]);
  });

  apiTest(
    'has no latest crash for a group the release filter leaves out',
    async ({ apiClient }) => {
      const [npe] = (await getGroups(apiClient, CRASH_APPS.android)).crashGroups;

      // The NPE only crashed on 4.2.0.
      const detail = await getDetail(apiClient, CRASH_APPS.android, npe.fingerprint, {
        filters: mobileFilters({ release: ['4.1.0'] }),
      });

      expect(detail.latestCrash).toBeNull();
      expect(detail.releases).toStrictEqual({ top: [], other: 0 });
      expect(detail.beforeCrash).toStrictEqual([]);
    }
  );

  apiTest('rejects a fingerprint longer than any', async ({ apiClient }) => {
    const response = await apiClient.get(
      mobileCrashGroupsPath(CRASH_APPS.android, { fingerprint: 'a'.repeat(257) }),
      { headers, responseType: 'json' }
    );

    expect(response).toHaveStatusCode(400);
  });

  apiTest(
    'counts every crash the top values leave out as Other, those without a value too',
    async ({ apiClient }) => {
      const [group] = (await getGroups(apiClient, CRASH_APPS.breakdowns)).crashGroups;

      const detail = await getDetail(apiClient, CRASH_APPS.breakdowns, group.fingerprint);

      // 7 device models with a crash each, and 2 crashes without one, which rank first: still 5
      // models, then 2 more models and the 2 crashes without one as Other.
      expect(detail.deviceModels).toStrictEqual({
        top: BREAKDOWN_DEVICE_MODELS.slice(0, 5).map((key) => ({ key, count: 1 })),
        other: 4,
      });
    }
  );
});
