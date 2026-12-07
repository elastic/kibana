/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { pushFilter, readPage, xdrPost } from './client';
import type { Filter } from './client';
import {
  GetDeviceControlViolationsInputSchema,
  GetEndpointsInputSchema,
  GetPolicyInputSchema,
  GetQuarantineStatusInputSchema,
} from './types';
import type {
  GetDeviceControlViolationsInput,
  GetEndpointsInput,
  GetPolicyInput,
  GetQuarantineStatusInput,
} from './types';

interface EndpointsBody {
  reply?: { total_count?: number; result_count?: number; endpoints?: unknown[] };
}

interface ViolationsBody {
  reply?: { total_count?: number; result_count?: number; violations?: unknown[] };
}

export const endpointActions: ConnectorSpec['actions'] = {
  getEndpoints: {
    isTool: true,
    scope: 'read',
    description:
      'Find Cortex XDR endpoints by id, hostname, IP, platform, isolation, connection or scan status (filters combine with AND). Returns reply.endpoints[] with endpoint_id, is_isolated, scan_status and tags, and nextSearchFrom for the next page.',
    input: GetEndpointsInputSchema,
    handler: async (ctx, input: GetEndpointsInput) => {
      const filters: Filter[] = [];
      pushFilter(filters, 'endpoint_id_list', 'in', input.endpointIds);
      pushFilter(filters, 'hostname', 'in', input.hostnames);
      pushFilter(filters, 'ip_list', 'in', input.ipList);
      pushFilter(filters, 'platform', 'in', input.platform && [input.platform]);
      pushFilter(filters, 'isolate', 'in', input.isolate && [input.isolate]);
      pushFilter(filters, 'endpoint_status', 'in', input.endpointStatus);
      pushFilter(filters, 'scan_status', 'in', input.scanStatus);
      const sort =
        input.sortField || input.sortOrder
          ? { field: input.sortField ?? 'first_seen', keyword: input.sortOrder ?? 'DESC' }
          : undefined;
      const page = await readPage<EndpointsBody>(ctx, {
        path: '/endpoints/get_endpoint',
        requestData: { filters, ...(sort ? { sort } : {}) },
        searchFrom: input.searchFrom,
        maxResults: input.maxResults,
        itemsOf: (body) => body.reply?.endpoints,
        totalOf: (body) => body.reply?.total_count,
      });
      return {
        nextSearchFrom: page.nextSearchFrom,
        reply: {
          total_count: page.body?.reply?.total_count,
          result_count: page.items.length,
          endpoints: page.items,
        },
      };
    },
  },
  getPolicy: {
    isTool: true,
    scope: 'read',
    description:
      'Get the name of the prevention policy applied to one endpoint (reply.policy_name).',
    input: GetPolicyInputSchema,
    handler: async (ctx, input: GetPolicyInput) =>
      xdrPost(ctx, '/endpoints/get_policy', { endpoint_id: input.endpointId }),
  },
  getQuarantineStatus: {
    isTool: true,
    scope: 'read',
    description:
      'Check whether files are quarantined: one file (endpointId, fileHash, optional filePath) or several in files. Returns reply[] with status true when the file is quarantined.',
    input: GetQuarantineStatusInputSchema,
    handler: async (ctx, input: GetQuarantineStatusInput) => {
      const files = input.files ?? [
        { endpointId: input.endpointId, fileHash: input.fileHash, filePath: input.filePath },
      ];
      return xdrPost(ctx, '/quarantine/status', {
        files: files.map((file) => ({
          endpoint_id: file.endpointId,
          file_hash: file.fileHash,
          ...(file.filePath ? { file_path: file.filePath } : {}),
        })),
      });
    },
  },
  getDeviceControlViolations: {
    isTool: true,
    scope: 'read',
    description:
      'List device control violations (blocked USB and other removable devices) by endpoint, hostname, type and time range. Returns reply.violations[], reply.total_count and nextSearchFrom for the next page.',
    input: GetDeviceControlViolationsInputSchema,
    handler: async (ctx, input: GetDeviceControlViolationsInput) => {
      const filters: Filter[] = [];
      pushFilter(filters, 'endpoint_id_list', 'in', input.endpointIds);
      pushFilter(filters, 'hostname', 'in', input.hostnames);
      pushFilter(filters, 'type', 'in', input.types);
      pushFilter(filters, 'timestamp', 'gte', input.timestampFrom);
      pushFilter(filters, 'timestamp', 'lte', input.timestampTo);
      const page = await readPage<ViolationsBody>(ctx, {
        path: '/device_control/get_violations',
        requestData: { filters },
        searchFrom: input.searchFrom,
        maxResults: input.maxResults,
        itemsOf: (body) => body.reply?.violations,
        totalOf: (body) => body.reply?.total_count,
      });
      return {
        nextSearchFrom: page.nextSearchFrom,
        reply: {
          total_count: page.body?.reply?.total_count,
          result_count: page.items.length,
          violations: page.items,
        },
      };
    },
  },
};
