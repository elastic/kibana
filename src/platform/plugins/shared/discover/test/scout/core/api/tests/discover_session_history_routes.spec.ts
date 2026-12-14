/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ApiClientFixture, ScoutTestConfig } from '@kbn/scout';
import { apiTest } from '@kbn/scout';
import type { Client as EsClient } from '@elastic/elasticsearch';
import { expect } from '@kbn/scout/api';
import {
  DISCOVER_SESSION_HISTORY_API_PATH,
  DISCOVER_SESSION_INTERNAL_API_BASE_PATH,
} from '../../../../../common/constants';
import { getDiscoverSessionHistoryService } from '../fixtures/change_history';
import {
  BASE_HEADERS,
  buildSession,
  cleanUpSessions,
  createId,
  HISTORY_TEST_TAGS,
} from '../fixtures/constants';

interface SamlAuth {
  asInteractiveUser: (role: object) => Promise<{ cookieHeader: Record<string, string> }>;
}

interface HistoryItem {
  id: string;
  isCurrent: boolean;
  metadata: { version: number };
}

const historyUrl = (sessionId: string) =>
  DISCOVER_SESSION_HISTORY_API_PATH.replace('{id}', sessionId);

// Like the internal change history suite, these run as a signed-in user with a browser-style
// session, as the Discover UI does.
apiTest.describe('Discover session change history routes', { tag: HISTORY_TEST_TAGS }, () => {
  const sessionIds: string[] = [];

  apiTest.afterEach(async ({ kbnClient, esClient, config }) => {
    await cleanUpSessions({
      kbnClient,
      history: getDiscoverSessionHistoryService({ esClient, config }),
      sessionIds,
    });
    sessionIds.length = 0;
  });

  const getHeaders = async (samlAuth: SamlAuth, discoverPrivilege: 'all' | 'read' = 'all') => {
    const { cookieHeader } = await samlAuth.asInteractiveUser({
      elasticsearch: { cluster: [] },
      kibana: [{ base: [], feature: { discover: [discoverPrivilege] }, spaces: ['*'] }],
    });
    return { ...BASE_HEADERS, 'elastic-api-version': '1', ...cookieHeader };
  };

  /** Creates a session with one version per title and waits until all of them are recorded. */
  const createVersions = async ({
    apiClient,
    esClient,
    config,
    headers,
    id,
    titles,
  }: {
    apiClient: ApiClientFixture;
    esClient: EsClient;
    config: ScoutTestConfig;
    headers: Record<string, string>;
    id: string;
    titles: string[];
  }) => {
    sessionIds.push(id);
    const url = `${DISCOVER_SESSION_INTERNAL_API_BASE_PATH}/${id}`;
    for (const title of titles) {
      const res = await apiClient.put(url, {
        headers,
        body: buildSession(title),
        responseType: 'json',
      });
      expect(res.statusCode).toBeLessThan(300);
    }
    await getDiscoverSessionHistoryService({ esClient, config }).waitForAtLeast(id, titles.length);
  };

  apiTest(
    'lists the versions newest first and flags the current one',
    async ({ apiClient, samlAuth, esClient, config }) => {
      const id = createId('history-list');
      const headers = await getHeaders(samlAuth);
      await createVersions({
        apiClient,
        esClient,
        config,
        headers,
        id,
        titles: ['v1', 'v2', 'v3'],
      });

      const res = await apiClient.get(historyUrl(id), { headers, responseType: 'json' });

      expect(res).toHaveStatusCode(200);
      expect(res.body.total).toBe(3);
      expect(res.body.items.map((item: HistoryItem) => item.metadata.version)).toStrictEqual([
        3, 2, 1,
      ]);
      expect(res.body.items.map((item: HistoryItem) => item.isCurrent)).toStrictEqual([
        true,
        false,
        false,
      ]);
      expect(res.body.items[0].actor.name).not.toBe('');
    }
  );

  apiTest('paginates the list', async ({ apiClient, samlAuth, esClient, config }) => {
    const id = createId('history-page');
    const headers = await getHeaders(samlAuth);
    await createVersions({ apiClient, esClient, config, headers, id, titles: ['v1', 'v2', 'v3'] });

    const res = await apiClient.get(`${historyUrl(id)}?page=2&per_page=2`, {
      headers,
      responseType: 'json',
    });

    expect(res).toHaveStatusCode(200);
    expect(res.body.total).toBe(3);
    expect(res.body.items.map((item: HistoryItem) => item.metadata.version)).toStrictEqual([1]);
  });

  apiTest('rejects invalid pagination', async ({ apiClient, samlAuth }) => {
    const headers = await getHeaders(samlAuth);

    for (const query of ['per_page=101', 'page=0', 'page=101&per_page=100', 'unknown=1']) {
      const res = await apiClient.get(`${historyUrl('any-id')}?${query}`, {
        headers,
        responseType: 'json',
      });
      expect(res).toHaveStatusCode(400);
    }
  });

  apiTest('returns 404 for a session that does not exist', async ({ apiClient, samlAuth }) => {
    const headers = await getHeaders(samlAuth);

    const res = await apiClient.get(historyUrl(createId('missing')), {
      headers,
      responseType: 'json',
    });

    expect(res).toHaveStatusCode(404);
  });

  apiTest(
    'returns the snapshot of a version',
    async ({ apiClient, samlAuth, esClient, config }) => {
      const id = createId('history-details');
      const headers = await getHeaders(samlAuth);
      await createVersions({
        apiClient,
        esClient,
        config,
        headers,
        id,
        titles: ['First', 'Second'],
      });
      const list = await apiClient.get(historyUrl(id), { headers, responseType: 'json' });
      const first = list.body.items.find((item: HistoryItem) => item.metadata.version === 1);

      const res = await apiClient.get(`${historyUrl(id)}/${first.id}`, {
        headers,
        responseType: 'json',
      });

      expect(res).toHaveStatusCode(200);
      expect(res.body).toMatchObject({
        id: first.id,
        isCurrent: false,
        metadata: { version: 1 },
        snapshot: { title: 'First' },
      });
    }
  );

  apiTest(
    'returns 404 for an unknown version',
    async ({ apiClient, samlAuth, esClient, config }) => {
      const id = createId('history-unknown-change');
      const headers = await getHeaders(samlAuth);
      await createVersions({ apiClient, esClient, config, headers, id, titles: ['Only'] });

      const res = await apiClient.get(`${historyUrl(id)}/does-not-exist`, {
        headers,
        responseType: 'json',
      });

      expect(res).toHaveStatusCode(404);
    }
  );

  apiTest(
    'restores a version as a new update',
    async ({ apiClient, samlAuth, esClient, config }) => {
      const id = createId('history-restore');
      const headers = await getHeaders(samlAuth);
      await createVersions({
        apiClient,
        esClient,
        config,
        headers,
        id,
        titles: ['Original', 'Edited'],
      });
      const before = await apiClient.get(historyUrl(id), { headers, responseType: 'json' });
      const original = before.body.items.find((item: HistoryItem) => item.metadata.version === 1);

      const restore = await apiClient.post(`${historyUrl(id)}/${original.id}/_restore`, {
        headers,
        responseType: 'json',
      });

      expect(restore).toHaveStatusCode(200);
      expect(restore.body.id).toBe(id);
      expect(restore.body.data.title).toBe('Original');

      const current = await apiClient.get(`${DISCOVER_SESSION_INTERNAL_API_BASE_PATH}/${id}`, {
        headers,
        responseType: 'json',
      });
      expect(current.body.data.title).toBe('Original');

      // The restore keeps every version: it is recorded as a new one pointing at the source
      const after = await apiClient.get(historyUrl(id), { headers, responseType: 'json' });
      expect(after.body.total).toBe(3);
      expect(after.body.items[0]).toMatchObject({
        isCurrent: true,
        metadata: { version: 3 },
        comment: 'Restored from v1',
      });
    }
  );

  apiTest(
    'returns 404 when restoring an unknown version',
    async ({ apiClient, samlAuth, esClient, config }) => {
      const id = createId('history-restore-unknown');
      const headers = await getHeaders(samlAuth);
      await createVersions({ apiClient, esClient, config, headers, id, titles: ['Only'] });

      const res = await apiClient.post(`${historyUrl(id)}/does-not-exist/_restore`, {
        headers,
        responseType: 'json',
      });

      expect(res).toHaveStatusCode(404);
    }
  );

  apiTest(
    'does not let a read-only user restore a version',
    async ({ apiClient, samlAuth, esClient, config }) => {
      const id = createId('history-restore-readonly');
      const writerHeaders = await getHeaders(samlAuth, 'all');
      await createVersions({
        apiClient,
        esClient,
        config,
        headers: writerHeaders,
        id,
        titles: ['v1', 'v2'],
      });
      const list = await apiClient.get(historyUrl(id), {
        headers: writerHeaders,
        responseType: 'json',
      });
      const first = list.body.items.find((item: HistoryItem) => item.metadata.version === 1);

      const readerHeaders = await getHeaders(samlAuth, 'read');
      const res = await apiClient.post(`${historyUrl(id)}/${first.id}/_restore`, {
        headers: readerHeaders,
        responseType: 'json',
      });

      expect(res).toHaveStatusCode(403);
      const current = await apiClient.get(`${DISCOVER_SESSION_INTERNAL_API_BASE_PATH}/${id}`, {
        headers: writerHeaders,
        responseType: 'json',
      });
      expect(current.body.data.title).toBe('v2');
    }
  );
});
