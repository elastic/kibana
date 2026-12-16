/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { DETECTION_SIGNAL_SOURCE } from '../../../../common/constants';
import type { TriageReplayResponse } from '../../../../common/triage_replay';
import {
  apiTest,
  COMMON_HEADERS,
  JUDGE_CASE_REPLAY_PATH,
  NIGHTSHIFT_READ_ROLE,
  setNightshiftEnabled,
} from '../fixtures';

const SIGNAL_TIME = Date.parse('2026-12-08T12:00:00.000Z');

/** A breached signal in the stored shape, for a triage replay body. */
const triageSignal = ({ title, minutesAgo }: { title: string; minutesAgo: number }) => ({
  scheduled_timestamp: new Date(SIGNAL_TIME).toISOString(),
  group_hash: `hash-${title}`,
  status: 'breached',
  source: DETECTION_SIGNAL_SOURCE,
  type: 'signal',
  space_id: 'default',
  data: {
    strategy: 'known_failures',
    strategy_version: 1,
    fingerprint: title,
    source_id: 'scout-source',
    entity: { type: 'service', name: title },
    bucket_start: SIGNAL_TIME - (minutesAgo + 1) * 60_000,
    bucket_end: SIGNAL_TIME - minutesAgo * 60_000,
    value: 5,
    unit: 'count',
    title: `${title} errors`,
    description: `${title} logged errors.`,
    importance: 50,
    evidence_esql: 'FROM logs* | LIMIT 1',
    role: 'primary',
    compare_with_normal: false,
    details: {},
  },
});

// A replay of stored signals needs a stored signal and is checked by hand on a dev stack; this
// covers the route's contract, and the triage body with the stub, which needs no model.
apiTest.describe(
  'POST /internal/nightshift/detection/_judge_case_replay',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let cookieHeader: Record<string, string>;

    apiTest.beforeAll(async ({ samlAuth, apiServices, config }) => {
      // The engine answers 404 while nightshift.enabled is off; overrides only work locally.
      if (!config.isCloud) {
        await setNightshiftEnabled(apiServices, true);
      }
      ({ cookieHeader } = await samlAuth.asInteractiveUser('admin'));
    });

    apiTest.afterAll(async ({ apiServices, config }) => {
      if (!config.isCloud) {
        await setNightshiftEnabled(apiServices, null);
      }
    });

    apiTest('answers with a cases array on a space without signals', async ({ apiClient }) => {
      const response = await apiClient.post(JUDGE_CASE_REPLAY_PATH, {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      expect(Array.isArray(response.body.cases)).toBe(true);
    });

    apiTest(
      'replays the signals in a triage body with the stub and opens an event per signal',
      async ({ apiClient }) => {
        const response = await apiClient.post<TriageReplayResponse>(JUDGE_CASE_REPLAY_PATH, {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
          body: {
            triage: {
              signals: [
                triageSignal({ title: 'checkout', minutesAgo: 5 }),
                triageSignal({ title: 'payments', minutesAgo: 0 }),
              ],
            },
          },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(200);
        const { runner, events, unscored, counts } = response.body.triage;
        expect(runner).toBe('stub');
        expect(events.map(({ severity }) => severity)).toStrictEqual(['medium', 'medium']);
        expect(unscored).toStrictEqual([]);
        expect(counts).toMatchObject({ signals: 2, runner_calls: 2, events: 2 });
      }
    );

    apiTest(
      'refuses a triage body with a signal that is not a detection signal',
      async ({ apiClient }) => {
        const response = await apiClient.post(JUDGE_CASE_REPLAY_PATH, {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
          body: { triage: { signals: [{ group_hash: 'not-a-signal' }] } },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(400);
      }
    );

    apiTest('refuses a user without Nightshift manage', async ({ apiClient, samlAuth }) => {
      const { cookieHeader: readOnlyCookie } =
        await samlAuth.asInteractiveUser(NIGHTSHIFT_READ_ROLE);

      const response = await apiClient.post(JUDGE_CASE_REPLAY_PATH, {
        headers: { ...COMMON_HEADERS, ...readOnlyCookie },
        body: { triage: { signals: [triageSignal({ title: 'checkout', minutesAgo: 0 })] } },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(403);
    });
  }
);
