/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRole } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest } from '../fixtures';
import {
  clearNotifications,
  createHelpers,
  makeDoc,
  seedNotifications,
  type NotificationDoc,
} from '../fixtures/helpers';

// Suite-private namespace so assertions only see the docs seeded here.
const NAMESPACE = 'nc_api_visibility_test';

const notificationCenterRole = (privilege: 'read' | 'all'): KibanaRole => ({
  elasticsearch: { cluster: [], indices: [] },
  kibana: [{ base: [], feature: { notificationCenter: [privilege] }, spaces: ['*'] }],
});

// Two distinct Read users, so a doc addressed to one must stay hidden from the other.
const READ_ROLE_A = notificationCenterRole('read');
const READ_ROLE_B: KibanaRole = {
  ...notificationCenterRole('read'),
  elasticsearch: { cluster: [], indices: [{ names: ['nc-visibility-b-*'], privileges: ['read'] }] },
};
const ALL_ROLE = notificationCenterRole('all');

const ids = (body: { items: Array<{ notification_id: string }> }) =>
  body.items.map((item) => item.notification_id).sort();

apiTest.describe(
  'Notification Center - visibility by user and privilege',
  { tag: [...tags.stateful.classic] },
  () => {
    let readAHeader: Record<string, string>;
    let readBHeader: Record<string, string>;
    let allHeader: Record<string, string>;
    let adminHeader: Record<string, string>;
    const readA = createHelpers(() => readAHeader);
    const readB = createHelpers(() => readBHeader);
    const all = createHelpers(() => allHeader);
    const admin = createHelpers(() => adminHeader);

    const profileUidOf = async (
      apiClient: Parameters<typeof readA.getNotifications>[0],
      headers: Record<string, string>
    ) => {
      const response = await apiClient.get('internal/security/me', {
        headers: { 'kbn-xsrf': 'scout', 'x-elastic-internal-origin': 'kibana', ...headers },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      const uid = (response.body as { profile_uid?: string }).profile_uid;
      expect(uid).toBeDefined();
      return uid as string;
    };

    apiTest.beforeAll(async ({ samlAuth, apiClient, systemEsClient }) => {
      ({ cookieHeader: readAHeader } = await samlAuth.asInteractiveUser(READ_ROLE_A));
      ({ cookieHeader: readBHeader } = await samlAuth.asInteractiveUser(READ_ROLE_B));
      ({ cookieHeader: allHeader } = await samlAuth.asInteractiveUser(ALL_ROLE));
      ({ cookieHeader: adminHeader } = await samlAuth.asInteractiveUser('admin'));

      const [uidA, uidB, uidAll] = await Promise.all([
        profileUidOf(apiClient, readAHeader),
        profileUidOf(apiClient, readBHeader),
        profileUidOf(apiClient, allHeader),
      ]);
      expect(new Set([uidA, uidB, uidAll]).size).toBe(3);

      const doc = (id: string, overrides: Partial<NotificationDoc> = {}) =>
        makeDoc(id, { namespace: NAMESPACE, ...overrides });

      await seedNotifications(systemEsClient, [
        doc('for-a', { profile_uid: [uidA] }),
        doc('for-b', { profile_uid: [uidB] }),
        doc('for-a-and-b', { profile_uid: [uidA, uidB] }),
        doc('for-all-user', { profile_uid: [uidAll] }),
        // Names no user: only the All privilege and superusers may see it.
        doc('system'),
        // Addressed to A, but scoped to a space the callers are not in.
        doc('for-a-other-space', { profile_uid: [uidA], space_ids: ['some-other-space'] }),
        // Addressed to a profile that none of these callers own.
        doc('for-someone-else', { profile_uid: ['u_someone_else_0000'] }),
      ]);
    });

    apiTest.afterAll(async ({ systemEsClient }) => {
      await clearNotifications(systemEsClient, NAMESPACE);
    });

    const list = async (
      helpers: typeof readA,
      apiClient: Parameters<typeof readA.getNotifications>[0]
    ) => {
      const response = await helpers.getNotifications(apiClient, { namespace: NAMESPACE });
      expect(response).toHaveStatusCode(200);
      return ids(response.body);
    };

    apiTest('a read user only sees notifications addressed to them', async ({ apiClient }) => {
      expect(await list(readA, apiClient)).toStrictEqual(['for-a', 'for-a-and-b']);
      expect(await list(readB, apiClient)).toStrictEqual(['for-a-and-b', 'for-b']);
    });

    apiTest('a read user does not see system notifications', async ({ apiClient }) => {
      expect(await list(readA, apiClient)).not.toContain('system');
      expect(await list(readB, apiClient)).not.toContain('system');
    });

    apiTest(
      'the all privilege adds system notifications but not other users’ notifications',
      async ({ apiClient }) => {
        expect(await list(all, apiClient)).toStrictEqual(['for-all-user', 'system']);
      }
    );

    apiTest(
      'a superuser sees system notifications and only those addressed to them',
      async ({ apiClient }) => {
        const result = await list(admin, apiClient);
        expect(result).toContain('system');
        expect(result).not.toContain('for-a');
        expect(result).not.toContain('for-b');
        expect(result).not.toContain('for-someone-else');
      }
    );

    apiTest('excludes notifications scoped to a different space', async ({ apiClient }) => {
      for (const helpers of [readA, readB, all, admin]) {
        expect(await list(helpers, apiClient)).not.toContain('for-a-other-space');
      }
    });
  }
);
