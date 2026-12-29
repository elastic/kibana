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
  MobileCrashGroupDetailResponse,
  MobileCrashGroupsResponse,
} from '../../../../common/types/mobile';
import { CRASH_APPS } from '../../common/fixtures/mobile_crash_data';
import {
  deleteMobileSummariesFixture,
  getMobileSummariesSetup,
  indexMobileSummariesFixture,
  type MobileSummariesSetup,
  SUMMARIES_APP,
} from '../../common/fixtures/mobile_data';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';
import { testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';

const {
  APM_ONLY_ROLE,
  COMMON_HEADERS,
  DIGITAL_EXPERIENCE_ONLY_ROLE,
  createRole,
  mobileCrashGroupsPath,
} = testData;

const readOnly = (names: string[]) => ({
  ...createRole({ digital_experience: ['read'], apm: ['read'] }),
  elasticsearch: { cluster: [], indices: [{ names, privileges: ['read'] }] },
});

/** Both Kibana privileges, both summaries and the OTel logs, where crashes are, but not the traces. */
const NO_OTEL_TRACES_ROLE = readOnly([
  MOBILE_SESSIONS_INDEX_PATTERN,
  MOBILE_CRASH_GROUPS_INDEX_PATTERN,
  'logs-*.otel-*',
]);

/** Both Kibana privileges and the OTel traces, but neither summaries nor the logs. */
const OTEL_TRACES_ONLY_ROLE = readOnly(['traces-*.otel-*']);

/** Both Kibana privileges and the session summaries, but not the crash group summaries. */
const SESSION_SUMMARIES_ONLY_ROLE = readOnly([MOBILE_SESSIONS_INDEX_PATTERN]);

/** Both Kibana privileges and both summaries, but not the OTel logs, where crash messages are. */
const SUMMARIES_ONLY_ROLE = readOnly([
  MOBILE_SESSIONS_INDEX_PATTERN,
  MOBILE_CRASH_GROUPS_INDEX_PATTERN,
]);

/** Both Kibana privileges and the crash group summaries, but not the session summaries. */
const CRASH_GROUP_SUMMARIES_ONLY_ROLE = readOnly([MOBILE_CRASH_GROUPS_INDEX_PATTERN]);

/** The crash list's options of every mobile filter, without a crash group to list them from. */
const NO_FILTER_OPTIONS = {
  release: [],
  os: [],
  osVersion: [],
  device: [],
  network: [],
  country: [],
  screen: [],
};

const DAY_MS = 24 * 60 * 60 * 1000;
const SUMMARIZE_TEST_TIMEOUT_MS = 240_000;

/** The seeded NullPointerException's group, whatever else the list has or its order. */
const npeFingerprint = ({ crashGroups }: MobileCrashGroupsResponse): string => {
  const npe = crashGroups.find(({ type }) => type === 'java.lang.NullPointerException');
  expect(npe).toBeDefined();
  return npe?.fingerprint ?? '';
};

apiTest.describe(
  'Digital Experience mobile crashes API authorization',
  { tag: DIGITAL_EXPERIENCE_TAGS },
  () => {
    let summariesSetup: MobileSummariesSetup | undefined;

    apiTest.beforeAll(async ({ apiServices, esClient, kbnClient }) => {
      apiTest.setTimeout(SUMMARIZE_TEST_TIMEOUT_MS);
      await apiServices.core.settings(FLAG_ON_OVERRIDE);
      summariesSetup = await getMobileSummariesSetup(kbnClient);
      await indexMobileSummariesFixture(esClient, kbnClient);
    });

    apiTest.afterAll(async ({ apiServices, esClient, kbnClient }) => {
      await apiServices.core.settings(FLAG_RESET_OVERRIDE);
      await deleteMobileSummariesFixture(esClient, kbnClient, summariesSetup);
    });

    // The detail returns stack traces and session events: both routes need both privileges.
    for (const [privilege, role] of [
      ['read_digital_experience', APM_ONLY_ROLE],
      ['apm', DIGITAL_EXPERIENCE_ONLY_ROLE],
    ] as const) {
      apiTest(
        `answers 403 to the crash routes naming the ${privilege} privilege, without it`,
        async ({ apiClient, samlAuth }) => {
          const { cookieHeader } = await samlAuth.asInteractiveUser(role);
          const paths = [
            mobileCrashGroupsPath(CRASH_APPS.android),
            mobileCrashGroupsPath(CRASH_APPS.android, { fingerprint: 'any-group' }),
          ];

          for (const path of paths) {
            const response = await apiClient.get(path, {
              headers: { ...COMMON_HEADERS, ...cookieHeader },
              responseType: 'json',
            });
            expect(response).toHaveStatusCode(403);
            // Kibana's own check, before the route reads any data, rather than an Elasticsearch
            // access denial, which would be a 403 too
            expect((response.body as { message: string }).message).toContain(
              `is unauthorized for user, this action is granted by the Kibana privileges [${privilege}]`
            );
          }
        }
      );
    }

    const lastDay = (query: Record<string, string> = {}) =>
      mobileCrashGroupsPath(SUMMARIES_APP, {
        start: new Date(Date.now() - DAY_MS).toISOString(),
        end: new Date().toISOString(),
        ...query,
      });

    const getGroups = async (
      apiClient: ApiClientFixture,
      cookieHeader: Record<string, string>
    ): Promise<MobileCrashGroupsResponse> => {
      const response = await apiClient.get(lastDay(), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body as MobileCrashGroupsResponse;
    };

    apiTest(
      "lists no crash group of a user who can't read the crash group summaries, as partial",
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(SESSION_SUMMARIES_ONLY_ROLE);

        const response = await getGroups(apiClient, cookieHeader);

        // Elasticsearch skips the index the user can't read, so the response says it is missing.
        expect(response).toStrictEqual({
          crashGroups: [],
          filterOptions: NO_FILTER_OPTIONS,
          environments: [],
          isPartial: true,
        });
      }
    );

    apiTest(
      "lists the crash groups of a user who can't read the session summaries, as partial, none new",
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(CRASH_GROUP_SUMMARIES_ONLY_ROLE);

        const { crashGroups, isPartial } = await getGroups(apiClient, cookieHeader);

        // The newest release, which marks groups new, is in the session summaries.
        expect(isPartial).toBe(true);
        expect(crashGroups).toHaveLength(3);
        expect(crashGroups.every(({ newInRelease }) => newInRelease === null)).toBe(true);
      }
    );

    apiTest(
      'lists the crash groups of a user who can read both summaries',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const { crashGroups, isPartial } = await getGroups(apiClient, cookieHeader);

        expect(isPartial).toBe(false);
        expect(crashGroups).toHaveLength(3);
        expect(crashGroups.some(({ message }) => message !== null)).toBe(true);
      }
    );

    apiTest(
      "lists the crash groups without their messages or frames to a user who can't read the logs",
      async ({ apiClient, esClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(SUMMARIES_ONLY_ROLE);

        const { crashGroups, isPartial } = await getGroups(apiClient, cookieHeader);

        // The summaries grant gives no application text: it stays in the logs, under their access.
        expect(isPartial).toBe(true);
        expect(crashGroups).toHaveLength(3);
        expect(
          crashGroups.every(({ message, topFrame }) => message === null && topFrame === null)
        ).toBe(true);
        const { hits } = await esClient.search<Record<string, unknown>>({
          index: MOBILE_CRASH_GROUPS_INDEX_PATTERN,
          size: 100,
        });
        expect(hits.hits.length).toBeGreaterThan(0);
        hits.hits.forEach(({ _source = {} }) => {
          expect('message' in _source).toBe(false);
          expect('top_frame' in _source).toBe(false);
        });
      }
    );

    const getDetail = async (
      apiClient: ApiClientFixture,
      cookieHeader: Record<string, string>,
      fingerprint: string
    ): Promise<MobileCrashGroupDetailResponse> => {
      const response = await apiClient.get(lastDay({ fingerprint }), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body as MobileCrashGroupDetailResponse;
    };

    const spansOf = ({ beforeCrash }: MobileCrashGroupDetailResponse) =>
      beforeCrash.filter(({ kind }) => kind === 'request' || kind === 'screen');

    apiTest(
      "answers a group's detail to a user who can't read the traces, without the session's spans",
      async ({ apiClient, samlAuth }) => {
        const viewer = await samlAuth.asInteractiveUser('viewer');
        const fingerprint = npeFingerprint(await getGroups(apiClient, viewer.cookieHeader));
        const { cookieHeader } = await samlAuth.asInteractiveUser(NO_OTEL_TRACES_ROLE);

        const full = await getDetail(apiClient, viewer.cookieHeader, fingerprint);
        const withoutTraces = await getDetail(apiClient, cookieHeader, fingerprint);

        // The session's request span, which only a user who reads the traces gets.
        expect(full.isPartial).toBe(false);
        expect(spansOf(full).map(({ kind }) => kind)).toStrictEqual(['request']);
        // The crash is a log record; the span is missing, and the response says so.
        expect(withoutTraces.isPartial).toBe(true);
        expect(withoutTraces.latestCrash).toMatchObject({ type: 'java.lang.NullPointerException' });
        expect(spansOf(withoutTraces)).toStrictEqual([]);
      }
    );

    apiTest(
      "answers no crash to a user who can't read the summaries nor the logs",
      async ({ apiClient, samlAuth }) => {
        const viewer = await samlAuth.asInteractiveUser('viewer');
        const fingerprint = npeFingerprint(await getGroups(apiClient, viewer.cookieHeader));
        const { cookieHeader } = await samlAuth.asInteractiveUser(OTEL_TRACES_ONLY_ROLE);
        const headers = { ...COMMON_HEADERS, ...cookieHeader };

        const list = await apiClient.get(lastDay(), { headers, responseType: 'json' });
        const detail = await apiClient.get(lastDay({ fingerprint }), {
          headers,
          responseType: 'json',
        });

        expect(list).toHaveStatusCode(200);
        expect(list.body).toStrictEqual({
          crashGroups: [],
          filterOptions: NO_FILTER_OPTIONS,
          environments: [],
          isPartial: true,
        });
        expect(detail).toHaveStatusCode(200);
        expect(detail.body).toMatchObject({ latestCrash: null, beforeCrash: [], isPartial: true });
      }
    );
  }
);
