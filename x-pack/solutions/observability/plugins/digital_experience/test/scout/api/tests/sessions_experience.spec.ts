/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, type EsClient } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { BROWSER_SDK_LANGUAGE } from '../../../../common/otel_data';
import { EXPERIENCE_RATINGS } from '../../../../common/experience_rating';
import { SESSIONS_INDEX_PATTERN, type SessionListResponse } from '../../../../common/sessions';
import { deleteSessionsData, runSessionsTask } from '../../common/fixtures/sessions_data';
import { testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';

const { COMMON_HEADERS, SESSIONS_ENABLE_PATH } = testData;

const LOGS_INDEX = 'logs-generic.otel-default';

/** An application no other suite uses, so its sessions are exactly the events below. */
const APP = 'dx-sessions-experience';
const [FRUSTRATED, TOLERATING, GOOD] = [
  'dx-experience-frustrated',
  'dx-experience-tolerating',
  'dx-experience-good',
];

const MINUTE_MS = 60_000;
const SUMMARIZE_TIMEOUT_MS = 90_000;
const POLL_MS = 2_000;
const TEST_TIMEOUT_MS = 3 * SUMMARIZE_TIMEOUT_MS;

const SESSIONS_PATH = `internal/digital_experience/applications/${APP}/sessions`;

/**
 * Three sessions at the default T of 3 s: a page load of 1 s with a JS error (frustrated), one of
 * 4 s (tolerating) and one of 1 s (good).
 */
const buildEvents = (baseMs: number) => {
  const log = (offsetMs: number, sessionId: string, eventName: string, attributes = {}) => ({
    '@timestamp': new Date(baseMs + offsetMs).toISOString(),
    event_name: eventName,
    resource: {
      attributes: { 'service.name': APP, 'telemetry.sdk.language': BROWSER_SDK_LANGUAGE },
    },
    attributes: { 'session.id': sessionId, ...attributes },
  });
  const pageLoad = (offsetMs: number, sessionId: string, loadTimeMs: number) =>
    log(offsetMs, sessionId, 'browser.navigation_timing', {
      'url.full': `https://${APP}.example.com/`,
      'browser.navigation_timing.load_event_end': loadTimeMs,
    });

  return [
    pageLoad(0, FRUSTRATED, 1000),
    log(10_000, FRUSTRATED, 'exception', {
      'exception.type': 'TypeError',
      'exception.message': 'x is undefined',
    }),
    pageLoad(MINUTE_MS, TOLERATING, 4000),
    pageLoad(2 * MINUTE_MS, GOOD, 1000),
  ];
};

const deleteEvents = (esClient: EsClient) =>
  esClient.deleteByQuery({
    index: LOGS_INDEX,
    query: { term: { 'resource.attributes.service.name': APP } },
    refresh: true,
    ignore_unavailable: true,
  });

apiTest.describe(
  'Digital Experience sessions API by experience rating',
  { tag: DIGITAL_EXPERIENCE_TAGS },
  () => {
    let eventsStartMs: number;
    let adminHeaders: Record<string, string>;

    apiTest.beforeAll(async ({ apiServices, esClient, kbnClient, samlAuth }) => {
      await apiServices.core.settings(FLAG_ON_OVERRIDE);
      await deleteSessionsData(esClient, kbnClient);
      await deleteEvents(esClient);
      adminHeaders = {
        ...COMMON_HEADERS,
        ...(await samlAuth.asInteractiveUser('admin')).cookieHeader,
      };

      // Far enough back for the summaries task's sync delay.
      eventsStartMs = Date.now() - 30 * MINUTE_MS;
      const { errors, items } = await esClient.bulk({
        refresh: 'wait_for',
        operations: buildEvents(eventsStartMs).flatMap((document) => [
          { create: { _index: LOGS_INDEX } },
          document,
        ]),
      });
      if (errors) {
        throw new Error(`Could not ingest the events: ${JSON.stringify(items)}`);
      }
    });

    apiTest.afterAll(async ({ apiServices, esClient, kbnClient }) => {
      await apiServices.core.settings(FLAG_RESET_OVERRIDE);
      await deleteSessionsData(esClient, kbnClient);
      await deleteEvents(esClient);
    });

    // One test, as the stages build on each other: the sessions are set up and summarized once.
    apiTest(
      'rates the sessions and lists them by rating',
      async ({ apiClient, esClient, kbnClient }) => {
        apiTest.setTimeout(TEST_TIMEOUT_MS);

        const list = async (experience?: string) => {
          const query = new URLSearchParams({
            start: new Date(eventsStartMs - 10 * MINUTE_MS).toISOString(),
            end: new Date().toISOString(),
            ...(experience ? { experience } : {}),
          });
          return apiClient.get(`${SESSIONS_PATH}?${query}`, {
            headers: adminHeaders,
            responseType: 'json',
          });
        };

        await apiTest.step('summarizes the sessions', async () => {
          const enable = await apiClient.post(SESSIONS_ENABLE_PATH, {
            headers: adminHeaders,
            responseType: 'json',
          });
          expect(enable).toHaveStatusCode(200);
          await expect
            .poll(
              async () => {
                await runSessionsTask(kbnClient);
                const { count } = await esClient.count({
                  index: SESSIONS_INDEX_PATTERN,
                  query: { term: { 'service.name': APP } },
                  ignore_unavailable: true,
                });
                return count;
              },
              { timeout: SUMMARIZE_TIMEOUT_MS, intervals: [POLL_MS] }
            )
            .toBe(3);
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
          const frustrated = await list('frustrated');
          expect(frustrated).toHaveStatusCode(200);
          const body = frustrated.body as SessionListResponse;
          expect(body.sessions.length).toBeGreaterThan(0);
          expect(body.sessions.every(({ experience }) => experience === 'frustrated')).toBe(true);
          expect(body.total).toBeLessThanOrEqual(all.total);
          expect(body.kpis.totalSessions).toBe(body.total);

          for (const experience of EXPERIENCE_RATINGS) {
            const response = await list(experience);
            const { sessions, total } = response.body as SessionListResponse;
            expect(sessions.map(({ sessionId }) => sessionId)).toStrictEqual([
              { frustrated: FRUSTRATED, tolerating: TOLERATING, good: GOOD }[experience],
            ]);
            expect(total).toBe(1);
          }
        });

        await apiTest.step('rejects an unknown rating', async () => {
          expect(await list('bad')).toHaveStatusCode(400);
        });
      }
    );
  }
);
