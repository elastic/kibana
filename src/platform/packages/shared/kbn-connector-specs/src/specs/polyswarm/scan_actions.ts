/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { isRecord } from '../../lib/is_record';
import { apiUrl, communityOf, hashType, send, submit, withoutUploadUrl } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  GetScanResultInput,
  RescanByIdInput,
  RescanHashInput,
  ScanFileInput,
  ScanUrlInput,
} from './types';
import {
  GetScanResultInputSchema,
  RescanByIdInputSchema,
  RescanHashInputSchema,
  ScanFileInputSchema,
  ScanUrlInputSchema,
} from './types';

export const scanActions: ConnectorSpec['actions'] = {
  scanFile: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.scanFile,
    input: ScanFileInputSchema,
    handler: async (ctx, input: ScanFileInput) => {
      const community = communityOf(ctx, input.community);
      const { id, result } = await submit(ctx, {
        action: 'scanFile',
        path: '/instance',
        body: {
          artifact_name: input.fileName,
          artifact_type: 'FILE',
          community,
          ...(input.archiveType
            ? { preprocessing: { type: input.archiveType, password: input.archivePassword } }
            : {}),
          scan_config: input.scanConfig,
        },
        content: Buffer.from(input.contentBase64, 'base64'),
        community,
      });
      return { scanId: id, result };
    },
  },

  scanUrl: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.scanUrl,
    input: ScanUrlInputSchema,
    handler: async (ctx, input: ScanUrlInput) => {
      const community = communityOf(ctx, input.community);
      const { id, result } = await submit(ctx, {
        action: 'scanUrl',
        path: '/instance',
        body: {
          artifact_name: input.url,
          artifact_type: 'URL',
          community,
          scan_config: input.scanConfig,
        },
        content: input.url,
        community,
      });
      return { scanId: id, result };
    },
  },

  getScanResult: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getScanResult,
    input: GetScanResultInputSchema,
    handler: async (ctx, input: GetScanResultInput) => {
      const community = communityOf(ctx, input.community);
      const { result } = await send(ctx, {
        method: 'GET',
        url: apiUrl(`/consumer/submission/${community}/${encodeURIComponent(input.scanId)}`),
      });
      const scan = withoutUploadUrl(result);
      if (!isRecord(scan)) return scan;
      // One state for the caller: a failed scan is never read as finished, a scan without either flag is running.
      const scanState =
        scan.failed === true ? 'failed' : scan.window_closed === true ? 'finished' : 'running';
      return { ...scan, scanState };
    },
  },

  rescanHash: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.rescanHash,
    input: RescanHashInputSchema,
    handler: async (ctx, input: RescanHashInput) => {
      const { result } = await send<{ id: string }>(ctx, {
        method: 'POST',
        // PolySwarm documents the literal community segment "default" here; the community goes in the query.
        url: apiUrl(
          `/consumer/submission/default/rescan/${hashType(input.hash)}/${encodeURIComponent(
            input.hash
          )}`
        ),
        // The name follows the endpoint table and the PolySwarm client library (scan-config).
        params: { community: communityOf(ctx, input.community), 'scan-config': input.scanConfig },
      });
      return { scanId: result?.id, result: withoutUploadUrl(result) };
    },
  },

  rescanById: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.rescanById,
    input: RescanByIdInputSchema,
    handler: async (ctx, input: RescanByIdInput) => {
      const community = communityOf(ctx, input.community);
      const { result } = await send<{ id: string }>(ctx, {
        method: 'POST',
        url: apiUrl(`/consumer/submission/${community}/rescan/${encodeURIComponent(input.scanId)}`),
        params: { 'scan-config': input.scanConfig },
      });
      return { scanId: result?.id, result: withoutUploadUrl(result) };
    },
  },
};
