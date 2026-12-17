/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest } from '../fixtures';
import { clearNotifications, createHelpers, makeDoc, seedNotifications } from '../fixtures/helpers';

const NAMESPACE = 'nc_api_unread_status_test';

apiTest.describe('Notification Center - unread status', { tag: [...tags.stateful.classic] }, () => {
  let cookieHeader: Record<string, string>;
  const h = createHelpers(() => cookieHeader);

  apiTest.beforeAll(async ({ samlAuth, systemEsClient, apiClient }) => {
    // Read, not All: system docs other suites leave behind would otherwise land in this count.
    // These notifications name this user, so the badge is only what this suite seeded.
    ({ cookieHeader } = await samlAuth.asInteractiveUser('viewer'));
    const me = await apiClient.get('internal/security/me', {
      headers: { 'kbn-xsrf': 'scout', 'x-elastic-internal-origin': 'kibana', ...cookieHeader },
      responseType: 'json',
    });
    const profileUid = (me.body as { profile_uid?: string }).profile_uid;
    expect(profileUid).toBeDefined();
    if (!profileUid) {
      return;
    }

    const markAll = await h.markAllRead(apiClient);
    expect(markAll).toHaveStatusCode(200);
    const marker: string = markAll.body.read_all_before;

    await seedNotifications(systemEsClient, [
      // Equal to the marker: the badge uses `gt`, so this one does not count.
      makeDoc('unread-status-at-marker', {
        namespace: NAMESPACE,
        profile_uid: [profileUid],
        '@timestamp': marker,
      }),
      makeDoc('unread-status-a', {
        namespace: NAMESPACE,
        profile_uid: [profileUid],
        '@timestamp': new Date(Date.parse(marker) + 1).toISOString(),
      }),
      makeDoc('unread-status-b', {
        namespace: NAMESPACE,
        profile_uid: [profileUid],
        '@timestamp': new Date(Date.parse(marker) + 2).toISOString(),
      }),
    ]);
  });

  apiTest.afterAll(async ({ systemEsClient }) => {
    await clearNotifications(systemEsClient, NAMESPACE);
  });

  apiTest('tracks read-state transitions', async ({ apiClient }) => {
    await apiTest.step('reports unread after seeding', async () => {
      const initial = await h.getUnreadStatus(apiClient);
      expect(initial).toHaveStatusCode(200);
      expect(initial.body).toStrictEqual({ hasUnread: true, unreadCount: 2, capped: false });
    });

    await apiTest.step('scan looks past the newest override', async () => {
      // The newer of the two, so the scan has to look past its override to stay correct.
      expect(await h.markRead(apiClient, { notification_id: 'unread-status-b' })).toHaveStatusCode(
        200
      );
      const afterMarkRead = await h.getUnreadStatus(apiClient);
      expect(afterMarkRead).toHaveStatusCode(200);
      expect(afterMarkRead.body).toStrictEqual({ hasUnread: true, unreadCount: 1, capped: false });
    });

    await apiTest.step('mark-all-read clears the badge', async () => {
      expect(await h.markAllRead(apiClient)).toHaveStatusCode(200);
      const afterMarkAllRead = await h.getUnreadStatus(apiClient);
      expect(afterMarkAllRead).toHaveStatusCode(200);
      expect(afterMarkAllRead.body).toStrictEqual({
        hasUnread: false,
        unreadCount: 0,
        capped: false,
      });
    });
  });
});
