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
          await kbnClient.spaces.create({
            id: OTHER_SPACE,
            name: OTHER_SPACE,
            disabledFeatures: [],
          });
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
        // Visible in every space. Opening the bell in one space must not clear it in the other.
        makeDoc('seen-every', {
          namespace: NAMESPACE,
          space_ids: ['*'],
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

    const isReadById = async (
      apiClient: Parameters<typeof h.getNotifications>[0],
      spaceId?: string
    ) => {
      const response = await h.getNotifications(apiClient, { namespace: NAMESPACE }, spaceId);
      expect(response).toHaveStatusCode(200);
      return Object.fromEntries(
        response.body.items.map((item: { notification_id: string; isRead: boolean }) => [
          item.notification_id,
          item.isRead,
        ])
      ) as Record<string, boolean>;
    };

    apiTest(
      'opening the bell in one space leaves the other space’s dot alone',
      async ({ apiClient, systemEsClient }) => {
        const before = {
          default: await unreadCount(apiClient),
          other: await unreadCount(apiClient, OTHER_SPACE),
        };
        // Each space counts its own notification plus the one registered for every space.
        expect(before.default).toBeGreaterThanOrEqual(2);
        expect(before.other).toBeGreaterThanOrEqual(2);

        const seen = await h.markSeen(apiClient);
        expect(seen).toHaveStatusCode(200);
        expect(seen.body.success).toBe(true);
        expect(Number.isNaN(Date.parse(seen.body.seen_before))).toBe(false);

        // The default space's dot drops, including the all-spaces notification. The other space
        // still counts both of its notifications: opening the bell does not cross spaces.
        const afterDefault = await unreadCount(apiClient);
        expect(afterDefault).toBeLessThan(before.default);
        expect(await unreadCount(apiClient, OTHER_SPACE)).toBe(before.other);

        // Seen is not read. The list in the space whose bell was opened still marks them unread.
        const readState = await isReadById(apiClient);
        expect(readState['seen-default']).toBe(false);
        expect(readState['seen-every']).toBe(false);

        // A notification that arrives after the stamp lights the dot again in that space only.
        await seedNotifications(systemEsClient, [
          makeDoc('seen-later', {
            namespace: NAMESPACE,
            space_ids: ['default'],
            '@timestamp': new Date(Date.parse(seen.body.seen_before) + 1000).toISOString(),
          }),
        ]);
        expect(await unreadCount(apiClient)).toBeGreaterThan(afterDefault);
        expect(await unreadCount(apiClient, OTHER_SPACE)).toBe(before.other);

        // Opening it there clears that space's dot too, and returns that space's stamp.
        const seenOther = await h.markSeen(apiClient, OTHER_SPACE);
        expect(seenOther).toHaveStatusCode(200);
        expect(Number.isNaN(Date.parse(seenOther.body.seen_before))).toBe(false);
        expect(await unreadCount(apiClient, OTHER_SPACE)).toBeLessThan(before.other);
        expect(await unreadCount(apiClient)).toBeGreaterThan(afterDefault);
      }
    );
  }
);
