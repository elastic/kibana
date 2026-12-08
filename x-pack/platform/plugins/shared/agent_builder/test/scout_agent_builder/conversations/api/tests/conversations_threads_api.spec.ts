/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { createLlmProxy, type LlmProxy } from '@kbn/ftr-llm-proxy';
import { AGENT_BUILDER_THREADS_SETTING_ID } from '@kbn/management-settings-ids';
import { TimelineEventType } from '@kbn/agent-builder-common';
import {
  createGenAiConnectorForProxy,
  deleteConnectorById,
} from '../../../../scout_agent_builder_shared/lib/connector_kbn';
import { setupAgentDirectAnswer } from '../../../../scout_agent_builder_shared/lib/proxy_scenario';
import type {
  CreateConversationResponse,
  CreateThreadResponse,
  GetConversationResponse,
  ListConversationsResponse,
  ListThreadsResponse,
} from '../../../../../common/http_api/conversations';
import { chatApiPath } from '../../../../../common/constants';
import { apiTest, API_AGENT_BUILDER, COMMON_HEADERS, INTERNAL_AGENT_BUILDER } from '../fixtures';

const CONVERSATIONS_PATH = `${API_AGENT_BUILDER}/conversations`;
const CONVERSATION_PATH = (id: string) => `${CONVERSATIONS_PATH}/${encodeURIComponent(id)}`;
const THREAD_PATH = (parentConversationId: string) =>
  `${INTERNAL_AGENT_BUILDER}/conversations/${encodeURIComponent(parentConversationId)}/threads`;
const PARENT_INPUT = 'What is wrong with host-1?';

apiTest.describe(
  'Agent Builder — /internal/agent_builder/conversations/{parent_conversation_id}/threads',
  { tag: [...tags.stateful.classic, ...tags.serverless.search] },
  () => {
    let llmProxy: LlmProxy;
    let connectorId: string | undefined;
    let parentConversationId: string;
    let originalThreadsSetting: unknown;

    /** Conversations this suite creates, deleted in reverse order after it. */
    const createdIds: string[] = [];
    const track = (id: string) => {
      createdIds.push(id);
      return id;
    };

    apiTest.beforeAll(async ({ asAdmin, kbnClient, log }) => {
      originalThreadsSetting = await kbnClient.uiSettings.get(AGENT_BUILDER_THREADS_SETTING_ID);
      await kbnClient.uiSettings.update({ [AGENT_BUILDER_THREADS_SETTING_ID]: true });
      await kbnClient.uiSettings.waitForEventualCacheRefresh();

      llmProxy = await createLlmProxy(log);
      ({ id: connectorId } = await createGenAiConnectorForProxy(kbnClient, llmProxy));

      await setupAgentDirectAnswer({
        proxy: llmProxy,
        title: 'Parent',
        response: 'Host-1 is down',
      });
      const converse = await asAdmin.post(`${chatApiPath}/converse`, {
        body: { connector_id: connectorId, input: PARENT_INPUT },
        responseType: 'json',
      });
      expect(converse).toHaveStatusCode(200);
      parentConversationId = track((converse.body as GetConversationResponse).id);

      await llmProxy.waitForAllInterceptorsToHaveBeenCalled();
    });

    apiTest.afterAll(async ({ asAdmin, kbnClient }) => {
      try {
        const failedDeletes: string[] = [];

        for (const id of [...createdIds].reverse()) {
          const { statusCode } = await asAdmin.delete(CONVERSATION_PATH(id));

          if (statusCode !== 200 && statusCode !== 404) {
            failedDeletes.push(`${id} (${statusCode})`);
          }
        }

        llmProxy?.close();

        if (connectorId) {
          await deleteConnectorById(kbnClient, connectorId);
        }

        expect(failedDeletes).toStrictEqual([]);
      } finally {
        if (originalThreadsSetting === undefined) {
          await kbnClient.uiSettings.unset(AGENT_BUILDER_THREADS_SETTING_ID);
        } else {
          await kbnClient.uiSettings.update({
            [AGENT_BUILDER_THREADS_SETTING_ID]: originalThreadsSetting as boolean,
          });
        }
      }
    });

    apiTest(
      'creates an empty thread with the parent history, and records it on the parent',
      async ({ asAdmin }) => {
        const created = await asAdmin.post(THREAD_PATH(parentConversationId), {
          body: { title: 'Side question' },
          responseType: 'json',
        });
        expect(created).toHaveStatusCode(200);

        const { id: threadId } = created.body as CreateThreadResponse;
        track(threadId);

        const thread = await asAdmin.get(CONVERSATION_PATH(threadId), { responseType: 'json' });
        expect(thread).toHaveStatusCode(200);

        const {
          title,
          events,
          parent_conversation: parentLink,
        } = thread.body as GetConversationResponse;
        expect(title).toBe('Side question');
        expect(events?.[0].type).toBe(TimelineEventType.threadStarted);
        expect(events?.some(({ type }) => type === TimelineEventType.userMessage)).toBe(false);
        expect(parentLink).toStrictEqual({ id: parentConversationId, relation: 'thread' });

        const parent = await asAdmin.get(CONVERSATION_PATH(parentConversationId), {
          responseType: 'json',
        });
        const threadCreated = (parent.body as GetConversationResponse).events?.find(
          ({ type, data }) =>
            type === TimelineEventType.threadCreated &&
            (data as { conversation_id: string }).conversation_id === threadId
        );
        expect(threadCreated).toBeDefined();
      }
    );

    apiTest('a resend answers 409 and records the thread once', async ({ asAdmin }) => {
      const threadId = uuidv4();
      const body = { conversation_id: threadId };

      expect(await asAdmin.post(THREAD_PATH(parentConversationId), { body })).toHaveStatusCode(200);
      track(threadId);
      expect(await asAdmin.post(THREAD_PATH(parentConversationId), { body })).toHaveStatusCode(409);

      const parent = await asAdmin.get(CONVERSATION_PATH(parentConversationId), {
        responseType: 'json',
      });
      const recorded = (parent.body as GetConversationResponse).events?.filter(
        ({ type, data }) =>
          type === TimelineEventType.threadCreated &&
          (data as { conversation_id: string }).conversation_id === threadId
      );
      expect(recorded).toHaveLength(1);
    });

    apiTest(
      'starts no run, and answers a converse on the thread with the parent history',
      async ({ asAdmin }) => {
        const threadId = uuidv4();
        const threadInput = 'Why is the disk full?';

        const created = await asAdmin.post(THREAD_PATH(parentConversationId), {
          body: { conversation_id: threadId },
          responseType: 'json',
        });
        expect(created).toHaveStatusCode(200);
        track(threadId);

        const { events } = created.body as CreateThreadResponse;
        expect(events?.map(({ type }) => type)).toStrictEqual([TimelineEventType.threadStarted]);

        const requestsBefore = llmProxy.interceptedRequests.length;
        await setupAgentDirectAnswer({ proxy: llmProxy, title: 'Thread', response: 'Disk full' });

        const converse = await asAdmin.post(`${chatApiPath}/converse`, {
          body: { conversation_id: threadId, input: threadInput, connector_id: connectorId },
          responseType: 'json',
        });
        expect(converse).toHaveStatusCode(200);
        await llmProxy.waitForAllInterceptorsToHaveBeenCalled();

        const answerRequest = llmProxy.interceptedRequests
          .slice(requestsBefore)
          .find(({ matchingInterceptorName }) => matchingInterceptorName !== 'set_title');
        const messages = JSON.stringify(answerRequest?.requestBody.messages);
        expect(messages).toContain(PARENT_INPUT);
        expect(messages).toContain(threadInput);

        const thread = await asAdmin.get(CONVERSATION_PATH(threadId), { responseType: 'json' });
        const answer = (thread.body as GetConversationResponse).events?.find(
          ({ type }) => type === TimelineEventType.executionTerminated
        );
        expect(answer?.data).toMatchObject({
          outcome: { type: 'responded', response: { message: 'Disk full' } },
        });
      }
    );

    apiTest(
      'lists a thread with its first message, its message count and its status',
      async ({ asAdmin }) => {
        const threadId = uuidv4();
        const threadInput = 'Is the disk full?';

        expect(
          await asAdmin.post(THREAD_PATH(parentConversationId), {
            body: { conversation_id: threadId },
          })
        ).toHaveStatusCode(200);
        track(threadId);

        await setupAgentDirectAnswer({ proxy: llmProxy, title: 'Thread', response: 'It is' });
        const converse = await asAdmin.post(`${chatApiPath}/converse`, {
          body: { conversation_id: threadId, input: threadInput, connector_id: connectorId },
        });
        expect(converse).toHaveStatusCode(200);
        await llmProxy.waitForAllInterceptorsToHaveBeenCalled();

        const summaryOfThread = async () => {
          const listed = await asAdmin.get(THREAD_PATH(parentConversationId), {
            responseType: 'json',
          });

          return (listed.body as ListThreadsResponse).results?.find(({ id }) => id === threadId);
        };

        await expect.poll(async () => (await summaryOfThread())?.message_count).toBe(2);

        const summary = await summaryOfThread();
        expect(summary?.user_message).toMatchObject({
          type: TimelineEventType.userMessage,
          data: { message: threadInput },
        });
        expect(summary?.participant_count).toBe(1);
      }
    );

    apiTest(
      'lists a parent with its newest threads and their total, only with include_threads',
      async ({ asAdmin }) => {
        const parent = await asAdmin.post(CONVERSATIONS_PATH, { body: {}, responseType: 'json' });
        const parentId = track((parent.body as CreateConversationResponse).id);
        const threadIds: string[] = [];

        for (let index = 0; index < 6; index++) {
          const created = await asAdmin.post(THREAD_PATH(parentId), {
            body: { title: `Thread ${index}` },
            responseType: 'json',
          });
          expect(created).toHaveStatusCode(200);
          threadIds.push(track((created.body as CreateThreadResponse).id));
        }

        const rowOfParent = async (query: string) => {
          const list = await asAdmin.get(`${CONVERSATIONS_PATH}?${query}`, {
            responseType: 'json',
          });
          expect(list).toHaveStatusCode(200);

          return (list.body as ListConversationsResponse).results.find(({ id }) => id === parentId);
        };

        await expect
          .poll(async () => (await rowOfParent('include_threads=true'))?.threads?.total)
          .toBe(6);

        const withThreads = await rowOfParent('include_threads=true');
        expect(withThreads?.threads?.results.map(({ id }) => id)).toStrictEqual(
          [...threadIds].reverse().slice(0, 5)
        );

        const withoutThreads = await rowOfParent('per_page=100');
        expect(withoutThreads).toBeDefined();
        expect(withoutThreads?.threads).toBeUndefined();
      }
    );

    apiTest('a message in a thread moves its parent up the list', async ({ asAdmin }) => {
      const older = await asAdmin.post(CONVERSATIONS_PATH, { body: {}, responseType: 'json' });
      const olderId = track((older.body as CreateConversationResponse).id);

      const created = await asAdmin.post(THREAD_PATH(olderId), { body: {}, responseType: 'json' });
      const threadId = track((created.body as CreateThreadResponse).id);

      const newer = await asAdmin.post(CONVERSATIONS_PATH, { body: {}, responseType: 'json' });
      const newerId = track((newer.body as CreateConversationResponse).id);

      const olderIsListedFirst = async () => {
        const list = await asAdmin.get(CONVERSATIONS_PATH, { responseType: 'json' });
        const ids = (list.body as ListConversationsResponse).results.map(({ id }) => id);

        return ids.indexOf(olderId) < ids.indexOf(newerId);
      };

      await expect.poll(olderIsListedFirst).toBe(false);

      await setupAgentDirectAnswer({ proxy: llmProxy, title: 'Thread', response: 'Bumped' });
      const converse = await asAdmin.post(`${chatApiPath}/converse`, {
        body: { conversation_id: threadId, input: 'Move my parent', connector_id: connectorId },
        responseType: 'json',
      });
      expect(converse).toHaveStatusCode(200);
      await llmProxy.waitForAllInterceptorsToHaveBeenCalled();

      await expect.poll(olderIsListedFirst).toBe(true);
    });

    apiTest('creates a thread of a parent without events', async ({ asAdmin }) => {
      const empty = await asAdmin.post(CONVERSATIONS_PATH, { body: {}, responseType: 'json' });
      const emptyId = track((empty.body as CreateConversationResponse).id);
      const threadId = uuidv4();

      const created = await asAdmin.post(THREAD_PATH(emptyId), {
        body: { conversation_id: threadId },
      });
      expect(created).toHaveStatusCode(200);
      track(threadId);
    });

    apiTest('deleting the parent deletes its threads', async ({ asAdmin }) => {
      const parent = await asAdmin.post(CONVERSATIONS_PATH, { body: {}, responseType: 'json' });
      const deletedParentId = track((parent.body as CreateConversationResponse).id);
      const threadId = uuidv4();
      expect(
        await asAdmin.post(THREAD_PATH(deletedParentId), { body: { conversation_id: threadId } })
      ).toHaveStatusCode(200);
      track(threadId);

      expect(await asAdmin.delete(CONVERSATION_PATH(deletedParentId))).toHaveStatusCode(200);

      expect(await asAdmin.get(CONVERSATION_PATH(deletedParentId))).toHaveStatusCode(404);
      expect(await asAdmin.get(CONVERSATION_PATH(threadId))).toHaveStatusCode(404);
    });

    apiTest('refuses to start a thread from a thread', async ({ asAdmin }) => {
      const threadId = uuidv4();
      await asAdmin.post(THREAD_PATH(parentConversationId), {
        body: { conversation_id: threadId },
      });
      track(threadId);

      const nested = await asAdmin.post(THREAD_PATH(threadId), {
        body: { conversation_id: uuidv4() },
      });
      expect(nested).toHaveStatusCode(400);
      expect(await asAdmin.get(THREAD_PATH(threadId))).toHaveStatusCode(400);
    });

    apiTest('answers 404 for a missing parent', async ({ asAdmin }) => {
      const missing = await asAdmin.post(THREAD_PATH(uuidv4()), {
        body: { conversation_id: uuidv4() },
      });
      expect(missing).toHaveStatusCode(404);
    });

    apiTest(
      'answers 404 to another user for a private parent they cannot converse on',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

        const forbidden = await apiClient.post(THREAD_PATH(parentConversationId), {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
          body: { conversation_id: uuidv4() },
        });
        expect(forbidden).toHaveStatusCode(404);

        const hidden = await apiClient.get(THREAD_PATH(parentConversationId), {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
        });
        expect(hidden).toHaveStatusCode(404);
      }
    );

    apiTest(
      'answers 400 for a cut at an event that is not an agent response',
      async ({ asAdmin }) => {
        const badCut = await asAdmin.post(THREAD_PATH(parentConversationId), {
          body: { conversation_id: uuidv4(), cut_event_id: 'not-an-event' },
        });
        expect(badCut).toHaveStatusCode(400);
      }
    );

    apiTest('answers 404 while the threads setting is off', async ({ asAdmin, kbnClient }) => {
      await kbnClient.uiSettings.update({ [AGENT_BUILDER_THREADS_SETTING_ID]: false });
      await kbnClient.uiSettings.waitForEventualCacheRefresh();

      try {
        const off = await asAdmin.post(THREAD_PATH(parentConversationId), {
          body: { conversation_id: uuidv4() },
        });
        expect(off).toHaveStatusCode(404);
        expect(await asAdmin.get(THREAD_PATH(parentConversationId))).toHaveStatusCode(404);
      } finally {
        await kbnClient.uiSettings.update({ [AGENT_BUILDER_THREADS_SETTING_ID]: true });
        await kbnClient.uiSettings.waitForEventualCacheRefresh();
      }
    });
  }
);
