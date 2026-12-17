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

const NAMESPACE = 'nc_api_seen_per_space_test';
const OTHER_SPACE = 'nc-seen-space';

// `editor` holds Notification Center All, so it reads system notifications in every space, and no
// other spec uses it, so its user storage is not shared with a spec asserting exact unread counts.
apiTest.describe(
  'Notification Center - the seen marker is per space',
  { tag: [...tags.stateful.classic] },
  () => {
    let cookieHeader: Record<string, string>;
    const h = createHelpers(() => cookieHeader);

    apiTest.beforeAll(async ({ samlAuth, apiClient, kbnClient, systemEsClient }) => {
      await kbnClient.spaces
        .create({ id: OTHER_SPACE, name: OTHER_SPACE, disabledFeatures: [] })
        .catch(async () => {
          await kbnClient.spaces.delete(OTHER_SPACE);
          await kbnClient.spaces.create({ id: OTHER_SPACE, name: OTHER_SPACE, disabledFeatures: [] });
        });

      ({ cookieHeader } = await samlAuth.asInteractiveUser('editor'));
      const markAll = await h.markAllRead(apiClient);
      expect(markAll).toHaveStatusCode(200);
      const marker = Date.parse(markAll.body.read_all_before);

      // Both newer than the read marker, one scoped to each space.
      await seedNotifications(systemEsClient, [
        makeDoc('seen-default', {
          namespace: NAMESPACE,
          space_ids: ['default'],
          '@timestamp': new Date(marker + 1).toISOString(),
        }),
        makeDoc('seen-other', {
          namespace: NAMESPACE,
          space_ids: [OTHER_SPACE],
          '@timestamp': new Date(marker + 1).toISOString(),
        }),
      ]);
    });

    apiTest.afterAll(async ({ kbnClient, systemEsClient }) => {
      await clearNotifications(systemEsClient, NAMESPACE);
      await kbnClient.spaces.delete(OTHER_SPACE).catch(() => {});
    });

    const unreadCount = async (
      apiClient: Parameters<typeof h.getUnreadStatus>[0],
      spaceId?: string
    ) => {
      const response = await h.getUnreadStatus(apiClient, spaceId);
      expect(response).toHaveStatusCode(200);
      return (response.body as { unreadCount: number }).unreadCount;
    };

    apiTest(
      'opening the bell in one space leaves the other space’s dot alone',
      async ({ apiClient }) => {
        const before = {
          default: await unreadCount(apiClient),
          other: await unreadCount(apiClient, OTHER_SPACE),
        };
        // Each space counts the notification scoped to it.
        expect(before.default).toBeGreaterThanOrEqual(1);
        expect(before.other).toBeGreaterThanOrEqual(1);

        expect(await h.markSeen(apiClient)).toHaveStatusCode(200);

        // The default space's dot drops. The other space still counts its notification, which
        // arrived before the bell was opened but in a space the user has not opened it in.
        expect(await unreadCount(apiClient)).toBeLessThan(before.default);
        expect(await unreadCount(apiClient, OTHER_SPACE)).toBe(before.other);

        // Opening it there clears that space's dot too.
        expect(await h.markSeen(apiClient, OTHER_SPACE)).toHaveStatusCode(200);
        expect(await unreadCount(apiClient, OTHER_SPACE)).toBeLessThan(before.other);
      }
    );
  }
);
