/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { KibanaRole } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest } from '../fixtures';
import {
  clearNotifications,
  clearNotificationsByIdPrefix,
  createHelpers,
  makeDoc,
  seedNotifications,
  type NotificationDoc,
} from '../fixtures/helpers';

// Suite-private namespace for the space and profile cases, so assertions only see docs seeded here.
const NAMESPACE = 'nc_api_visibility_test';
// The model lifecycle type lives in the real `inference` namespace, which other suites and other
// runs share. Those docs get a run-unique id prefix for cleanup, and a run-unique space of their
// own, so the server's result cap over the shared population can never push them out of a response.
const RUN_ID = randomUUID().slice(0, 8);
const MODEL_PREFIX = `vis-${RUN_ID}-`;
const MODEL_SPACE_ID = `nc-visibility-models-${RUN_ID}`;
// Run-unique, so a parallel run on a shared deployment never creates, deletes or reads this space.
const SPACE_ID = `nc-visibility-space-${RUN_ID}`;
// A new role and space can take a moment to take effect. Poll until the space user can call the
// route in the space, so the first test does not race the setup.
const SPACE_USER_READY_TIMEOUT_MS = 30_000;

// One custom role per worker (the SAML username is derived from it), so this single user covers
// both the space and the privilege cases:
// - Notification Center All in the test space only: an admin of that space.
// - Notification Center Read plus inference manage everywhere else.
const SPACE_USER_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [
    { base: [], feature: { notificationCenter: ['all'] }, spaces: [SPACE_ID] },
    {
      base: [],
      feature: { notificationCenter: ['read'], searchInferenceEndpoints: ['all'] },
      spaces: ['*'],
    },
  ],
};

const ids = (body: { items: Array<{ notification_id: string }> }) =>
  body.items.map((item) => item.notification_id).sort();

apiTest.describe(
  'Notification Center - visibility by space, user and privilege',
  { tag: [...tags.stateful.classic] },
  () => {
    // `viewer`: Read, no inference manage. `editor`/`admin`: Notification Center All.
    let viewerHeader: Record<string, string>;
    let spaceUserHeader: Record<string, string>;
    let editorHeader: Record<string, string>;
    let adminHeader: Record<string, string>;
    const viewer = createHelpers(() => viewerHeader);
    const spaceUser = createHelpers(() => spaceUserHeader);
    const editor = createHelpers(() => editorHeader);
    const admin = createHelpers(() => adminHeader);

    const profileUidOf = async (
      apiClient: Parameters<typeof viewer.getNotifications>[0],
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

    apiTest.beforeAll(async ({ samlAuth, apiClient, kbnClient, systemEsClient }) => {
      await kbnClient.spaces.create({
        id: MODEL_SPACE_ID,
        name: MODEL_SPACE_ID,
        disabledFeatures: [],
      });
      await kbnClient.spaces.create({ id: SPACE_ID, name: SPACE_ID, disabledFeatures: [] });

      ({ cookieHeader: viewerHeader } = await samlAuth.asInteractiveUser('viewer'));
      ({ cookieHeader: spaceUserHeader } = await samlAuth.asInteractiveUser(SPACE_USER_ROLE));
      ({ cookieHeader: editorHeader } = await samlAuth.asInteractiveUser('editor'));
      ({ cookieHeader: adminHeader } = await samlAuth.asInteractiveUser('admin'));

      await expect
        .poll(async () => (await spaceUser.getNotifications(apiClient, {}, SPACE_ID)).statusCode, {
          timeout: SPACE_USER_READY_TIMEOUT_MS,
          intervals: [500, 1000, 2000],
        })
        .toBe(200);

      const [uidViewer, uidSpaceUser] = await Promise.all([
        profileUidOf(apiClient, viewerHeader),
        profileUidOf(apiClient, spaceUserHeader),
      ]);
      expect(uidViewer).not.toBe(uidSpaceUser);

      const doc = (id: string, overrides: Partial<NotificationDoc> = {}) =>
        makeDoc(id, { namespace: NAMESPACE, ...overrides });
      const modelDoc = (id: string, overrides: Partial<NotificationDoc> = {}) =>
        makeDoc(`${MODEL_PREFIX}${id}`, {
          namespace: 'inference',
          type: 'modelStatus',
          space_ids: [MODEL_SPACE_ID],
          ...overrides,
        });

      await seedNotifications(systemEsClient, [
        // 3. Addressed to specific profiles, in every space.
        doc('for-viewer', { profile_uid: [uidViewer] }),
        doc('for-space-user', { profile_uid: [uidSpaceUser] }),
        doc('for-both', { profile_uid: [uidViewer, uidSpaceUser] }),
        doc('for-someone-else', { profile_uid: ['u_someone_else_0000'] }),
        // 1. Registered in one space, no user: a system notification of that space.
        doc('space-system', { space_ids: [SPACE_ID] }),
        // 2. Registered in one space and to specific users.
        doc('space-users', { space_ids: [SPACE_ID], profile_uid: [uidViewer, uidSpaceUser] }),
        doc('space-other-user', { space_ids: [SPACE_ID], profile_uid: ['u_someone_else_0000'] }),
        // 4. Model lifecycle change: a system notification of a gated type, then one addressed to
        // the viewer, who lacks the inference privilege and so must not get it either.
        modelDoc('model-status'),
        modelDoc('model-status-for-viewer', { profile_uid: [uidViewer] }),
      ]);
    });

    apiTest.afterAll(async ({ kbnClient, systemEsClient }) => {
      await clearNotifications(systemEsClient, NAMESPACE);
      await clearNotificationsByIdPrefix(systemEsClient, MODEL_PREFIX);
      await kbnClient.spaces.delete(SPACE_ID).catch(() => {});
      await kbnClient.spaces.delete(MODEL_SPACE_ID).catch(() => {});
    });

    const list = async (
      helpers: typeof viewer,
      apiClient: Parameters<typeof viewer.getNotifications>[0],
      spaceId?: string
    ) => {
      const response = await helpers.getNotifications(apiClient, { namespace: NAMESPACE }, spaceId);
      expect(response).toHaveStatusCode(200);
      return ids(response.body);
    };

    const listModelStatus = async (
      helpers: typeof viewer,
      apiClient: Parameters<typeof viewer.getNotifications>[0]
    ) => {
      const response = await helpers.getNotifications(
        apiClient,
        { namespace: 'inference', type: 'modelStatus' },
        MODEL_SPACE_ID
      );
      expect(response).toHaveStatusCode(200);
      // The space also receives every `space_ids: ['*']` notification, including unrelated
      // `inference/modelStatus` ones on a shared deployment, so keep only this run's documents.
      return ids(response.body).filter((id) => id.startsWith(MODEL_PREFIX));
    };

    apiTest(
      '1. a notification registered in one space is read only by an admin of that space',
      async ({ apiClient }) => {
        // Admins of the space: the space-scoped All user, and the superuser and editor.
        for (const helpers of [spaceUser, admin, editor]) {
          expect(await list(helpers, apiClient, SPACE_ID)).toContain('space-system');
        }
        // A read user in the space does not get it: it names no user and they lack All.
        expect(await list(viewer, apiClient, SPACE_ID)).not.toContain('space-system');
        // Nobody sees it from another space, not even an admin.
        for (const helpers of [spaceUser, viewer, admin, editor]) {
          expect(await list(helpers, apiClient)).not.toContain('space-system');
        }
      }
    );

    apiTest(
      '2. a notification registered in one space and to specific users reaches only those users in that space',
      async ({ apiClient }) => {
        // Addressed users, in the space.
        expect(await list(viewer, apiClient, SPACE_ID)).toContain('space-users');
        expect(await list(spaceUser, apiClient, SPACE_ID)).toContain('space-users');
        // Same users, other space: out of scope.
        expect(await list(viewer, apiClient)).not.toContain('space-users');
        expect(await list(spaceUser, apiClient)).not.toContain('space-users');
        // In the space but not addressed: admins do not get it either, it is not a system doc.
        for (const helpers of [admin, editor]) {
          expect(await list(helpers, apiClient, SPACE_ID)).not.toContain('space-users');
        }
        // Addressed to someone else.
        for (const helpers of [viewer, spaceUser, admin]) {
          expect(await list(helpers, apiClient, SPACE_ID)).not.toContain('space-other-user');
        }
      }
    );

    apiTest(
      '3. a notification addressed to specific profile_uids is read only by those users',
      async ({ apiClient }) => {
        expect(await list(viewer, apiClient)).toStrictEqual(['for-both', 'for-viewer']);
        expect(await list(spaceUser, apiClient)).toStrictEqual(['for-both', 'for-space-user']);
        for (const helpers of [admin, editor]) {
          const result = await list(helpers, apiClient);
          expect(result).not.toContain('for-viewer');
          expect(result).not.toContain('for-space-user');
          expect(result).not.toContain('for-both');
        }
        for (const helpers of [viewer, spaceUser, admin, editor]) {
          expect(await list(helpers, apiClient)).not.toContain('for-someone-else');
        }
      }
    );

    apiTest(
      '4. a model lifecycle notification is read only by admins and users who manage inference',
      async ({ apiClient }) => {
        // Superuser, and a Read user whose role holds the inference manage privilege.
        expect(await listModelStatus(admin, apiClient)).toStrictEqual([
          `${MODEL_PREFIX}model-status`,
        ]);
        expect(await listModelStatus(spaceUser, apiClient)).toStrictEqual([
          `${MODEL_PREFIX}model-status`,
        ]);
        // A Read user without the privilege sees none, including the one addressed to them: the
        // gate holds back the whole type.
        expect(await listModelStatus(viewer, apiClient)).toStrictEqual([]);
      }
    );
  }
);
