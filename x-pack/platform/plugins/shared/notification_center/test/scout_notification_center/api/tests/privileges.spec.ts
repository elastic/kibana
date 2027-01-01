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
import { createHelpers } from '../fixtures/helpers';

const NO_NOTIFICATION_CENTER_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [{ base: [], feature: { advancedSettings: ['read'] }, spaces: ['*'] }],
};

// Run-unique, so a parallel run on a shared deployment never creates or deletes this space.
const DISABLED_SPACE_ID = `nc-feature-disabled-${randomUUID().slice(0, 8)}`;

// Holds Notification Center All in the space where the feature is switched off. Disabling a feature
// in a space does not revoke the Elasticsearch application privileges, so the role still grants them.
const DISABLED_SPACE_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [{ base: [], feature: { notificationCenter: ['all'] }, spaces: [DISABLED_SPACE_ID] }],
};

interface NotificationCapabilities {
  notificationCenter?: { show?: boolean; update?: boolean };
}

apiTest.describe(
  'Notification Center - feature privileges',
  { tag: [...tags.stateful.classic] },
  () => {
    let noAccessHeader: Record<string, string>;
    let readHeader: Record<string, string>;
    let allHeader: Record<string, string>;
    let disabledSpaceHeader: Record<string, string>;
    const noAccess = createHelpers(() => noAccessHeader);
    const read = createHelpers(() => readHeader);
    const all = createHelpers(() => allHeader);
    const disabledSpaceUser = createHelpers(() => disabledSpaceHeader);

    const capabilitiesFor = async (
      apiClient: Parameters<typeof noAccess.getNotifications>[0],
      headers: Record<string, string>
    ) => {
      const response = await apiClient.post('api/core/capabilities', {
        headers: { 'kbn-xsrf': 'scout', 'x-elastic-internal-origin': 'kibana', ...headers },
        body: { applications: [] },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body as NotificationCapabilities;
    };

    apiTest.beforeAll(async ({ samlAuth, kbnClient }) => {
      await kbnClient.spaces.create({
        id: DISABLED_SPACE_ID,
        name: DISABLED_SPACE_ID,
        disabledFeatures: ['notificationCenter'],
      });
      ({ cookieHeader: disabledSpaceHeader } =
        await samlAuth.asInteractiveUser(DISABLED_SPACE_ROLE));
      ({ cookieHeader: noAccessHeader } = await samlAuth.asInteractiveUser(
        NO_NOTIFICATION_CENTER_ROLE
      ));
      ({ cookieHeader: readHeader } = await samlAuth.asInteractiveUser('viewer'));
      ({ cookieHeader: allHeader } = await samlAuth.asInteractiveUser('admin'));
    });

    apiTest.afterAll(async ({ kbnClient }) => {
      await kbnClient.spaces.delete(DISABLED_SPACE_ID).catch(() => {});
    });

    apiTest('rejects every route without the feature privilege', async ({ apiClient }) => {
      expect(await noAccess.getNotifications(apiClient)).toHaveStatusCode(403);
      expect(await noAccess.getUnreadStatus(apiClient)).toHaveStatusCode(403);
      expect(
        await noAccess.markRead(apiClient, { notification_id: 'inference:modelStatus:model-1' })
      ).toHaveStatusCode(403);
      expect(await noAccess.markAllRead(apiClient)).toHaveStatusCode(403);
      expect(await noAccess.markSeen(apiClient)).toHaveStatusCode(403);

      const capabilities = await capabilitiesFor(apiClient, noAccessHeader);
      expect(capabilities.notificationCenter?.show).not.toBe(true);
    });

    apiTest('lets a read role list notifications and mark them read', async ({ apiClient }) => {
      expect(await read.getNotifications(apiClient)).toHaveStatusCode(200);
      expect(await read.getUnreadStatus(apiClient)).toHaveStatusCode(200);
      // Mark routes write only the caller's own read state, so Read is enough.
      expect(
        await read.markRead(apiClient, { notification_id: 'inference:modelStatus:model-1' })
      ).toHaveStatusCode(200);
      expect(await read.markAllRead(apiClient)).toHaveStatusCode(200);
      expect(await read.markSeen(apiClient)).toHaveStatusCode(200);

      const capabilities = await capabilitiesFor(apiClient, readHeader);
      expect(capabilities.notificationCenter?.show).toBe(true);
      // `update` stays on All: it tracks system-notification visibility, not mark-read.
      expect(capabilities.notificationCenter?.update).not.toBe(true);
    });

    apiTest('lets the all privilege mark notifications read', async ({ apiClient }) => {
      expect(
        await all.markRead(apiClient, { notification_id: 'inference:modelStatus:model-1' })
      ).toHaveStatusCode(200);
      expect(await all.markAllRead(apiClient)).toHaveStatusCode(200);

      const capabilities = await capabilitiesFor(apiClient, allHeader);
      expect(capabilities.notificationCenter?.show).toBe(true);
      expect(capabilities.notificationCenter?.update).toBe(true);
    });

    apiTest(
      'rejects every route in a space where the feature is disabled, even with the role privilege',
      async ({ apiClient }) => {
        const space = DISABLED_SPACE_ID;
        expect(await disabledSpaceUser.getNotifications(apiClient, {}, space)).toHaveStatusCode(
          403
        );
        expect(await disabledSpaceUser.getUnreadStatus(apiClient, space)).toHaveStatusCode(403);
        expect(
          await disabledSpaceUser.markRead(
            apiClient,
            { notification_id: 'inference:modelStatus:model-1' },
            space
          )
        ).toHaveStatusCode(403);
        expect(await disabledSpaceUser.markAllRead(apiClient, space)).toHaveStatusCode(403);
        expect(await disabledSpaceUser.markSeen(apiClient, space)).toHaveStatusCode(403);
      }
    );
  }
);
