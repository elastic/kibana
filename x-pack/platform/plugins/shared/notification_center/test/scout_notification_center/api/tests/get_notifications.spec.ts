/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest } from '../fixtures';
import {
  createHelpers,
  daysAgo,
  makeDoc,
  seedNotifications,
  clearNotifications,
} from '../fixtures/helpers';

// A suite-private namespace keeps these docs from colliding with anything else in the
// shared data stream, and lets the namespace filter scope every assertion to seeded data.
const NAMESPACE = 'nc_api_get_test';

// Boundary instants sit a few days back, inside the retention window, so the daily cleanup cannot
// remove them mid-run. Everything derives from this one base so the request bounds line up.
const HOUR_MS = 60 * 60 * 1000;
const BASE_MS = Date.parse(daysAgo(2));
const at = (offsetMs: number) => new Date(BASE_MS + offsetMs).toISOString();
const WINDOW_START = at(0);
const WINDOW_END = at(HOUR_MS);
const WINDOW_AFTER = at(2 * HOUR_MS);
const JUST_AFTER_START = at(1);

const ids = (body: { items: Array<{ notification_id: string }> }) =>
  body.items.map((item) => item.notification_id);

apiTest.describe(
  'Notification Center - GET notifications',
  { tag: [...tags.stateful.classic] },
  () => {
    let cookieHeader: Record<string, string>;
    const h = createHelpers(() => cookieHeader);

    apiTest.beforeAll(async ({ samlAuth, systemEsClient }) => {
      ({ cookieHeader } = await samlAuth.asInteractiveUser('admin'));
      await seedNotifications(systemEsClient, [
        makeDoc('get-info', { namespace: NAMESPACE, severity: 'info' }),
        makeDoc('get-warning', { namespace: NAMESPACE, severity: 'warning' }),
        makeDoc('get-error', { namespace: NAMESPACE, severity: 'error' }),
        // Same id twice: the newest doc must be the one surfaced after collapse.
        makeDoc('get-dup', { namespace: NAMESPACE, title: 'dup v1', '@timestamp': daysAgo(3) }),
        makeDoc('get-dup', { namespace: NAMESPACE, title: 'dup v2', '@timestamp': daysAgo(1) }),
        // Fixed instants so the time window can include its endpoints and exclude what falls outside.
        makeDoc('get-window-start', {
          namespace: NAMESPACE,
          '@timestamp': WINDOW_START,
        }),
        makeDoc('get-window-end', {
          namespace: NAMESPACE,
          type: 'mention',
          '@timestamp': WINDOW_END,
        }),
        makeDoc('get-window-after', {
          namespace: NAMESPACE,
          '@timestamp': WINDOW_AFTER,
        }),
      ]);
    });

    apiTest.afterAll(async ({ systemEsClient }) => {
      await clearNotifications(systemEsClient, NAMESPACE);
    });

    apiTest('returns the { items, truncated } contract', async ({ apiClient }) => {
      const response = await h.getNotifications(apiClient);
      expect(response).toHaveStatusCode(200);
      expect(Array.isArray(response.body.items)).toBe(true);
      expect(typeof response.body.truncated).toBe('boolean');
    });

    apiTest(
      'surfaces seeded notifications, collapsed to the newest doc per id',
      async ({ apiClient }) => {
        const response = await h.getNotifications(apiClient, { namespace: NAMESPACE });
        expect(response).toHaveStatusCode(200);
        expect(ids(response.body).sort()).toStrictEqual([
          'get-dup',
          'get-error',
          'get-info',
          'get-warning',
          'get-window-after',
          'get-window-end',
          'get-window-start',
        ]);
        const dup = response.body.items.find(
          (item: { notification_id: string }) => item.notification_id === 'get-dup'
        );
        expect(dup.title).toBe('dup v2');
        expect(response.body.truncated).toBe(false);
      }
    );

    apiTest('returns severity on each item for consumers to facet on', async ({ apiClient }) => {
      const response = await h.getNotifications(apiClient, { namespace: NAMESPACE });
      expect(response).toHaveStatusCode(200);

      const bySeverity = response.body.items
        .filter((item: { severity: string }) => item.severity === 'warning')
        .map((item: { notification_id: string }) => item.notification_id);
      expect(bySeverity).toStrictEqual(['get-warning']);
    });

    apiTest('filters by type', async ({ apiClient }) => {
      const response = await h.getNotifications(apiClient, {
        namespace: NAMESPACE,
        type: 'mention',
      });
      expect(response).toHaveStatusCode(200);
      expect(ids(response.body)).toStrictEqual(['get-window-end']);
    });

    apiTest('includes both ends of a from/to window', async ({ apiClient }) => {
      const response = await h.getNotifications(apiClient, {
        namespace: NAMESPACE,
        from: WINDOW_START,
        to: WINDOW_END,
      });
      expect(response).toHaveStatusCode(200);
      expect(ids(response.body).sort()).toStrictEqual(['get-window-end', 'get-window-start']);
    });

    apiTest('excludes a doc one millisecond before from', async ({ apiClient }) => {
      const response = await h.getNotifications(apiClient, {
        namespace: NAMESPACE,
        from: JUST_AFTER_START,
        to: WINDOW_END,
      });
      expect(response).toHaveStatusCode(200);
      expect(ids(response.body)).toStrictEqual(['get-window-end']);
    });

    apiTest('rejects an unknown query parameter', async ({ apiClient }) => {
      const response = await h.getNotifications(apiClient, { unexpected: 'value' });
      expect(response).toHaveStatusCode(400);
    });

    apiTest('rejects an empty namespace', async ({ apiClient }) => {
      expect(await h.getNotifications(apiClient, { namespace: '' })).toHaveStatusCode(400);
    });

    apiTest('rejects a namespace past the 64-char bound', async ({ apiClient }) => {
      expect(await h.getNotifications(apiClient, { namespace: 'n'.repeat(65) })).toHaveStatusCode(
        400
      );
    });

    apiTest('rejects an empty type', async ({ apiClient }) => {
      expect(await h.getNotifications(apiClient, { type: '' })).toHaveStatusCode(400);
    });

    apiTest('rejects a type past the 64-char bound', async ({ apiClient }) => {
      expect(await h.getNotifications(apiClient, { type: 't'.repeat(65) })).toHaveStatusCode(400);
    });

    apiTest('rejects a from value that is not a timestamp', async ({ apiClient }) => {
      expect(await h.getNotifications(apiClient, { from: 'not-a-date' })).toHaveStatusCode(400);
    });

    apiTest('rejects a to value that is not a timestamp', async ({ apiClient }) => {
      expect(await h.getNotifications(apiClient, { to: 'not-a-date' })).toHaveStatusCode(400);
    });
  }
);
