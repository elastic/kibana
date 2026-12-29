/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import {
  ConversationAccessControlMode,
  ConversationAccessControlRole,
} from '@kbn/agent-builder-common';
import {
  CHAT_ATTACHMENT_BINARIES_FILE_KIND,
  CHAT_ATTACHMENT_IMAGES_FILE_KIND,
} from '@kbn/agent-builder-common/attachments';
import { AGENT_BUILDER_THREADS_SETTING_ID } from '@kbn/management-settings-ids';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import {
  apiTest,
  API_AGENT_BUILDER,
  CHAT_CONVERSATIONS_INDEX,
  COMMON_HEADERS,
  ELASTIC_API_VERSION,
  INTERNAL_AGENT_BUILDER,
  spaceUrl,
} from '../fixtures';

const TEST_PREFIX = 'chat-files-sharing-test';
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);
const PDF_BYTES = Buffer.from(
  '%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 3 3]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF'
);

interface TestUser {
  username: string;
  password: string;
}

type Headers = Record<string, string>;

apiTest.describe(
  'Agent Builder — chat files follow access to the conversation that holds them',
  { tag: [...tags.stateful.classic] },
  () => {
    const testRunId = randomUUID();
    const spaceId = `${TEST_PREFIX}-space-${testRunId}`;
    const roleName = `${TEST_PREFIX}-role-${testRunId}`;
    const testUser = (name: string): TestUser => ({
      username: `${TEST_PREFIX}-${name}-${testRunId}`,
      password: `${name}-password`,
    });

    // The uploader, a user the conversation is shared with, and a stranger to both.
    const owner = testUser('owner');
    const member = testUser('member');
    const stranger = testUser('stranger');
    const users = [owner, member, stranger];
    const fileIds: string[] = [];

    const headersFor = ({ username, password }: TestUser): Headers => ({
      ...COMMON_HEADERS,
      Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
      'elastic-api-version': ELASTIC_API_VERSION,
    });
    const filesPath = (kind: string) => spaceUrl(`/api/files/files/${kind}`, spaceId);
    const conversationsPath = spaceUrl(`${API_AGENT_BUILDER}/conversations`, spaceId);
    const chatFilePath = (fileId: string, conversationId?: string) =>
      spaceUrl(
        `${INTERNAL_AGENT_BUILDER}/chat_files/${encodeURIComponent(fileId)}${
          conversationId ? `?conversation_id=${encodeURIComponent(conversationId)}` : ''
        }`,
        spaceId
      );

    apiTest.beforeAll(async ({ esClient, kbnClient }) => {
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

      await kbnClient.request({
        method: 'PUT',
        path: `/api/security/role/${encodeURIComponent(roleName)}`,
        headers: publicHeaders,
        body: {
          elasticsearch: { cluster: [], indices: [], run_as: [] },
          kibana: [{ base: [], feature: { agentBuilder: ['minimal_read'] }, spaces: [spaceId] }],
        },
      });
      for (const { username, password } of users) {
        await esClient.security.putUser({ username, password, roles: [roleName] });
      }
    });

    apiTest.afterAll(async ({ apiClient, esClient, kbnClient, requestAuth }) => {
      if (fileIds.length > 0) {
        const admin = await requestAuth.getApiKey('admin');
        await apiClient.delete(spaceUrl('/api/files/blobs', spaceId), {
          headers: { ...COMMON_HEADERS, ...admin.apiKeyHeader },
          body: { ids: fileIds },
          responseType: 'json',
        });
      }

      await esClient.deleteByQuery({
        index: CHAT_CONVERSATIONS_INDEX,
        query: { term: { space: spaceId } },
        wait_for_completion: true,
        refresh: true,
        conflicts: 'proceed',
        ignore_unavailable: true,
      });

      for (const { username } of users) {
        await esClient.security.deleteUser({ username }, { ignore: [404] });
      }

      const publicHeaders = { 'elastic-api-version': ELASTIC_API_VERSION };
      await kbnClient.request({
        method: 'DELETE',
        path: `/api/security/role/${encodeURIComponent(roleName)}`,
        headers: publicHeaders,
        ignoreErrors: [404],
      });
      await kbnClient.request({
        method: 'DELETE',
        path: `/api/spaces/space/${encodeURIComponent(spaceId)}`,
        headers: publicHeaders,
        ignoreErrors: [404],
      });
    });

    apiTest(
      'a member reads the files only while the conversation is shared, and never attaches them',
      async ({ apiClient }) => {
        const upload = async (kind: string, mimeType: string, bytes: Buffer): Promise<string> => {
          const created = await apiClient.post(filesPath(kind), {
            headers: headersFor(owner),
            body: { name: 'file', mimeType },
            responseType: 'json',
          });
          expect(created).toHaveStatusCode(200);
          const { id } = (created.body as { file: { id: string } }).file;
          fileIds.push(id);

          const uploaded = await apiClient.put(`${filesPath(kind)}/${id}/blob`, {
            headers: { ...headersFor(owner), 'Content-Type': mimeType },
            body: bytes,
            responseType: 'json',
          });
          expect(uploaded).toHaveStatusCode(200);
          return id;
        };

        const createConversation = async (user: TestUser) => {
          const response = await apiClient.post(conversationsPath, {
            headers: headersFor(user),
            body: {},
            responseType: 'json',
          });
          expect(response).toHaveStatusCode(200);
          return response.body as { id: string; user: { id: string } };
        };

        const attach = (user: TestUser, conversationId: string, attachment: object) =>
          apiClient.post(`${conversationsPath}/${encodeURIComponent(conversationId)}/attachments`, {
            headers: headersFor(user),
            body: attachment,
            responseType: 'json',
          });

        const imageAttachment = (fileId: string) => ({
          type: 'image',
          data: { file_id: fileId, name: 'pixel.png', mime_type: 'image/png' },
        });

        const read = (user: TestUser, fileId: string, conversationId?: string) =>
          apiClient.get(chatFilePath(fileId, conversationId), {
            headers: headersFor(user),
            responseType: 'buffer',
          });

        const expectBytes = async (
          user: TestUser,
          fileId: string,
          conversationId: string,
          bytes: Buffer
        ) => {
          const response = await read(user, fileId, conversationId);
          expect(response).toHaveStatusCode(200);
          expect(Buffer.compare(response.body as Buffer, bytes)).toBe(0);
        };

        const share = (conversationId: string, body: object) =>
          apiClient.put(
            `${conversationsPath}/${encodeURIComponent(conversationId)}/access_control`,
            {
              headers: headersFor(owner),
              body,
              responseType: 'json',
            }
          );

        let imageId: string;
        let pdfId: string;
        let threadImageId: string;
        let parentId: string;
        let threadId: string;
        let memberConversationId: string;
        let memberId: string;

        await apiTest.step('the owner attaches files to a conversation and a thread', async () => {
          imageId = await upload(CHAT_ATTACHMENT_IMAGES_FILE_KIND, 'image/png', PNG_BYTES);
          pdfId = await upload(CHAT_ATTACHMENT_BINARIES_FILE_KIND, 'application/pdf', PDF_BYTES);
          threadImageId = await upload(CHAT_ATTACHMENT_IMAGES_FILE_KIND, 'image/png', PNG_BYTES);

          ({ id: parentId } = await createConversation(owner));
          expect(await attach(owner, parentId, imageAttachment(imageId))).toHaveStatusCode(200);
          expect(
            await attach(owner, parentId, {
              type: 'binary',
              data: {
                file_id: pdfId,
                name: 'doc.pdf',
                mime_type: 'application/pdf',
                text: 'Test content',
              },
            })
          ).toHaveStatusCode(200);

          const thread = await apiClient.post(
            spaceUrl(
              `${INTERNAL_AGENT_BUILDER}/conversations/${encodeURIComponent(parentId)}/threads`,
              spaceId
            ),
            { headers: headersFor(owner), body: {}, responseType: 'json' }
          );
          expect(thread).toHaveStatusCode(200);
          threadId = (thread.body as { id: string }).id;
          expect(await attach(owner, threadId, imageAttachment(threadImageId))).toHaveStatusCode(
            200
          );

          // A user's stable id is only observable as the owner of a conversation.
          ({
            id: memberConversationId,
            user: { id: memberId },
          } = await createConversation(member));
        });

        await apiTest.step('before sharing, the member reads nothing', async () => {
          for (const fileId of [imageId, pdfId]) {
            expect(await read(member, fileId, parentId)).toHaveStatusCode(404);
          }
          expect(await read(member, imageId, threadId)).toHaveStatusCode(404);
        });

        await apiTest.step('shared, the member reads the files of the conversation', async () => {
          expect(
            await share(parentId, {
              access_mode: ConversationAccessControlMode.Private,
              entries: [{ type: 'user', id: memberId, role: ConversationAccessControlRole.Member }],
            })
          ).toHaveStatusCode(200);

          await expectBytes(member, imageId, parentId, PNG_BYTES);
          await expectBytes(member, pdfId, parentId, PDF_BYTES);
          // A thread shows the files of its parent, and its own.
          await expectBytes(member, imageId, threadId, PNG_BYTES);
          await expectBytes(member, threadImageId, threadId, PNG_BYTES);
          // A parent doesn't show the files of its thread.
          expect(await read(member, threadImageId, parentId)).toHaveStatusCode(404);
          // Only the conversation that holds the file grants access to it.
          expect(await read(member, imageId)).toHaveStatusCode(404);
          expect(await read(member, imageId, memberConversationId)).toHaveStatusCode(404);
          expect(await read(stranger, imageId, parentId)).toHaveStatusCode(404);
        });

        await apiTest.step("the member can't attach the owner's files", async () => {
          expect(await attach(member, parentId, imageAttachment(imageId))).toHaveStatusCode(400);
          expect(
            await attach(member, memberConversationId, imageAttachment(imageId))
          ).toHaveStatusCode(400);
        });

        await apiTest.step('after revoking, the member reads nothing again', async () => {
          expect(
            await share(parentId, {
              access_mode: ConversationAccessControlMode.Private,
              entries: [],
            })
          ).toHaveStatusCode(200);

          for (const fileId of [imageId, pdfId]) {
            expect(await read(member, fileId, parentId)).toHaveStatusCode(404);
          }
          expect(await read(member, imageId, threadId)).toHaveStatusCode(404);
          expect(await read(member, threadImageId, threadId)).toHaveStatusCode(404);
        });
      }
    );
  }
);
