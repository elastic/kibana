/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { pushFilter, readPage, xdrPost, xdrRequest } from './client';
import type { Filter } from './client';
import {
  GetAuditLogsInputSchema,
  GetIndicatorsInputSchema,
  GetRiskyUsersInputSchema,
  GetScriptsInputSchema,
  GetXqlResultsInputSchema,
  RunXqlQueryInputSchema,
} from './types';
import type {
  GetAuditLogsInput,
  GetIndicatorsInput,
  GetScriptsInput,
  GetXqlResultsInput,
  RunXqlQueryInput,
} from './types';

interface IndicatorsBody {
  objects_count?: number;
  objects_type?: string;
  objects?: unknown[];
}

interface AuditBody {
  reply?: { total_count?: number; result_count?: number; data?: unknown[] };
}

interface RiskyUser {
  score?: number;
  [key: string]: unknown;
}

/** The tenant takes a boolean script filter as a list of strings ("true" or "false"), not as a JSON boolean. */
const asStringList = (value: boolean | undefined): string[] | undefined =>
  value === undefined ? undefined : [String(value)];

/** Some responses are documented bare and some wrapped in reply; accept both. */
const unwrap = <T>(body: unknown): T =>
  (typeof body === 'object' && body !== null && 'reply' in body
    ? (body as { reply: T }).reply
    : body) as T;

export const investigationActions: ConnectorSpec['actions'] = {
  getScripts: {
    isTool: true,
    scope: 'read',
    description:
      'List script library scripts, optionally by name, platform or high-risk flag. Returns reply.scripts[] with script_uid, name, platforms and is_high_risk.',
    input: GetScriptsInputSchema,
    handler: async (ctx, input: GetScriptsInput) => {
      const filters: Filter[] = [];
      pushFilter(filters, 'name', 'in', input.names);
      pushFilter(filters, 'windows_supported', 'in', asStringList(input.windowsSupported));
      pushFilter(filters, 'linux_supported', 'in', asStringList(input.linuxSupported));
      pushFilter(filters, 'macos_supported', 'in', asStringList(input.macosSupported));
      pushFilter(filters, 'is_high_risk', 'in', asStringList(input.isHighRisk));
      return xdrPost(ctx, '/scripts/get_scripts', { filters });
    },
  },
  runXqlQuery: {
    isTool: true,
    scope: 'read',
    description:
      'Start an XQL query over a relative time or an absolute from/to range. Returns queryId for getXqlResults. Uses the tenant XQL quota.',
    input: RunXqlQueryInputSchema,
    handler: async (ctx, input: RunXqlQueryInput) => {
      const timeframe =
        input.relativeTime !== undefined
          ? { relativeTime: input.relativeTime }
          : input.fromTime !== undefined && input.toTime !== undefined
            ? { from: input.fromTime, to: input.toTime }
            : undefined;
      const body = await xdrPost<{ reply?: string }>(ctx, '/xql/start_xql_query', {
        query: input.query,
        ...(timeframe ? { timeframe } : {}),
      });
      return { queryId: body.reply ?? null, reply: body.reply ?? null };
    },
  },
  getXqlResults: {
    isTool: true,
    scope: 'read',
    description:
      'Get the results of an XQL query by queryId. Returns reply.status (PENDING, SUCCESS or FAIL) and up to 1000 rows in reply.results.data; call again while PENDING.',
    input: GetXqlResultsInputSchema,
    handler: async (ctx, input: GetXqlResultsInput) =>
      xdrPost(ctx, '/xql/get_query_results', {
        query_id: input.queryId,
        pending_flag: input.pendingFlag,
        format: input.format,
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
      }),
  },
  getIndicators: {
    isTool: true,
    scope: 'read',
    description:
      'List IOCs, optionally by indicator value, type or severity. Returns objects[] (rule_id, indicator, type, severity, expiration_date), objects_count and nextSearchFrom for the next page.',
    input: GetIndicatorsInputSchema,
    handler: async (ctx, input: GetIndicatorsInput) => {
      const filters: Filter[] = [];
      pushFilter(filters, 'indicator', 'EQ', input.indicator);
      pushFilter(filters, 'type', 'EQ', input.type);
      pushFilter(filters, 'severity', 'EQ', input.severity);
      const page = await readPage<IndicatorsBody>(ctx, {
        path: '/indicators/get',
        requestData: {
          filters,
          ...(input.extendedView !== undefined ? { extended_view: input.extendedView } : {}),
        },
        searchFrom: input.searchFrom,
        maxResults: input.maxResults,
        itemsOf: (body) => unwrap<IndicatorsBody>(body).objects,
        totalOf: (body) => unwrap<IndicatorsBody>(body).objects_count,
      });
      const body = unwrap<IndicatorsBody>(page.body ?? {});
      return {
        nextSearchFrom: page.nextSearchFrom,
        objects_count: body.objects_count,
        objects_type: body.objects_type,
        objects: page.items,
      };
    },
  },
  getAuditLogs: {
    isTool: true,
    scope: 'read',
    description:
      'Read audit logs: logType management for user and API actions, agent for agent reports. Filter by time, type, result, user email or endpoint. Returns reply.data[], reply.total_count and nextSearchFrom for the next page.',
    input: GetAuditLogsInputSchema,
    handler: async (ctx, input: GetAuditLogsInput) => {
      const filters: Filter[] = [];
      pushFilter(filters, 'timestamp', 'gte', input.timestampFrom);
      pushFilter(filters, 'timestamp', 'lte', input.timestampTo);
      pushFilter(filters, 'type', 'in', input.types);
      pushFilter(filters, 'sub_type', 'in', input.subTypes);
      pushFilter(filters, 'result', 'in', input.results);
      pushFilter(filters, 'email', 'in', input.emails);
      pushFilter(filters, 'endpoint_id', 'in', input.endpointIds);
      const page = await readPage<AuditBody>(ctx, {
        path: input.logType === 'agent' ? '/audits/agents_reports' : '/audits/management_logs',
        requestData: { filters },
        searchFrom: input.searchFrom,
        maxResults: input.maxResults,
        itemsOf: (body) => body.reply?.data,
        totalOf: (body) => body.reply?.total_count,
      });
      return {
        nextSearchFrom: page.nextSearchFrom,
        reply: {
          total_count: page.body?.reply?.total_count,
          result_count: page.items.length,
          data: page.items,
        },
      };
    },
  },
  getRiskyUsers: {
    isTool: true,
    scope: 'read',
    description:
      'List the users Cortex XDR rates most risky, highest score first, with risk_level and reasons. Needs the Identity Threat Module license.',
    input: GetRiskyUsersInputSchema,
    handler: async (ctx) => {
      // The API documents an empty JSON object as its body, without the request_data envelope.
      const body = await xdrRequest<{ reply?: RiskyUser[] }>(ctx, {
        path: '/get_risky_users',
        body: {},
      });
      const users = Array.isArray(body?.reply) ? [...body.reply] : [];
      users.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
      return { reply: users };
    },
  },
};
