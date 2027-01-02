/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import type {
  RecallJsonResponse,
  RecallRequest,
  RecallResponse,
  RecallYamlResponse,
} from '@kbn/context-engine-common';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { ApiClientFixture, RoleApiCredentials } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest, testData } from '../fixtures';
import { createRecallScenario, RECALL_SETUP_TIMEOUT_MS } from '../fixtures/recall';

const { API_HEADERS, RECALL_PATH } = testData;

apiTest.describe('context engine recall API', { tag: tags.stateful.classic }, () => {
  const scenario = createRecallScenario();
  const { spaceId, index, eventSession, memorySession, otherUserId, aiSource } = scenario;
  const read = { base: [], feature: { contextEngine: ['read'] }, spaces: [spaceId] };
  const manage = { base: [], feature: { contextEngine: ['read', 'manage_memory'] } };
  const cleanup = new AsyncDisposableStack();
  let reader: RoleApiCredentials;
  let manager: RoleApiCredentials;
  let defaultSpaceManager: RoleApiCredentials;
  let expected: Awaited<ReturnType<typeof scenario.setup>>;

  apiTest.beforeAll(async ({ requestAuth, esClient, kbnClient }) => {
    apiTest.setTimeout(RECALL_SETUP_TIMEOUT_MS);
    reader = await requestAuth.getApiKeyForCustomRole({
      elasticsearch: { cluster: [], indices: [{ names: [index], privileges: ['read'] }] },
      kibana: [read],
    });
    manager = await requestAuth.getApiKeyForCustomRole({
      elasticsearch: { cluster: [], indices: [] },
      kibana: [{ ...manage, spaces: [spaceId] }],
    });
    defaultSpaceManager = await requestAuth.getApiKeyForCustomRole({
      elasticsearch: { cluster: [], indices: [] },
      kibana: [read, { ...manage, spaces: [DEFAULT_SPACE_ID] }],
    });

    expected = await scenario.setup({
      esClient,
      kbnClient,
      readerApiKeyId: reader.apiKey.id,
      cleanup,
    });
  });

  apiTest.afterAll(async () => {
    await cleanup.disposeAsync();
  });

  const recall = <TResponse extends RecallResponse = RecallResponse>(
    apiClient: ApiClientFixture,
    credentials: RoleApiCredentials,
    body: Omit<RecallRequest, 'query'>,
    path = `s/${spaceId}/${RECALL_PATH}`
  ) =>
    apiClient.post<TResponse>(path, {
      headers: { ...API_HEADERS, ...credentials.apiKeyHeader },
      responseType: 'json',
      body: { query: 'checkout latency', ...body },
    });

  // TODO(https://github.com/elastic/search-team/issues/17362): Disable reranking in this
  // space and assert all three matches together. For now each request has one candidate.
  const cases: Array<{
    name: string;
    include: RecallRequest['include'];
    session?: string;
    result: keyof typeof expected;
  }> = [
    { name: "the caller's event", include: ['session_events'], result: 'event' },
    {
      name: "only the caller's live memory in this space",
      include: ['session_memory'],
      result: 'memory',
    },
    {
      name: 'only the active, unexpired KI from the named index',
      include: [aiSource],
      result: 'ki',
    },
    { name: 'the KI across all readable AI indices', include: ['ai_index:*'], result: 'ki' },
    {
      name: 'the event when the memory is in another session',
      include: ['session_events', 'session_memory'],
      session: eventSession,
      result: 'event',
    },
    {
      name: 'the memory when the event is in another session',
      include: ['session_events', 'session_memory'],
      session: memorySession,
      result: 'memory',
    },
    {
      name: 'the KI when session_ids excludes the event',
      include: ['session_events', aiSource],
      session: memorySession,
      result: 'ki',
    },
    {
      name: 'the KI when session_ids excludes the memory',
      include: ['session_memory', aiSource],
      session: eventSession,
      result: 'ki',
    },
    {
      name: 'the KI when session_ids excludes both session stores',
      include: ['session_events', 'session_memory', aiSource],
      session: 'unrelated',
      result: 'ki',
    },
  ];

  for (const { name, include, session, result } of cases) {
    const body = { include, ...(session && { session_ids: [session] }) };

    apiTest(`recalls ${name} as JSON`, async ({ apiClient }) => {
      const response = await recall<RecallJsonResponse>(apiClient, reader, {
        ...body,
        format: 'json',
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body.took_ms).toBeGreaterThanOrEqual(0);
      expect(response.body.results).toStrictEqual([expected[result]]);
    });

    apiTest(`recalls ${name} as YAML by default`, async ({ apiClient }) => {
      const response = await recall<RecallYamlResponse>(apiClient, reader, body);
      expect(response).toHaveStatusCode(200);
      expect(response.body.took_ms).toBeGreaterThanOrEqual(0);
      expect(typeof response.body.context).toBe('string');
      expect(parse(response.body.context)).toStrictEqual({ results: [expected[result]] });
    });
  }

  apiTest('requires contextEngine:read in the request space', async ({ apiClient }) => {
    const response = await recall(apiClient, reader, { include: ['session_memory'] }, RECALL_PATH);
    expect(response).toHaveStatusCode(403);
  });

  apiTest(
    "requires manage_memory in this space to recall another user's memory",
    async ({ apiClient }) => {
      const body = {
        include: ['session_memory'],
        user_id: otherUserId,
        format: 'json',
      } satisfies Omit<RecallRequest, 'query'>;
      for (const credentials of [reader, defaultSpaceManager]) {
        const response = await recall(apiClient, credentials, body);
        expect(response).toHaveStatusCode(403);
        expect(response.body).toMatchObject({
          message: expect.stringContaining('contextEngine:manage_memory'),
        });
      }

      const response = await recall(apiClient, manager, body);
      expect(response).toHaveStatusCode(200);
      expect(response.body).toMatchObject({
        results: [expected.otherMemory],
      });
    }
  );

  apiTest(
    'returns no results when the caller cannot read the backing index',
    async ({ apiClient }) => {
      const response = await recall(apiClient, manager, { include: [aiSource], format: 'json' });
      expect(response).toHaveStatusCode(200);
      expect(response.body).toMatchObject({ results: [] });
    }
  );
});
