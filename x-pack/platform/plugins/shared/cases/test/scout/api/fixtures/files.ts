/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { constructFileKindIdByOwner } from '../../../../common/files';
import {
  GENERAL_CASES_OWNER,
  OBSERVABILITY_OWNER,
  SECURITY_SOLUTION_OWNER,
} from '../../../../common/constants';
import { INTERNAL_API_HEADERS } from './requests';
import type { CookieHeader } from './requests';

export const CASES_FILE_KIND = constructFileKindIdByOwner(GENERAL_CASES_OWNER);
export const OBSERVABILITY_FILE_KIND = constructFileKindIdByOwner(OBSERVABILITY_OWNER);
export const SECURITY_SOLUTION_FILE_KIND = constructFileKindIdByOwner(SECURITY_SOLUTION_OWNER);

const FILES_URL = 'api/files/files';
export const FILE_NAME = 'testFile';
export const FILE_MIME_TYPE = 'image/png';
export const FILE_CONTENT = 'abc';

export const getFileUrl = (fileKind: string, suffix = ''): string =>
  `${FILES_URL}/${fileKind}${suffix}`;

export const createAndUploadFile = async (
  apiClient: ApiClientFixture,
  cookieHeader: CookieHeader,
  fileKind: string,
  onCreated: (fileId: string) => void
): Promise<string> => {
  const createResponse = await apiClient.post(getFileUrl(fileKind), {
    headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
    body: { name: FILE_NAME, mimeType: FILE_MIME_TYPE },
    responseType: 'json',
  });
  expect(createResponse).toHaveStatusCode(200);

  const fileId: string = createResponse.body.file.id;
  // Let the caller register the file before the upload, so a failed upload can still be cleaned up.
  onCreated(fileId);
  const uploadResponse = await apiClient.put(getFileUrl(fileKind, `/${fileId}/blob`), {
    headers: { ...INTERNAL_API_HEADERS, ...cookieHeader, 'Content-Type': FILE_MIME_TYPE },
    body: FILE_CONTENT,
    responseType: 'json',
  });
  expect(uploadResponse).toHaveStatusCode(200);
  return fileId;
};

/**
 * Deletes only the given files. The cases file kinds are not scoped to a space, so deleting
 * every file of a kind would take out files that other suites running on the same cluster
 * depend on.
 */
export const deleteFilesByIds = async (
  apiClient: ApiClientFixture,
  cookieHeader: CookieHeader,
  fileIds: string[]
): Promise<void> => {
  if (fileIds.length === 0) {
    return;
  }

  const deleteResponse = await apiClient.delete('api/files/blobs', {
    headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
    body: { ids: fileIds },
    responseType: 'json',
  });
  expect(deleteResponse).toHaveStatusCode(200);
  // The route answers 200 even when individual deletes fail and reports them in `failed`.
  expect(deleteResponse.body.failed).toBeUndefined();
};
