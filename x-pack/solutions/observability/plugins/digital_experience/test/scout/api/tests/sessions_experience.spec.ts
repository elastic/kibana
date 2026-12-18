/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { EXPERIENCE_RATINGS } from '../../../../common/experience_rating';
import type { SessionListResponse } from '../../../../common/sessions';
import {
  deleteOwnedSessions,
  ingestOwnedSessionsWith,
  setUpOwnedSessions,
  type OwnedSessions,
  type OwnedSessionsSetup,
} from '../../common/fixtures/sessions_data';
import { testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';

const { COMMON_HEADERS } = testData;

/** An application no other suite uses, so its sessions are exactly the ones below. */
const APP = 'dx-sessions-experience';

/** Sessions this suite owns and deletes, leaving any other suite's sessions setup in place. */
const OWNED: OwnedSessions = { idPrefix: 'dx-experience', environment: 'dx-experience', count: 3 };
const [FRUSTRATED, TOLERATING, GOOD] = ['dx-experience-0', 'dx-experience-1', 'dx-experience-2'];

const MINUTE_MS = 60_000;

const SESSIONS_PATH = `internal/digital_experience/applications/${APP}/sessions`;

const loadTime = (loadTimeMs: number) => ({
  p75: loadTimeMs,
  count: 1,
  histogram: { values: [loadTimeMs], counts: [1] },
});

/** No signal that rates a session on its own: good vitals, no error, click or failed request. */
const NO_SIGNALS = {
  js_error_count: 0,
  rage_click_count: 0,
  dead_click_count: 0,
  http_failed_request_count: 0,
  web_vitals: { lcp: 1800, cls: 0.05 },
};

/**
 * Three sessions at the default T of 3 s: a page load of 1 s with a JS error (frustrated), one of
 * 4 s (tolerating) and one of 1 s (good). The rating is read from the summaries at query time.
 */
const SUMMARIES = [
  { ...NO_SIGNALS, js_error_count: 1, load_time: loadTime(1000) },
  { ...NO_SIGNALS, load_time: loadTime(4000) },
  { ...NO_SIGNALS, load_time: loadTime(1000) },
];

/** The list's query from 10 minutes before the sessions to now, for one rating or all. */
const listQuery = (sessionsStartMs: number, experience: string | undefined): URLSearchParams =>
  new URLSearchParams({
    start: new Date(sessionsStartMs - 10 * MINUTE_MS).toISOString(),
    end: new Date().toISOString(),
    ...(experience ? { experience } : {}),
  });

apiTest.describe(
  'Digital Experience sessions API by experience rating',
  { tag: DIGITAL_EXPERIENCE_TAGS },
  () => {
    let sessionsStartMs: number;
    let adminHeaders: Record<string, string>;
    let setup: OwnedSessionsSetup | undefined;

    apiTest.beforeAll(async ({ apiServices, esClient, kbnClient, samlAuth }) => {
      await apiServices.core.settings(FLAG_ON_OVERRIDE);
      adminHeaders = {
        ...COMMON_HEADERS,
        ...(await samlAuth.asInteractiveUser('admin')).cookieHeader,
      };
      setup = await setUpOwnedSessions(esClient, kbnClient);
      sessionsStartMs = await ingestOwnedSessionsWith(esClient, OWNED, APP, SUMMARIES);
    });

    apiTest.afterAll(async ({ apiServices, esClient, kbnClient }) => {
      await deleteOwnedSessions(esClient, kbnClient, OWNED, setup);
      await apiServices.core.settings(FLAG_RESET_OVERRIDE);
    });

    apiTest('rates the sessions and lists them by rating', async ({ apiClient }) => {
      const list = (experience?: string) =>
        apiClient.get(`${SESSIONS_PATH}?${listQuery(sessionsStartMs, experience)}`, {
          headers: adminHeaders,
          responseType: 'json',
        });

      const unfiltered = await list();
      expect(unfiltered).toHaveStatusCode(200);
      const all = unfiltered.body as SessionListResponse;

      await apiTest.step('rates every session', async () => {
        const ratings = Object.fromEntries(
          all.sessions.map(({ sessionId, experience }) => [sessionId, experience])
        );
        expect(ratings).toStrictEqual({
          [FRUSTRATED]: 'frustrated',
          [TOLERATING]: 'tolerating',
          [GOOD]: 'good',
        });
      });

      await apiTest.step('lists only the sessions of the rating asked for', async () => {
        for (const experience of EXPERIENCE_RATINGS) {
          const response = await list(experience);
          expect(response).toHaveStatusCode(200);
          const { sessions, total, kpis } = response.body as SessionListResponse;
          expect(sessions.map(({ sessionId }) => sessionId)).toStrictEqual([
            { frustrated: FRUSTRATED, tolerating: TOLERATING, good: GOOD }[experience],
          ]);
          expect(total).toBe(1);
          expect(kpis.totalSessions).toBe(1);
        }
      });

      await apiTest.step('rejects an unknown rating', async () => {
        expect(await list('bad')).toHaveStatusCode(400);
      });
    });
  }
);
