/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import {
  CHAT_ATTACHMENT_BINARIES_FILE_KIND,
  CHAT_ATTACHMENT_IMAGES_FILE_KIND,
} from '@kbn/agent-builder-common/attachments';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import {
  apiTest,
  API_AGENT_BUILDER,
  CHAT_CONVERSATIONS_INDEX,
  COMMON_HEADERS,
  ELASTIC_API_VERSION,
} from '../fixtures';

const TEST_PREFIX = 'chat-files-api-key-owner-test';
const CHAT_FILES_PATH = '/internal/agent_builder/chat_files';
const FILES_BULK_DELETE_PATH = '/api/files/blobs';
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

interface ChatFile {
  id: string;
  bytes: Buffer;
  attachment: { type: string; data: Record<string, string> };
}

const readSessionCookie = (setCookie: string | string[] | undefined): string => {
  const cookies = Array.isArray(setCookie) ? setCookie : [setCookie ?? ''];
  const sid = cookies.map((cookie) => cookie.split(';')[0]).find((pair) => pair.startsWith('sid='));

  expect(sid).toBeDefined();
  return sid as string;
};

apiTest.describe(
  'Agent Builder — chat files of a session user, used through their API key',
  { tag: [...tags.stateful.classic] },
  () => {
    const testRunId = randomUUID();
    const roleName = `${TEST_PREFIX}-role-${testRunId}`;
    const owner: TestUser = {
      username: `${TEST_PREFIX}-owner-${testRunId}`,
      password: 'owner-password',
    };
    const otherUser: TestUser = {
      username: `${TEST_PREFIX}-other-${testRunId}`,
      password: 'other-password',
    };
    const apiKeyIds: string[] = [];
    const fileIds: string[] = [];

    const sessionHeaders = (sid: string): Headers => ({
      ...COMMON_HEADERS,
      Cookie: sid,
      'elastic-api-version': ELASTIC_API_VERSION,
    });

    const apiKeyHeaders = (encoded: string): Headers => ({
      ...COMMON_HEADERS,
      Authorization: `ApiKey ${encoded}`,
      'elastic-api-version': ELASTIC_API_VERSION,
    });

    apiTest.beforeAll(async ({ esClient, kbnClient }) => {
      await kbnClient.request({
        method: 'PUT',
        path: `/api/security/role/${encodeURIComponent(roleName)}`,
        headers: { 'elastic-api-version': ELASTIC_API_VERSION },
        body: {
          elasticsearch: { cluster: ['manage_own_api_key'], indices: [], run_as: [] },
          kibana: [{ base: [], feature: { agentBuilder: ['minimal_read'] }, spaces: ['*'] }],
        },
      });

      for (const { username, password } of [owner, otherUser]) {
        await esClient.security.putUser({ username, password, roles: [roleName] });
      }
    });

    apiTest.afterAll(async ({ apiClient, esClient, kbnClient, requestAuth }) => {
      if (fileIds.length > 0) {
        const admin = await requestAuth.getApiKey('admin');
        await apiClient.delete(FILES_BULK_DELETE_PATH, {
          headers: { ...COMMON_HEADERS, ...admin.apiKeyHeader },
          body: { ids: fileIds },
          responseType: 'json',
        });
      }

      if (apiKeyIds.length > 0) {
        await esClient.security.invalidateApiKey({ ids: apiKeyIds });
      }

      await esClient.deleteByQuery({
        index: CHAT_CONVERSATIONS_INDEX,
        query: { terms: { user_name: [owner.username, otherUser.username] } },
        wait_for_completion: true,
        refresh: true,
        conflicts: 'proceed',
        ignore_unavailable: true,
      });

      for (const { username } of [owner, otherUser]) {
        await esClient.security.deleteUser({ username }, { ignore: [404] });
      }

      await kbnClient.request({
        method: 'DELETE',
        path: `/api/security/role/${encodeURIComponent(roleName)}`,
        headers: { 'elastic-api-version': ELASTIC_API_VERSION },
        ignoreErrors: [404],
      });
    });

    apiTest(
      "the uploader's API key can read and attach a file uploaded in a session; another user's key can't",
      async ({ apiClient }) => {
        const login = async ({ username, password }: TestUser): Promise<string> => {
          const response = await apiClient.post('/internal/security/login', {
            headers: COMMON_HEADERS,
            body: {
              providerType: 'basic',
              providerName: 'cloud-basic',
              currentURL: '/',
              params: { username, password },
            },
          });
          expect(response).toHaveStatusCode(200);

          return readSessionCookie(response.headers['set-cookie']);
        };

        const createApiKey = async (sid: string): Promise<string> => {
          const response = await apiClient.post('/internal/security/api_key', {
            headers: sessionHeaders(sid),
            body: { name: `${TEST_PREFIX}-${randomUUID()}`, role_descriptors: {} },
            responseType: 'json',
          });
          expect(response).toHaveStatusCode(200);

          const { id, encoded } = response.body as { id: string; encoded: string };
          apiKeyIds.push(id);
          return encoded;
        };

        const upload = async (
          headers: Headers,
          {
            kind,
            name,
            mimeType,
            bytes,
          }: { kind: string; name: string; mimeType: string; bytes: Buffer }
        ): Promise<{ id: string; uploaderProfileUid?: string }> => {
          const createRes = await apiClient.post(`/api/files/files/${kind}`, {
            headers,
            body: { name, mimeType },
            responseType: 'json',
          });
          expect(createRes).toHaveStatusCode(200);
          const { id, user } = (createRes.body as { file: { id: string; user?: { id?: string } } })
            .file;
          fileIds.push(id);

          const uploadRes = await apiClient.put(`/api/files/files/${kind}/${id}/blob`, {
            headers: { ...headers, 'Content-Type': mimeType },
            body: bytes,
            responseType: 'json',
          });
          expect(uploadRes).toHaveStatusCode(200);
          return { id, uploaderProfileUid: user?.id };
        };

        const createConversation = async (headers: Headers): Promise<string> => {
          const response = await apiClient.post(`${API_AGENT_BUILDER}/conversations`, {
            headers,
            body: {},
            responseType: 'json',
          });
          expect(response).toHaveStatusCode(200);

          return (response.body as { id: string }).id;
        };

        const attach = async (
          headers: Headers,
          conversationId: string,
          attachment: ChatFile['attachment']
        ) =>
          apiClient.post(
            `${API_AGENT_BUILDER}/conversations/${encodeURIComponent(conversationId)}/attachments`,
            { headers, body: attachment, responseType: 'json' }
          );

        const download = async (headers: Headers, fileId: string) =>
          apiClient.get(`${CHAT_FILES_PATH}/${encodeURIComponent(fileId)}`, {
            headers,
            responseType: 'buffer',
          });

        let ownerKey: Headers;
        let otherKey: Headers;
        let files: ChatFile[];

        await apiTest.step('the owner uploads an image and a PDF in a session', async () => {
          const ownerSession = sessionHeaders(await login(owner));
          const meRes = await apiClient.get('/internal/security/me', {
            headers: ownerSession,
            responseType: 'json',
          });
          const ownerProfileUid = (meRes.body as { profile_uid?: string }).profile_uid;
          expect(ownerProfileUid).toBeDefined();

          const image = await upload(ownerSession, {
            kind: CHAT_ATTACHMENT_IMAGES_FILE_KIND,
            name: 'pixel',
            mimeType: 'image/png',
            bytes: PNG_BYTES,
          });
          const pdf = await upload(ownerSession, {
            kind: CHAT_ATTACHMENT_BINARIES_FILE_KIND,
            name: 'doc',
            mimeType: 'application/pdf',
            bytes: PDF_BYTES,
          });
          // Files must store the profile, or the key would pass on the username alone.
          expect(image.uploaderProfileUid).toBe(ownerProfileUid);
          expect(pdf.uploaderProfileUid).toBe(ownerProfileUid);
          const { id: imageId } = image;
          const { id: pdfId } = pdf;
          files = [
            {
              id: imageId,
              bytes: PNG_BYTES,
              attachment: {
                type: 'image',
                data: { file_id: imageId, name: 'pixel.png', mime_type: 'image/png' },
              },
            },
            {
              id: pdfId,
              bytes: PDF_BYTES,
              attachment: {
                type: 'binary',
                data: {
                  file_id: pdfId,
                  name: 'doc.pdf',
                  mime_type: 'application/pdf',
                  text: 'Test content',
                },
              },
            },
          ];

          ownerKey = apiKeyHeaders(await createApiKey(await login(owner)));
          otherKey = apiKeyHeaders(await createApiKey(await login(otherUser)));
        });

        await apiTest.step('the API key carries no profile of its own', async () => {
          const meRes = await apiClient.get('/internal/security/me', {
            headers: ownerKey,
            responseType: 'json',
          });
          expect(meRes).toHaveStatusCode(200);
          expect((meRes.body as { profile_uid?: string }).profile_uid).toBeUndefined();
        });

        await apiTest.step("the owner's key reads the files without a conversation", async () => {
          for (const { id, bytes } of files) {
            const response = await download(ownerKey, id);
            expect(response).toHaveStatusCode(200);
            expect(Buffer.compare(response.body as Buffer, bytes)).toBe(0);
          }
        });

        await apiTest.step("the owner's key attaches the files", async () => {
          const conversationId = await createConversation(ownerKey);
          for (const { attachment } of files) {
            expect(await attach(ownerKey, conversationId, attachment)).toHaveStatusCode(200);
          }
        });

        await apiTest.step("another user's key can't read or attach the files", async () => {
          const conversationId = await createConversation(otherKey);
          for (const { id, attachment } of files) {
            expect(await download(otherKey, id)).toHaveStatusCode(404);
            expect(await attach(otherKey, conversationId, attachment)).toHaveStatusCode(400);
          }
        });
      }
    );
  }
);
