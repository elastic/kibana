/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { endpointIdFilter, expectTrue, xdrPost } from './client';
import {
  GetRetrievedFileDetailsInputSchema,
  HashListInputSchema,
  QuarantineFileInputSchema,
  RestoreFileInputSchema,
  RetrieveFileInputSchema,
} from './types';
import type {
  GetRetrievedFileDetailsInput,
  HashListInput,
  QuarantineFileInput,
  RestoreFileInput,
  RetrieveFileInput,
} from './types';

const QUARANTINE_CHECK = 'getQuarantineStatus or getActionStatus';
const HASH_LIST_CHECK =
  'the hash list in the Cortex XDR console or the management audit log (getAuditLogs)';

const changeHashList =
  (action: string, path: string) => async (ctx: ActionContext, input: HashListInput) => {
    const body = await xdrPost(
      ctx,
      path,
      {
        hash_list: input.hashList,
        ...(input.comment !== undefined ? { comment: input.comment } : {}),
        ...(input.caseId !== undefined ? { incident_id: input.caseId } : {}),
      },
      { action, check: HASH_LIST_CHECK }
    );
    expectTrue(body, action);
    return { success: true, hashCount: input.hashList.length };
  };

export const fileActions: ConnectorSpec['actions'] = {
  quarantineFile: {
    isTool: false,
    scope: 'destroy',
    description:
      'Quarantine a file (full path and SHA256) on 1 to 1000 endpoints. Returns reply.action_id for getActionStatus; confirm with getQuarantineStatus. Undo with restoreFile.',
    input: QuarantineFileInputSchema,
    handler: async (ctx, input: QuarantineFileInput) =>
      xdrPost(
        ctx,
        '/endpoints/quarantine',
        {
          filters: endpointIdFilter(input.endpointIds),
          file_path: input.filePath,
          file_hash: input.fileHash,
        },
        { action: 'quarantineFile', check: QUARANTINE_CHECK }
      ),
  },
  restoreFile: {
    isTool: false,
    scope: 'write',
    description:
      'Restore a quarantined file by SHA256 on one endpoint (endpointId is required). Returns reply.action_id for getActionStatus; confirm with getQuarantineStatus.',
    input: RestoreFileInputSchema,
    handler: async (ctx, input: RestoreFileInput) =>
      xdrPost(
        ctx,
        '/endpoints/restore',
        {
          file_hash: input.fileHash,
          endpoint_id: input.endpointId,
          ...(input.caseId !== undefined ? { incident_id: input.caseId } : {}),
        },
        { action: 'restoreFile', check: QUARANTINE_CHECK }
      ),
  },
  blocklistFiles: {
    isTool: false,
    scope: 'write',
    description:
      'Add SHA256 hashes (1 to 1000) to the tenant-wide block list. Returns success true when Cortex XDR confirms. Entries cannot be read or removed through the API.',
    input: HashListInputSchema,
    handler: changeHashList('blocklistFiles', '/hash_exceptions/blocklist'),
  },
  allowlistFiles: {
    isTool: false,
    scope: 'write',
    description:
      'Add SHA256 hashes (1 to 1000) to the tenant-wide allow list. Returns success true when Cortex XDR confirms. Entries cannot be read or removed through the API.',
    input: HashListInputSchema,
    handler: changeHashList('allowlistFiles', '/hash_exceptions/allowlist'),
  },
  retrieveFile: {
    isTool: false,
    scope: 'write',
    description:
      'Collect files from 1 to 10 endpoints: up to 20 paths in total in windowsPaths, linuxPaths and macosPaths. Returns reply.action_id: when getActionStatus shows COMPLETED_SUCCESSFULLY, call getRetrievedFileDetails with it.',
    input: RetrieveFileInputSchema,
    handler: async (ctx, input: RetrieveFileInput) => {
      const files = Object.fromEntries(
        (
          [
            ['windows', input.windowsPaths],
            ['linux', input.linuxPaths],
            ['macos', input.macosPaths],
          ] as const
        ).filter(([, paths]) => paths && paths.length > 0)
      );
      return xdrPost(
        ctx,
        '/endpoints/file_retrieval',
        {
          filters: endpointIdFilter(input.endpointIds),
          files,
          ...(input.caseId ? { incident_id: input.caseId } : {}),
        },
        { action: 'retrieveFile', check: 'getActionStatus' }
      );
    },
  },
  getRetrievedFileDetails: {
    isTool: true,
    scope: 'read',
    description:
      'Get where the files of a retrieveFile action can be downloaded: files[] lists each endpoint with its download route (downloadPath), and ready is false while no endpoint has one. Returns no file content.',
    input: GetRetrievedFileDetailsInputSchema,
    handler: async (ctx, input: GetRetrievedFileDetailsInput) => {
      const body = await xdrPost<{ reply?: { data?: Record<string, unknown> } }>(
        ctx,
        '/actions/file_retrieval_details',
        // The tenant refuses a string ("group_action_id must be of type: int"); the schema caps the id at 2^53 - 1.
        { group_action_id: Number(String(input.actionId)) }
      );
      const files = Object.entries(body?.reply?.data ?? {}).map(([endpointId, route]) => ({
        endpointId,
        downloadPath: typeof route === 'string' && route !== '' ? route : null,
      }));
      return { ready: files.some((file) => file.downloadPath !== null), files };
    },
  },
};
