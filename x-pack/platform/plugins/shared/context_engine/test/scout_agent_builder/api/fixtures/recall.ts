/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { RecallResult, RememberSessionMemoryResponse } from '@kbn/context-engine-common';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID } from '@kbn/management-settings-ids';
import type { EsClient, KbnClient } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import {
  describeIncompleteDelete,
  SESSION_MEMORY_DATA_STREAM,
} from '../../../../scripts/memory_smoke/cleanup';
import {
  AI_INDEX_COLLECTION_PATH,
  API_HEADERS,
  SESSION_EVENTS_SAVE_PATH,
  SESSION_MEMORY_FORGET_PATH,
  SESSION_MEMORY_REMEMBER_PATH,
} from './constants';
import { registerAiIndex } from './helpers';
import { storedKi } from './ki';

const SESSION_STREAMS = ['.context-engine-session-events', SESSION_MEMORY_DATA_STREAM];
const MODEL_WARM_UP_TIMEOUT_MS = 5 * 60_000;
const MEMORY_WRITE_TIMEOUT_MS = 60_000;
export const RECALL_SETUP_TIMEOUT_MS = MODEL_WARM_UP_TIMEOUT_MS + MEMORY_WRITE_TIMEOUT_MS + 60_000;

const enableMemory = async (kbnClient: KbnClient, cleanup: AsyncDisposableStack) => {
  const path = '/internal/kibana/global_settings';
  const setting = CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID;
  const { data } = await kbnClient.request<{ settings: Record<string, { userValue?: boolean }> }>({
    method: 'GET',
    path,
  });
  const previous = data.settings?.[setting]?.userValue;
  if (previous === true) {
    return;
  }
  await kbnClient.uiSettings.updateGlobal({ [setting]: true });
  cleanup.defer(async () => {
    if (previous === undefined) {
      await kbnClient.request({ method: 'DELETE', path: `${path}/${setting}` });
    } else {
      await kbnClient.uiSettings.updateGlobal({ [setting]: previous });
    }
    await kbnClient.uiSettings.waitForEventualCacheRefresh();
  });
  await kbnClient.uiSettings.waitForEventualCacheRefresh();
};

interface RecallSetup {
  esClient: EsClient;
  kbnClient: KbnClient;
  readerApiKeyId: string;
  cleanup: AsyncDisposableStack;
}

// Only the setup client can refresh and remove the test sessions from the restricted streams.
const createSessionClient = async (
  { esClient, cleanup }: RecallSetup,
  username: string,
  sessionIds: string[]
) => {
  const password = randomUUID();
  await esClient.security.putRole({
    name: username,
    indices: [
      {
        names: SESSION_STREAMS,
        privileges: ['read', 'delete', 'maintenance'],
        allow_restricted_indices: true,
      },
    ],
  });
  cleanup.defer(async () => {
    await esClient.security.deleteRole({ name: username });
  });
  await esClient.security.putUser({ username, password, roles: [username] });
  cleanup.defer(async () => {
    await esClient.security.deleteUser({ username });
  });

  const client = esClient.child({
    auth: { username, password },
    headers: { 'x-elastic-product-origin': 'kibana' },
  });
  cleanup.defer(async () => {
    await client.indices.refresh({ index: SESSION_STREAMS, ignore_unavailable: true });
    const result = await client.deleteByQuery({
      index: SESSION_STREAMS,
      ignore_unavailable: true,
      query: { terms: { session_id: sessionIds } },
      refresh: true,
    });
    expect(describeIncompleteDelete(result)).toBeUndefined();
  });
  return client;
};

/** Creates an isolated recall scenario with one eligible result per store for the caller. */
export const createRecallScenario = () => {
  const runId = randomUUID().slice(0, 8);
  const spaceId = `ce-recall-${runId}`;
  const aiIndexId = `scout-recall-${runId}`;
  const index = `ai-index-idx-${aiIndexId}`;
  const otherUserId = `other-user-${runId}`;
  const eventSession = `events-${runId}`;
  const memorySession = `memory-${runId}`;
  const aiSource = `ai_index:${aiIndexId}` as const;
  const event = {
    id: 'event-1',
    type: 'user' as const,
    turn_id: 'turn-1',
    event_at: new Date().toISOString(),
    content: 'Why did checkout latency increase?',
  };
  const memoryContent = 'Roll back the deploy if checkout latency exceeds 800 ms.';
  const occurredAt = new Date(Date.now() - 30_000).toISOString();
  const otherUserContent = 'The other user monitors checkout latency.';
  const activeKi = storedKi({
    id: 'active',
    content: 'A connection pool limit increased checkout latency.',
  });

  const seedAiIndex = async ({ esClient, kbnClient, cleanup }: RecallSetup) => {
    await esClient.indices.create({ index });
    cleanup.defer(async () => {
      await esClient.indices.delete({ index }, { ignore: [404] });
    });
    const collection = `/s/${spaceId}/${AI_INDEX_COLLECTION_PATH}`;
    await kbnClient.request({
      method: 'POST',
      path: collection,
      headers: API_HEADERS,
      body: registerAiIndex(aiIndexId, { type: 'index', value: index }),
    });
    cleanup.defer(async () => {
      await kbnClient.request({
        method: 'DELETE',
        path: `${collection}/${aiIndexId}`,
        headers: API_HEADERS,
      });
    });

    // The first semantic write may start a model download. Wait before submitting async memories.
    const indicators = [
      activeKi,
      storedKi({ id: 'deleted', content: 'Deleted checkout latency note.', status: 'deleted' }),
      {
        ...storedKi({ id: 'expired', content: 'Expired checkout latency note.' }),
        expires_at: '2000-01-01T00:00:00Z',
      },
    ];
    await expect
      .poll(
        async () => {
          const response = await esClient.bulk({
            refresh: true,
            operations: indicators.flatMap((ki) => [{ index: { _index: index, _id: ki.id } }, ki]),
          });
          const errors = response.items.flatMap(({ index: item }) => item?.error ?? []);
          if (
            errors.some(
              (error) => !JSON.stringify(error).includes('download task is currently running')
            )
          ) {
            throw new Error(`Could not index knowledge indicators: ${JSON.stringify(errors)}`);
          }
          return errors;
        },
        { timeout: MODEL_WARM_UP_TIMEOUT_MS, intervals: [5_000] }
      )
      .toStrictEqual([]);
  };

  const seedSessions = async (params: RecallSetup, callerId: string) => {
    const { kbnClient } = params;
    const client = await createSessionClient(params, spaceId, [eventSession, memorySession]);
    const { data } = await kbnClient.request({
      method: 'POST',
      path: `/s/${spaceId}/${SESSION_EVENTS_SAVE_PATH}`,
      headers: API_HEADERS,
      body: { user_id: callerId, session_id: eventSession, events: [event] },
    });
    expect(data).toStrictEqual({ results: [{ id: event.id, status: 'created' }] });

    const remember = async (userId: string, content: string, space = spaceId) => {
      const response = await kbnClient.request<RememberSessionMemoryResponse>({
        method: 'POST',
        path: `/s/${space}/${SESSION_MEMORY_REMEMBER_PATH}`,
        headers: API_HEADERS,
        body: { user_id: userId, session_id: memorySession, content, occurred_at: occurredAt },
      });
      return response.data.id;
    };
    const memoryId = await remember(callerId, memoryContent);
    const otherMemoryId = await remember(otherUserId, otherUserContent);
    const forgottenId = await remember(callerId, 'Forget this checkout latency note.');
    const defaultSpaceMemoryId = await remember(
      callerId,
      'Checkout latency in another space.',
      DEFAULT_SPACE_ID
    );
    const ids = [memoryId, otherMemoryId, forgottenId, defaultSpaceMemoryId];

    // _remember writes in the background. The first write also creates the stream.
    await expect
      .poll(
        async () => {
          const { count } = await client.count(
            {
              index: SESSION_MEMORY_DATA_STREAM,
              ignore_unavailable: true,
              query: { terms: { id: ids } },
            },
            { ignore: [503] }
          );
          return count;
        },
        { timeout: MEMORY_WRITE_TIMEOUT_MS }
      )
      .toBe(ids.length);

    const forgotten = await kbnClient.request({
      method: 'POST',
      path: `/s/${spaceId}/${SESSION_MEMORY_FORGET_PATH}`,
      headers: API_HEADERS,
      body: { user_id: callerId, ids: [forgottenId] },
    });
    expect(forgotten.data).toStrictEqual({ results: [{ id: forgottenId, outcome: 'forgotten' }] });
    await client.indices.refresh({ index: SESSION_STREAMS });
    return { memoryId, otherMemoryId };
  };

  const setup = async (params: RecallSetup) => {
    const { esClient, kbnClient, readerApiKeyId, cleanup } = params;
    const { api_keys: keys } = await esClient.security.getApiKey({
      id: readerApiKeyId,
      with_profile_uid: true,
    });
    const callerId = keys[0]?.profile_uid;
    if (!callerId) {
      throw new Error('Expected the recall reader to have a user profile');
    }

    await enableMemory(kbnClient, cleanup);
    await kbnClient.spaces.create({ id: spaceId, name: spaceId });
    cleanup.defer(async () => {
      await kbnClient.spaces.delete(spaceId);
    });
    await seedAiIndex(params);
    const { memoryId, otherMemoryId } = await seedSessions(params, callerId);

    const memory = {
      id: memoryId,
      source: 'session_memory',
      session_id: memorySession,
      date: occurredAt,
      content: memoryContent,
    } as const;
    return {
      memory,
      otherMemory: { ...memory, id: otherMemoryId, content: otherUserContent },
      event: {
        id: event.id,
        source: 'session_events',
        session_id: eventSession,
        role: event.type,
        date: event.event_at,
        content: event.content,
      },
      ki: {
        id: activeKi.id,
        source: aiSource,
        date: activeKi['@timestamp'],
        content: activeKi.content,
      },
    } satisfies Record<string, RecallResult>;
  };

  return { setup, spaceId, index, aiSource, otherUserId, eventSession, memorySession };
};
