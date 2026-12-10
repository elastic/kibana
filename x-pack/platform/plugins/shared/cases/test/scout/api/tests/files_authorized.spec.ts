/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, tags } from '@kbn/scout';
import type { ApiClientFixture, KibanaRole } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import {
  CASES_FILE_KIND,
  FILE_CONTENT,
  FILE_MIME_TYPE,
  FILE_NAME,
  OBSERVABILITY_FILE_KIND,
  SECURITY_SOLUTION_FILE_KIND,
  createAndUploadFile,
  deleteFilesByIds,
  getFileUrl,
} from '../fixtures/files';
import { INTERNAL_API_HEADERS } from '../fixtures/requests';
import {
  casesAll,
  casesRead,
  obsCasesAll,
  obsCasesRead,
  secAll,
  secReadCasesRead,
} from '../fixtures/roles';

interface Scenario {
  name: string;
  role: KibanaRole;
  fileKind: string;
}

const readPrivilegeUsers: Scenario[] = [
  { name: 'secReadCasesRead', role: secReadCasesRead, fileKind: SECURITY_SOLUTION_FILE_KIND },
  { name: 'casesRead', role: casesRead, fileKind: CASES_FILE_KIND },
  { name: 'obsCasesRead', role: obsCasesRead, fileKind: OBSERVABILITY_FILE_KIND },
];
const allPrivilegeUsers: Scenario[] = [
  { name: 'secAll', role: secAll, fileKind: SECURITY_SOLUTION_FILE_KIND },
  { name: 'casesAll', role: casesAll, fileKind: CASES_FILE_KIND },
  { name: 'obsCasesAll', role: obsCasesAll, fileKind: OBSERVABILITY_FILE_KIND },
];

/**
 * The cluster is shared, so the list endpoint can return files created by other suites: look the
 * suite's own file up by id instead of asserting on the total or on the first entry.
 */
const findFileById = (files: Array<{ id: string; name: string }>, fileId: string) =>
  files.find(({ id }) => id === fileId);

apiTest.describe('Cases files - authorized requests', { tag: tags.stateful.classic }, () => {
  // The cases file kinds are not space-scoped, so each test records what it created and the
  // teardown removes exactly those files rather than every file of the kind.
  const createdFileIds: string[] = [];

  const createTrackedFile = async (
    apiClient: ApiClientFixture,
    cookieHeader: Record<string, string>,
    fileKind: string
  ): Promise<string> => {
    const fileId = await createAndUploadFile(apiClient, cookieHeader, fileKind);
    createdFileIds.push(fileId);
    return fileId;
  };

  apiTest.afterEach(async ({ apiClient, samlAuth }) => {
    const fileIds = createdFileIds.splice(0);
    const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
    await deleteFilesByIds(apiClient, cookieHeader, fileIds);
  });

  for (const { name, role, fileKind } of readPrivilegeUsers) {
    apiTest(
      `${name} with read privileges can list ${fileKind} files`,
      async ({ apiClient, samlAuth }) => {
        const adminSession = await samlAuth.asInteractiveUser('admin');
        const fileId = await createTrackedFile(apiClient, adminSession.cookieHeader, fileKind);

        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const response = await apiClient.post(getFileUrl(fileKind, '/list'), {
          headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
          body: {},
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(200);
        expect(findFileById(response.body.files, fileId)?.name).toBe(FILE_NAME);
      }
    );

    apiTest(
      `${name} with read privileges can get a ${fileKind} file by its id`,
      async ({ apiClient, samlAuth }) => {
        const adminSession = await samlAuth.asInteractiveUser('admin');
        const fileId = await createTrackedFile(apiClient, adminSession.cookieHeader, fileKind);

        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const response = await apiClient.get(getFileUrl(fileKind, `/${fileId}`), {
          headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(200);
        expect(response.body.file.name).toBe(FILE_NAME);
      }
    );
  }

  for (const { name, role, fileKind } of allPrivilegeUsers) {
    apiTest(
      `${name} with all privileges can list ${fileKind} files`,
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const fileId = await createTrackedFile(apiClient, cookieHeader, fileKind);

        const response = await apiClient.post(getFileUrl(fileKind, '/list'), {
          headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
          body: {},
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(200);
        expect(findFileById(response.body.files, fileId)?.name).toBe(FILE_NAME);
      }
    );

    apiTest(
      `${name} with all privileges can download a ${fileKind} file`,
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const fileId = await createTrackedFile(apiClient, cookieHeader, fileKind);

        const response = await apiClient.get(getFileUrl(fileKind, `/${fileId}/blob/test.png`), {
          headers: { ...INTERNAL_API_HEADERS, ...cookieHeader, accept: FILE_MIME_TYPE },
          responseType: 'buffer',
        });
        expect(response).toHaveStatusCode(200);
        expect(response.headers['content-type']).toBe(FILE_MIME_TYPE);
        expect(response.headers['content-disposition']).toBe('attachment; filename=test.png');
        expect(response.body.toString('utf8')).toBe(FILE_CONTENT);
      }
    );

    apiTest(
      `${name} with all privileges can upload a ${fileKind} file`,
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const createResponse = await apiClient.post(getFileUrl(fileKind), {
          headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
          body: { name: FILE_NAME, mimeType: FILE_MIME_TYPE },
          responseType: 'json',
        });
        expect(createResponse).toHaveStatusCode(200);
        createdFileIds.push(createResponse.body.file.id);

        const uploadResponse = await apiClient.put(
          getFileUrl(fileKind, `/${createResponse.body.file.id}/blob`),
          {
            headers: { ...INTERNAL_API_HEADERS, ...cookieHeader, 'Content-Type': FILE_MIME_TYPE },
            body: FILE_CONTENT,
            responseType: 'json',
          }
        );
        expect(uploadResponse).toHaveStatusCode(200);
        expect(uploadResponse.body.ok).toBe(true);
        expect(uploadResponse.body.size).toBe(3);
      }
    );
  }
});
