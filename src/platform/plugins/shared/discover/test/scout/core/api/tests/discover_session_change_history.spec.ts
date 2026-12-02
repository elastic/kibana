/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { apiTest, tags, type KbnClient, type RoleApiCredentials } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import {
  DISCOVER_SESSION_API_BASE_PATH,
  DISCOVER_SESSION_API_VERSION,
  DISCOVER_SESSION_INTERNAL_API_BASE_PATH,
} from '../../../../../common/constants';
import { getDiscoverSessionHistoryService } from '../fixtures/change_history';

const BASE_HEADERS = {
  'kbn-xsrf': 'some-xsrf-token',
  'x-elastic-internal-origin': 'kibana',
} as const;
const COMMON_HEADERS = { ...BASE_HEADERS, 'elastic-api-version': DISCOVER_SESSION_API_VERSION };

const createId = (prefix: string) =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const buildSession = (title: string) => ({
  title,
  tabs: [
    {
      id: 'main',
      label: 'Main',
      data_source: { type: 'esql', query: 'FROM logs-* | LIMIT 10' },
    },
  ],
});

// `.kibana_change_history` is a restricted system data stream, which Scout can only read on stateful.
apiTest.describe('Discover session change history', { tag: tags.stateful.classic }, () => {
  let editorCredentials: RoleApiCredentials;
  const sessionIds: string[] = [];

  apiTest.beforeAll(async ({ requestAuth }) => {
    editorCredentials = await requestAuth.getApiKeyForPrivilegedUser();
  });

  apiTest.afterEach(async ({ kbnClient, esClient, config }) => {
    // Only remove what this suite created; ignore sessions a test already deleted
    await kbnClient.savedObjects
      .bulkDelete({ objects: sessionIds.map((id) => ({ type: 'search', id })) })
      .catch(() => undefined);
    await getDiscoverSessionHistoryService({ esClient, config }).cleanUp(sessionIds);
    sessionIds.length = 0;
  });

  const getStoredSequence = async (
    kbnClient: KbnClient,
    id: string
  ): Promise<number | undefined> => {
    const { attributes } = await kbnClient.savedObjects.get<{ historySequence?: number }>({
      type: 'search',
      id,
    });
    return attributes.historySequence;
  };

  apiTest(
    'records create and update events and advances the stored sequence',
    async ({ apiClient, kbnClient, esClient, config }) => {
      const history = getDiscoverSessionHistoryService({ esClient, config });
      const id = createId('history-update');
      sessionIds.push(id);
      const headers = { ...COMMON_HEADERS, ...editorCredentials.apiKeyHeader };
      const url = `${DISCOVER_SESSION_API_BASE_PATH}/${id}`;

      expect(
        await apiClient.put(url, { headers, body: buildSession('First'), responseType: 'json' })
      ).toHaveStatusCode(201);
      expect(
        await apiClient.put(url, { headers, body: buildSession('Second'), responseType: 'json' })
      ).toHaveStatusCode(200);

      const events = await history.waitForAtLeast(id, 2);

      expect(events.map((event) => event.object.sequence)).toStrictEqual([1, 2]);
      expect(events.map((event) => event.event.action)).toStrictEqual([
        'discover_session_create',
        'discover_session_update',
      ]);
      expect(events[1].object.snapshot).toMatchObject({ title: 'Second' });
      expect(events[1].metadata?.changeCount).toBeGreaterThan(0);
      expect(await getStoredSequence(kbnClient, id)).toBe(2);
    }
  );

  apiTest(
    'does not consume a sequence for an update that changes nothing',
    async ({ apiClient, kbnClient, esClient, config }) => {
      const history = getDiscoverSessionHistoryService({ esClient, config });
      const id = createId('history-noop');
      sessionIds.push(id);
      const headers = { ...COMMON_HEADERS, ...editorCredentials.apiKeyHeader };
      const url = `${DISCOVER_SESSION_API_BASE_PATH}/${id}`;

      const put = (title: string) =>
        apiClient.put(url, { headers, body: buildSession(title), responseType: 'json' });

      expect(await put('Same')).toHaveStatusCode(201);
      // Accepted, not rejected: a 409 here would also leave the sequence untouched
      expect(await put('Same')).toHaveStatusCode(200);
      expect(await put('Changed')).toHaveStatusCode(200);

      const events = await history.waitForAtLeast(id, 2);
      expect(events[1].object.snapshot).toMatchObject({ title: 'Changed' });

      // The unchanged save in the middle logged nothing and kept the sequence, so there is no gap
      expect(events.map((event) => event.object.sequence)).toStrictEqual([1, 2]);
      expect(await getStoredSequence(kbnClient, id)).toBe(2);
    }
  );

  apiTest(
    'records a delete event and continues the sequence when the ID is recreated',
    async ({ apiClient, kbnClient, esClient, config }) => {
      const history = getDiscoverSessionHistoryService({ esClient, config });
      const id = createId('history-recreate');
      sessionIds.push(id);
      const headers = { ...COMMON_HEADERS, ...editorCredentials.apiKeyHeader };
      const url = `${DISCOVER_SESSION_API_BASE_PATH}/${id}`;

      await apiClient.put(url, { headers, body: buildSession('Original'), responseType: 'json' });
      expect(await apiClient.delete(url, { headers })).toHaveStatusCode(204);
      expect(
        await apiClient.put(url, { headers, body: buildSession('Recreated'), responseType: 'json' })
      ).toHaveStatusCode(201);

      const events = await history.waitForAtLeast(id, 3);

      expect(events.map((event) => event.object.sequence)).toStrictEqual([1, 2, 3]);
      expect(events.map((event) => event.event.action)).toStrictEqual([
        'discover_session_create',
        'discover_session_delete',
        'discover_session_create',
      ]);
      expect(await getStoredSequence(kbnClient, id)).toBe(3);
    }
  );

  apiTest(
    'records history for writes through the internal routes',
    async ({ apiClient, esClient, config, samlAuth }) => {
      const history = getDiscoverSessionHistoryService({ esClient, config });
      const id = createId('history-internal');
      sessionIds.push(id);
      // Discover saves from signed-in users, so use a browser-style session instead of an API key
      const { cookieHeader } = await samlAuth.asInteractiveUser({
        elasticsearch: { cluster: [] },
        kibana: [{ base: [], feature: { discover: ['all'] }, spaces: ['*'] }],
      });
      const headers = { ...BASE_HEADERS, 'elastic-api-version': '1', ...cookieHeader };
      const url = `${DISCOVER_SESSION_INTERNAL_API_BASE_PATH}/${id}`;

      const me = await apiClient.get('/internal/security/me', {
        headers: { ...BASE_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(me).toHaveStatusCode(200);

      expect(
        await apiClient.put(url, { headers, body: buildSession('Internal'), responseType: 'json' })
      ).toHaveStatusCode(201);
      expect(
        await apiClient.put(url, {
          headers,
          body: buildSession('Internal v2'),
          responseType: 'json',
        })
      ).toHaveStatusCode(200);

      const events = await history.waitForAtLeast(id, 2);

      expect(events.map((event) => event.object.sequence)).toStrictEqual([1, 2]);
      // The events identify the signed-in user rather than an API key
      expect(events.map((event) => event.user?.name)).toStrictEqual([
        me.body.username,
        me.body.username,
      ]);
    }
  );
});
