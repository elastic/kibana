/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { endpointIdFilter, expectTrue, pushFilter, readPage, xdrPost } from './client';
import type { Filter } from './client';
import {
  EndpointTagInputSchema,
  GetActionStatusInputSchema,
  GetDeviceControlViolationsInputSchema,
  GetEndpointsInputSchema,
  GetPolicyInputSchema,
  GetQuarantineStatusInputSchema,
  IsolationInputSchema,
  ScanInputSchema,
} from './types';
import type {
  EndpointTagInput,
  GetActionStatusInput,
  GetDeviceControlViolationsInput,
  GetEndpointsInput,
  GetPolicyInput,
  GetQuarantineStatusInput,
  IsolationInput,
  ScanInput,
} from './types';

interface EndpointsBody {
  reply?: { total_count?: number; result_count?: number; endpoints?: unknown[] };
}

interface ViolationsBody {
  reply?: { total_count?: number; result_count?: number; violations?: unknown[] };
}

/** Isolate, unisolate, scan and cancel scan: one request for exactly the given endpoint ids. */
const endpointAction =
  (path: string) => async (ctx: ActionContext, input: IsolationInput | ScanInput) =>
    xdrPost(ctx, path, {
      filters: endpointIdFilter(input.endpointIds),
      ...(input.caseId ? { incident_id: input.caseId } : {}),
    });

const changeTag =
  (action: string, path: string) => async (ctx: ActionContext, input: EndpointTagInput) => {
    const body = await xdrPost(ctx, path, {
      filters: endpointIdFilter(input.endpointIds),
      tag: input.tag,
    });
    expectTrue(body, action);
    return { success: true, tag: input.tag, endpointIds: input.endpointIds };
  };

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
      'Check whether files are quarantined: one file (endpointId, fileHash and filePath) or several in files. Returns reply[] with status true when the file is quarantined.',
    input: GetQuarantineStatusInputSchema,
    handler: async (ctx, input: GetQuarantineStatusInput) => {
      const files = input.files ?? [
        { endpointId: input.endpointId, fileHash: input.fileHash, filePath: input.filePath },
      ];
      return xdrPost(ctx, '/quarantine/status', {
        files: files.map((file) => ({
          endpoint_id: file.endpointId,
          file_hash: file.fileHash,
          file_path: file.filePath,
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
  isolateEndpoint: {
    isTool: false,
    scope: 'destroy',
    description:
      'Network-isolate endpoints by id (1 to 1000). Returns reply.action_id for getActionStatus (HTTP 200 only means the request was dispatched). Undo with unisolateEndpoint.',
    input: IsolationInputSchema,
    handler: endpointAction('/endpoints/isolate'),
  },
  unisolateEndpoint: {
    isTool: false,
    scope: 'destroy',
    description:
      'Release the network isolation of endpoints by id (1 to 1000). Returns reply.action_id for getActionStatus. Undo with isolateEndpoint.',
    input: IsolationInputSchema,
    handler: endpointAction('/endpoints/unisolate'),
  },
  getActionStatus: {
    isTool: true,
    scope: 'read',
    description:
      'Get the per-endpoint state of an asynchronous response action from its action id. reply.data maps each endpoint id to PENDING, IN_PROGRESS, CANCELLED, PENDING_ABORT, ABORTED, EXPIRED, COMPLETED_PARTIAL, COMPLETED_SUCCESSFULLY, FAILED or TIMEOUT. Call it again to poll.',
    input: GetActionStatusInputSchema,
    handler: async (ctx, input: GetActionStatusInput) =>
      // The vendor types group_action_id as an integer; the schema caps the id at 2^53 - 1.
      xdrPost(ctx, '/actions/get_action_status', {
        group_action_id: Number(String(input.actionId)),
      }),
  },
  scanEndpoint: {
    isTool: true,
    scope: 'write',
    description:
      'Start a malware scan on specific endpoints (1 to 1000 ids; never all endpoints). Returns reply.action_id for getActionStatus. Cancel with cancelScan.',
    input: ScanInputSchema,
    handler: endpointAction('/endpoints/scan'),
  },
  cancelScan: {
    isTool: true,
    scope: 'destroy',
    description:
      'Cancel a pending or running malware scan on specific endpoints (1 to 1000 ids). Returns reply.action_id for getActionStatus.',
    input: ScanInputSchema,
    handler: endpointAction('/endpoints/abort_scan'),
  },
  addEndpointTag: {
    isTool: true,
    scope: 'write',
    description:
      'Add one tag to endpoints (1 to 1000 ids). Returns success true when Cortex XDR confirms. Undo with removeEndpointTag.',
    input: EndpointTagInputSchema,
    handler: changeTag('addEndpointTag', '/tags/agents/assign'),
  },
  removeEndpointTag: {
    isTool: true,
    scope: 'destroy',
    description:
      'Remove one tag from endpoints (1 to 1000 ids). Returns success true when Cortex XDR confirms. Undo with addEndpointTag.',
    input: EndpointTagInputSchema,
    handler: changeTag('removeEndpointTag', '/tags/agents/remove'),
  },
};
