/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import {
  AgentAccessControlMode,
  AgentBuilderErrorCode,
  ConversationAccessControlMode,
  ConversationAccessControlRole,
  TimelineEventType,
} from '@kbn/agent-builder-common';
import { AGENT_BUILDER_THREADS_SETTING_ID } from '@kbn/management-settings-ids';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { createLlmProxy, type LlmProxy } from '@kbn/ftr-llm-proxy';
import type { ChatConverseResponse } from '../../../../../common/http_api/chat';
import type {
  CreateConversationResponse,
  CreateThreadResponse,
  GetConversationResponse,
} from '../../../../../common/http_api/conversations';
import { setupAgentDirectAnswer } from '../../../../scout_agent_builder_shared/lib/proxy_scenario';
import { chatApiPath, internalApiPath, publicApiPath } from '../../../../../common/constants';
import {
  apiTest,
  CHAT_CONVERSATIONS_INDEX,
  COMMON_HEADERS,
  ELASTIC_API_VERSION,
  spaceUrl,
} from '../fixtures';

const TEST_PREFIX = 'conversation-threads-access-test';

interface TestUser {
  roleName: string;
  username: string;
  password: string;
}

const basicAuthHeader = (username: string, password: string): Record<string, string> => ({
  Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
});

apiTest.describe(
  'Agent Builder — access to a thread through its parent',
  { tag: [...tags.stateful.classic] },
  () => {
    const testRunId = randomUUID();
    const spaceId = `${TEST_PREFIX}-space-${testRunId}`;
    const publicBase = spaceUrl(publicApiPath, spaceId);
    const internalBase = spaceUrl(internalApiPath, spaceId);
    const chatBase = spaceUrl(chatApiPath, spaceId);
    const agentId = `${TEST_PREFIX}-agent-${testRunId.slice(0, 8)}`;

    const testUser = (name: string): TestUser => ({
      roleName: `${TEST_PREFIX}-${name}-role-${testRunId}`,
      username: `${TEST_PREFIX}-${name}-${testRunId}`,
      password: `${name}-password`,
    });

    // The owner of the parents, a user they share one with, and a stranger to both.
    const owner = testUser('owner');
    const shared = testUser('shared');
    const stranger = testUser('stranger');
    const users = [owner, shared, stranger];

    let adminCookie: Record<string, string>;
    let llmProxy: LlmProxy;
    let connectorId: string;
    let parentConversationId: string;
    let threadId: string;

    const headersFor = (user: TestUser) => ({
      ...COMMON_HEADERS,
      ...basicAuthHeader(user.username, user.password),
      'elastic-api-version': ELASTIC_API_VERSION,
    });
    const adminHeaders = () => ({
      ...COMMON_HEADERS,
      ...adminCookie,
      'elastic-api-version': ELASTIC_API_VERSION,
    });

    const conversationUrl = (id: string) => `${publicBase}/conversations/${encodeURIComponent(id)}`;
    const internalConversationUrl = (id: string) =>
      `${internalBase}/conversations/${encodeURIComponent(id)}`;

    const createThreadAs = async (apiClient: any, user: TestUser, parent: string) => {
      const response = await apiClient.post(`${internalConversationUrl(parent)}/threads`, {
        headers: headersFor(user),
        body: {},
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);

      return (response.body as CreateThreadResponse).id;
    };

    const createConversationAs = async (
      apiClient: any,
      user: TestUser,
      accessMode = ConversationAccessControlMode.Private
    ) => {
      const response = await apiClient.post(`${publicBase}/conversations`, {
        headers: headersFor(user),
        body: { agent_id: agentId, access_control: { access_mode: accessMode } },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);

      return response.body as CreateConversationResponse;
    };

    apiTest.beforeAll(async ({ apiClient, samlAuth, kbnClient, log }) => {
      ({ cookieHeader: adminCookie } = await samlAuth.asInteractiveUser('admin'));
      llmProxy = await createLlmProxy(log);

      const publicHeaders = { 'elastic-api-version': ELASTIC_API_VERSION };

      await kbnClient.request({
        method: 'POST',
        path: '/api/spaces/space',
        headers: publicHeaders,
        body: { id: spaceId, name: spaceId, disabledFeatures: [] },
      });
      await kbnClient.uiSettings.update(
        { [AGENT_BUILDER_THREADS_SETTING_ID]: true },
        { space: spaceId }
      );
      await kbnClient.uiSettings.waitForEventualCacheRefresh();

      const connector = (await kbnClient.request({
        method: 'POST',
        path: `${spaceUrl('', spaceId)}/api/actions/connector`,
        headers: { 'kbn-xsrf': 'scout-agent-builder' },
        body: {
          name: 'llm-proxy',
          config: {
            apiProvider: 'OpenAI',
            apiUrl: `http://localhost:${llmProxy.getPort()}`,
            defaultModel: 'gpt-4',
          },
          secrets: { apiKey: 'myApiKey' },
          connector_type_id: '.gen-ai',
        },
      })) as { data: { id: string } };
      connectorId = connector.data.id;

      for (const user of users) {
        await kbnClient.request({
          method: 'PUT',
          path: `/api/security/role/${encodeURIComponent(user.roleName)}`,
          headers: publicHeaders,
          body: {
            elasticsearch: { cluster: ['monitor_inference'], indices: [], run_as: [] },
            kibana: [
              {
                base: [],
                feature: { agentBuilder: ['minimal_read', 'manage_agents'], actions: ['read'] },
                spaces: [spaceId],
              },
            ],
          },
        });
        await kbnClient.request({
          method: 'POST',
          path: `/internal/security/users/${encodeURIComponent(user.username)}`,
          headers: adminHeaders(),
          body: {
            username: user.username,
            password: user.password,
            roles: [user.roleName],
            full_name: user.username,
            enabled: true,
          },
        });
      }

      const agent = await apiClient.post(`${publicBase}/agents`, {
        headers: headersFor(owner),
        body: {
          id: agentId,
          name: 'Threads Access Test Agent',
          description: 'Fixture for access to threads through their parent',
          access_control: { access_mode: AgentAccessControlMode.Shared },
          configuration: { instructions: 'Respond directly to the user', tools: [] },
        },
        responseType: 'json',
      });
      expect(agent).toHaveStatusCode(200);

      // A parent with one answered round, so a thread copies history from it.
      await setupAgentDirectAnswer({
        proxy: llmProxy,
        title: 'Parent',
        response: 'Host-1 is down',
      });
      const parent = await apiClient.post(`${chatBase}/converse`, {
        headers: headersFor(owner),
        body: { agent_id: agentId, connector_id: connectorId, input: 'What is wrong with host-1?' },
        responseType: 'json',
      });
      expect(parent).toHaveStatusCode(200);
      await llmProxy.waitForAllInterceptorsToHaveBeenCalled();
      parentConversationId = (parent.body as ChatConverseResponse).id;

      // The stable user id of the shared user is only observable as the owner of a conversation.
      const { user: sharedUser } = await createConversationAs(apiClient, shared);

      const share = await apiClient.put(`${conversationUrl(parentConversationId)}/access_control`, {
        headers: headersFor(owner),
        body: {
          access_mode: ConversationAccessControlMode.Private,
          entries: [
            { type: 'user', id: sharedUser.id, role: ConversationAccessControlRole.Member },
          ],
        },
        responseType: 'json',
      });
      expect(share).toHaveStatusCode(200);

      threadId = await createThreadAs(apiClient, shared, parentConversationId);
    });

    apiTest.afterAll(async ({ apiClient, esClient, kbnClient }) => {
      await apiClient.delete(`${publicBase}/agents/${encodeURIComponent(agentId)}`, {
        headers: adminHeaders(),
      });
      await esClient.deleteByQuery({
        index: CHAT_CONVERSATIONS_INDEX,
        query: { term: { space: spaceId } },
        wait_for_completion: true,
        refresh: true,
        conflicts: 'proceed',
        ignore_unavailable: true,
      });
      llmProxy?.close();

      const deleteIfPresent = (path: string, headers: Record<string, string>) =>
        kbnClient.request({ method: 'DELETE', path, headers, ignoreErrors: [404] });

      for (const user of users) {
        await deleteIfPresent(
          `/internal/security/users/${encodeURIComponent(user.username)}`,
          adminHeaders()
        );
        await deleteIfPresent(`/api/security/role/${encodeURIComponent(user.roleName)}`, {
          'elastic-api-version': ELASTIC_API_VERSION,
        });
      }
      await deleteIfPresent(`/api/spaces/space/${encodeURIComponent(spaceId)}`, {
        'elastic-api-version': ELASTIC_API_VERSION,
      });
    });

    apiTest(
      'the owner, a shared user and a stranger read a thread as they read its parent',
      async ({ apiClient }) => {
        for (const [user, expectedStatus] of [
          [owner, 200],
          [shared, 200],
          [stranger, 404],
        ] as const) {
          for (const url of [
            (id: string) => conversationUrl(id),
            (id: string) => `${conversationUrl(id)}/attachments`,
          ]) {
            const parent = await apiClient.get(url(parentConversationId), {
              headers: headersFor(user),
            });
            const thread = await apiClient.get(url(threadId), { headers: headersFor(user) });

            expect(parent).toHaveStatusCode(expectedStatus);
            expect(thread).toHaveStatusCode(expectedStatus);
          }
        }
      }
    );

    apiTest(
      'a thread exposes only the cut parent turn before thread_started, in GET and in the sync converse response',
      async ({ apiClient }) => {
        const read = await apiClient.get(conversationUrl(threadId), {
          headers: headersFor(owner),
          responseType: 'json',
        });
        expect(read).toHaveStatusCode(200);
        const readEvents = (read.body as GetConversationResponse).events ?? [];
        expect(readEvents.at(-1)?.type).toBe(TimelineEventType.threadStarted);
        expect(readEvents.some(({ type }) => type === TimelineEventType.userMessage)).toBe(false);

        for (const user of [owner, shared]) {
          const converse = await apiClient.post(`${chatBase}/converse`, {
            headers: headersFor(user),
            body: { conversation_id: threadId, input: 'A note', trigger_mode: 'never' },
            responseType: 'json',
          });
          expect(converse).toHaveStatusCode(200);
          const converseEvents = (converse.body as ChatConverseResponse).events ?? [];
          const startedIndex = converseEvents.findIndex(
            ({ type }) => type === TimelineEventType.threadStarted
          );
          expect(startedIndex).toBeGreaterThan(0);
          expect(
            converseEvents
              .slice(0, startedIndex)
              .some(({ type }) => type === TimelineEventType.userMessage)
          ).toBe(false);
        }

        const strangerConverse = await apiClient.post(`${chatBase}/converse`, {
          headers: headersFor(stranger),
          body: { conversation_id: threadId, input: 'A note', trigger_mode: 'never' },
          responseType: 'json',
        });
        expect(strangerConverse).toHaveStatusCode(404);
      }
    );

    apiTest(
      "only the parent's owner renames a thread, not its creator in the parent's entries",
      async ({ apiClient }) => {
        for (const [user, expectedStatus] of [
          [shared, 404],
          [stranger, 404],
          [owner, 200],
        ] as const) {
          const rename = await apiClient.post(`${internalConversationUrl(threadId)}/_rename`, {
            headers: headersFor(user),
            body: { title: `Renamed by ${user.username}` },
            responseType: 'json',
          });
          expect(rename).toHaveStatusCode(expectedStatus);
        }

        const read = await apiClient.get(conversationUrl(threadId), {
          headers: headersFor(shared),
          responseType: 'json',
        });
        const { title, permissions } = read.body as GetConversationResponse;
        expect(title).toBe(`Renamed by ${owner.username}`);
        expect(permissions).toStrictEqual({
          rename: false,
          delete: false,
          update_access_control: false,
          feedback: true,
        });
      }
    );

    apiTest(
      'a direct delete and an access control write answer bad request to the owner, not found to a stranger',
      async ({ apiClient }) => {
        for (const [user, expectedStatus] of [
          [owner, 400],
          [stranger, 404],
        ] as const) {
          const remove = await apiClient.delete(conversationUrl(threadId), {
            headers: headersFor(user),
          });
          expect(remove).toHaveStatusCode(expectedStatus);

          const accessControl = await apiClient.put(`${conversationUrl(threadId)}/access_control`, {
            headers: headersFor(user),
            body: { access_mode: ConversationAccessControlMode.Public, entries: [] },
          });
          expect(accessControl).toHaveStatusCode(expectedStatus);
        }

        const read = await apiClient.get(conversationUrl(threadId), { headers: headersFor(owner) });
        expect(read).toHaveStatusCode(200);
      }
    );

    apiTest(
      "a thread shows its parent's access control and names the parent's owner",
      async ({ apiClient }) => {
        const parentRead = await apiClient.get(conversationUrl(parentConversationId), {
          headers: headersFor(owner),
          responseType: 'json',
        });
        const threadRead = await apiClient.get(conversationUrl(threadId), {
          headers: headersFor(shared),
          responseType: 'json',
        });
        expect(parentRead).toHaveStatusCode(200);
        expect(threadRead).toHaveStatusCode(200);

        const parent = parentRead.body as GetConversationResponse;
        const thread = threadRead.body as GetConversationResponse;
        expect(thread.access_control).toStrictEqual(parent.access_control);
        expect(thread.parent_conversation?.user).toStrictEqual(parent.user);
        expect(thread.user.id).not.toBe(parent.user.id);
      }
    );

    apiTest('a thread of a public conversation cannot be steered', async ({ apiClient }) => {
      const publicParent = await createConversationAs(
        apiClient,
        owner,
        ConversationAccessControlMode.Public
      );
      const publicThreadId = await createThreadAs(apiClient, stranger, publicParent.id);

      // Refused before the run is looked at, so no run needs to be active.
      const steer = await apiClient.post(`${internalConversationUrl(publicThreadId)}/_steer`, {
        headers: headersFor(stranger),
        body: { message: 'Use a table', event_id: randomUUID() },
        responseType: 'json',
      });
      expect(steer).toHaveStatusCode(409);
      expect((steer.body as { attributes: { code: string } }).attributes.code).toBe(
        AgentBuilderErrorCode.conversationNotSteerable
      );
    });

    apiTest(
      'deleting a parent deletes the threads other users started',
      async ({ apiClient, esClient }) => {
        const { id: privateParentId } = await createConversationAs(apiClient, owner);
        const { user: sharedUser } = await createConversationAs(apiClient, shared);

        const share = await apiClient.put(`${conversationUrl(privateParentId)}/access_control`, {
          headers: headersFor(owner),
          body: {
            access_mode: ConversationAccessControlMode.Private,
            entries: [
              { type: 'user', id: sharedUser.id, role: ConversationAccessControlRole.Member },
            ],
          },
        });
        expect(share).toHaveStatusCode(200);

        const sharedThreadId = await createThreadAs(apiClient, shared, privateParentId);

        const ownerDelete = await apiClient.delete(conversationUrl(privateParentId), {
          headers: headersFor(owner),
        });
        expect(ownerDelete).toHaveStatusCode(200);

        const publicParent = await createConversationAs(
          apiClient,
          owner,
          ConversationAccessControlMode.Public
        );
        const publicThreadId = await createThreadAs(apiClient, shared, publicParent.id);

        const adminDelete = await apiClient.delete(conversationUrl(publicParent.id), {
          headers: adminHeaders(),
        });
        expect(adminDelete).toHaveStatusCode(200);

        // Read the index directly: an API read of a thread whose parent is gone answers 404 either way.
        for (const id of [sharedThreadId, publicThreadId]) {
          expect(await esClient.exists({ index: CHAT_CONVERSATIONS_INDEX, id })).toBe(false);
        }
      }
    );
  }
);
