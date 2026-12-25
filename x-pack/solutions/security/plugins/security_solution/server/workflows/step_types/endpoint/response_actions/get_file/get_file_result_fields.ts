/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ACTION_AGENT_FILE_DOWNLOAD_ROUTE } from '../../../../../../common/endpoint/constants';
import { getFileDownloadId } from '../../../../../../common/endpoint/service/response_actions/get_file_download_id';
import {
  type GetFileResultFields,
  GET_FILE_STEP_MAX_FILES,
  GET_FILE_STEP_PATH_MAX_LENGTH,
  GET_FILE_STEP_FILE_NAME_MAX_LENGTH,
  GET_FILE_STEP_TYPE_MAX_LENGTH,
  GET_FILE_STEP_SHA256_PATTERN,
  GET_FILE_STEP_DOWNLOAD_URI_MAX_LENGTH,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/get_file/get_file_step_common';
import type { ToResultFields } from '../shared/poll';

type FileEntry = NonNullable<GetFileResultFields['files']>[number];

const isSize = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const normaliseEntry = (entry: unknown): FileEntry | undefined => {
  if (!entry || typeof entry !== 'object' || !('path' in entry)) return;
  const { path } = entry;
  if (typeof path !== 'string' || !path.length || path.length > GET_FILE_STEP_PATH_MAX_LENGTH)
    return;
  const file: FileEntry = { path };
  if ('file_name' in entry && typeof entry.file_name === 'string')
    file.file_name = entry.file_name.slice(0, GET_FILE_STEP_FILE_NAME_MAX_LENGTH);
  if ('type' in entry && typeof entry.type === 'string')
    file.type = entry.type.slice(0, GET_FILE_STEP_TYPE_MAX_LENGTH);
  if (
    'sha256' in entry &&
    typeof entry.sha256 === 'string' &&
    GET_FILE_STEP_SHA256_PATTERN.test(entry.sha256)
  )
    file.sha256 = entry.sha256;
  if ('size' in entry && isSize(entry.size)) file.size = entry.size;
  return file;
};

export const buildGetFileResultFields =
  (): ToResultFields<GetFileResultFields> =>
  (content, { status, actionId, endpointId, budget }) => {
    if (status !== 'success' || !content || typeof content !== 'object' || Array.isArray(content))
      return {};
    const fields: GetFileResultFields = {};
    if ('zip_size' in content && isSize(content.zip_size)) fields.zip_size = content.zip_size;
    if (!('exported' in content && content.exported)) {
      const fileId = getFileDownloadId(
        { id: actionId, agents: [endpointId], agentType: 'endpoint' },
        endpointId
      );
      const uri = ACTION_AGENT_FILE_DOWNLOAD_ROUTE.replace(
        '{action_id}',
        encodeURIComponent(actionId)
      ).replace('{file_id}', encodeURIComponent(fileId));
      if (uri.length <= GET_FILE_STEP_DOWNLOAD_URI_MAX_LENGTH) fields.download_uri = uri;
    }
    // The host already cut the list before it reached Kibana.
    if ('contents_truncated' in content && content.contents_truncated === true)
      fields.files_truncated = true;
    if (!('contents' in content) || !Array.isArray(content.contents)) return fields;
    const files: FileEntry[] = [];
    // Malformed entries are skipped: only a valid entry past the limit means a file was left out.
    for (const entry of content.contents) {
      const file = normaliseEntry(entry);
      if (file) {
        if (files.length === GET_FILE_STEP_MAX_FILES) {
          fields.files_truncated = true;
          break;
        }
        const cost = Buffer.byteLength(JSON.stringify(file), 'utf8') + 1;
        if (cost > budget.remainingBytes) {
          budget.remainingBytes = 0;
          fields.files_truncated = true;
          break;
        }
        budget.remainingBytes -= cost;
        files.push(file);
      }
    }
    return { ...fields, files };
  };
