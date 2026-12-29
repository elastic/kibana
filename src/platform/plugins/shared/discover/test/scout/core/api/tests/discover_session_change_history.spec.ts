/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { apiTest, type KbnClient, type RoleApiCredentials } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { DISCOVER_SESSION_API_BASE_PATH } from '../../../../../common/constants';
import { getDiscoverSessionHistoryService } from '../fixtures/change_history';
import {
  buildSession,
  cleanUpSessions,
  COMMON_HEADERS,
  createId,
  HISTORY_TEST_TAGS,
} from '../fixtures/constants';

apiTest.describe('Discover session change history', { tag: HISTORY_TEST_TAGS }, () => {
  let editorCredentials: RoleApiCredentials;
  const sessionIds: string[] = [];
  const spaceIds: string[] = [];

  apiTest.beforeAll(async ({ requestAuth }) => {
    editorCredentials = await requestAuth.getApiKeyForPrivilegedUser();
  });

  apiTest.afterEach(async ({ kbnClient, esClient, config }) => {
    try {
      // Deleting a space also deletes the sessions saved in it
      await Promise.all(spaceIds.map((id) => kbnClient.spaces.delete(id)));
    } finally {
      await cleanUpSessions({
        kbnClient,
        history: getDiscoverSessionHistoryService({ esClient, config }),
        sessionIds,
      });
      sessionIds.length = 0;
      spaceIds.length = 0;
    }
  });

  const getStoredSequence = async (
    kbnClient: KbnClient,
    id: string,
    space?: string
  ): Promise<number | undefined> => {
    const { attributes } = await kbnClient.savedObjects.get<{ historySequence?: number }>({
      type: 'search',
      id,
      space,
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
    'scopes events and the recreated sequence to the space of the session',
    async ({ apiClient, kbnClient, esClient, config }) => {
      const history = getDiscoverSessionHistoryService({ esClient, config });
      const spaceId = createId('history-space');
      const id = createId('history-in-space');
      spaceIds.push(spaceId);
      sessionIds.push(id);
      await kbnClient.spaces.create({ id: spaceId, name: spaceId });
      const headers = { ...COMMON_HEADERS, ...editorCredentials.apiKeyHeader };
      const url = `/s/${spaceId}${DISCOVER_SESSION_API_BASE_PATH}/${id}`;

      expect(
        await apiClient.put(url, { headers, body: buildSession('One'), responseType: 'json' })
      ).toHaveStatusCode(201);
      expect(
        await apiClient.put(url, { headers, body: buildSession('Two'), responseType: 'json' })
      ).toHaveStatusCode(200);
      expect(await apiClient.delete(url, { headers })).toHaveStatusCode(204);
      expect(
        await apiClient.put(url, { headers, body: buildSession('Three'), responseType: 'json' })
      ).toHaveStatusCode(201);

      const events = await history.waitForAtLeast(id, 4, spaceId);

      expect(events.map((event) => event.object.sequence)).toStrictEqual([1, 2, 3, 4]);
      expect(await getStoredSequence(kbnClient, id, spaceId)).toBe(4);
      // Nothing was recorded under the default space
      expect(await history.find(id, 'default')).toStrictEqual([]);
    }
  );
});
