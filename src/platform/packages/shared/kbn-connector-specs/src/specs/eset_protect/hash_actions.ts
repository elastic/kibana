/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { confirmed, esetRequest, jsonObject } from './client';
import { BlockHashInputSchema, PageInputSchema, UnblockHashInputSchema } from './types';
import type { BlockHashInput, PageInput, UnblockHashInput } from './types';

const BLOCKED_PATH = '/v1/blocked-executables';
const SHA1_LENGTH = 40;

export const hashActions: ConnectorSpec['actions'] = {
  blockHash: {
    isTool: false,
    scope: 'write',
    description:
      'Block an executable file by its hash on one device or one device group. Never block a file of the operating system. The group All holds every device. Returns executable, with blockingScopes and uuid: keep uuid to unblock the file with unblockHash. If the hash was already blocked, ESET returns the existing item: check that blockingScopes holds the device or group you asked for. When the result holds pending, run it again with the same inputs and responseId.',
    input: BlockHashInputSchema,
    handler: async (ctx, { hash, deviceUuid, deviceGroupUuid, responseId }: BlockHashInput) =>
      esetRequest(
        ctx,
        {
          method: 'POST',
          service: 'application-control',
          path: `${BLOCKED_PATH}:blockHash`,
          data: {
            [hash.length === SHA1_LENGTH ? 'hashSha1' : 'hashSha256']: hash,
            blockingScope: { deviceUuid, deviceGroupUuid },
          },
          responseId,
        },
        confirmed('executable')
      ),
  },

  listBlockedHashes: {
    isTool: true,
    scope: 'read',
    description:
      'List the blocked files, with their uuid, hash and blockingScopes. There is no filter: to find a hash, read every page. Returns executables, which can be missing when nothing is blocked, and nextPageToken when there is another page.',
    input: PageInputSchema,
    handler: async (ctx, { responseId, ...params }: PageInput) =>
      esetRequest(ctx, {
        method: 'GET',
        service: 'application-control',
        path: BLOCKED_PATH,
        params,
        responseId,
      }),
  },

  unblockHash: {
    isTool: false,
    scope: 'destroy',
    description:
      'Unblock a file, so that it can run again. This takes no device or group, so expect the file to run again in all its blockingScopes: read them in listBlockedHashes first. ESET answers with an empty object, which does not prove the result: read every page of listBlockedHashes to check that the hash is no longer there. When the result holds pending, run it again with the same inputs and responseId.',
    input: UnblockHashInputSchema,
    handler: async (ctx, { executableUuid, responseId }: UnblockHashInput) =>
      esetRequest(
        ctx,
        {
          method: 'DELETE',
          service: 'application-control',
          path: `${BLOCKED_PATH}/${encodeURIComponent(executableUuid)}:unblock`,
          responseId,
        },
        jsonObject
      ),
  },
};
