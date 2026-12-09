/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import type { KibanaRole } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest } from '../fixtures';
import {
  CASES_FILE_KIND,
  FILE_CONTENT,
  FILE_MIME_TYPE,
  FILE_NAME,
  OBSERVABILITY_FILE_KIND,
  SECURITY_SOLUTION_FILE_KIND,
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

const deleteApiDoesNotExist: Scenario[] = [
  { name: 'secAll', role: secAll, fileKind: SECURITY_SOLUTION_FILE_KIND },
  { name: 'casesAll', role: casesAll, fileKind: CASES_FILE_KIND },
  { name: 'obsCasesAll', role: obsCasesAll, fileKind: OBSERVABILITY_FILE_KIND },
];
const readOnlyUsers: Scenario[] = [
  { name: 'secReadCasesRead', role: secReadCasesRead, fileKind: SECURITY_SOLUTION_FILE_KIND },
  { name: 'casesRead', role: casesRead, fileKind: CASES_FILE_KIND },
  { name: 'obsCasesRead', role: obsCasesRead, fileKind: OBSERVABILITY_FILE_KIND },
];
const wrongFileKindUsers: Scenario[] = [
  { name: 'secAll', role: secAll, fileKind: CASES_FILE_KIND },
  { name: 'casesAll', role: casesAll, fileKind: SECURITY_SOLUTION_FILE_KIND },
  { name: 'obsCasesAll', role: obsCasesAll, fileKind: CASES_FILE_KIND },
];

apiTest.describe('Cases files - unauthorized requests', { tag: tags.stateful.classic }, () => {
  for (const { name, role, fileKind } of deleteApiDoesNotExist) {
    apiTest(`${name} fails to delete a ${fileKind} file`, async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(role);
      const response = await apiClient.delete(getFileUrl(fileKind, '/abc'), {
        headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(404);
    });
  }

  for (const { name, role, fileKind } of [...readOnlyUsers, ...wrongFileKindUsers]) {
    apiTest(`${name} fails to create a ${fileKind} file`, async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(role);
      const response = await apiClient.post(getFileUrl(fileKind), {
        headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
        body: { name: FILE_NAME, mimeType: FILE_MIME_TYPE },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(403);
    });
  }

  for (const { name, role, fileKind } of [...readOnlyUsers, ...wrongFileKindUsers]) {
    apiTest(`${name} fails to upload a ${fileKind} file`, async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(role);
      const response = await apiClient.put(getFileUrl(fileKind, '/123/blob'), {
        headers: { ...INTERNAL_API_HEADERS, ...cookieHeader, 'Content-Type': FILE_MIME_TYPE },
        body: FILE_CONTENT,
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(403);
    });
  }

  for (const { name, role, fileKind } of readOnlyUsers) {
    apiTest(`${name} fails to delete a ${fileKind} file`, async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(role);
      const response = await apiClient.delete(getFileUrl(fileKind, '/abc'), {
        headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(404);
    });
  }

  for (const { name, role, fileKind } of wrongFileKindUsers) {
    apiTest(`${name} fails to delete a ${fileKind} file`, async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(role);
      const response = await apiClient.delete(getFileUrl(fileKind, '/abc'), {
        headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(404);
    });

    apiTest(`${name} fails to list ${fileKind} files`, async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(role);
      const response = await apiClient.post(getFileUrl(fileKind, '/list'), {
        headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
        body: {},
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(403);
    });

    apiTest(`${name} fails to download a ${fileKind} file`, async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser(role);
      const response = await apiClient.get(getFileUrl(fileKind, '/abc/blob/123'), {
        headers: { ...INTERNAL_API_HEADERS, ...cookieHeader, accept: FILE_MIME_TYPE },
        responseType: 'buffer',
      });
      expect(response).toHaveStatusCode(403);
    });

    apiTest(
      `${name} fails to get a ${fileKind} file by its id`,
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser(role);
        const response = await apiClient.get(getFileUrl(fileKind, '/abc'), {
          headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(403);
      }
    );
  }
});
