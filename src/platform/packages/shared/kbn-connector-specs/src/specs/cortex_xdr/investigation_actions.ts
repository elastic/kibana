/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { endpointIdFilter, pushFilter, readPage, xdrPost, xdrRequest } from './client';
import type { Filter } from './client';
import {
  GetAuditLogsInputSchema,
  GetIndicatorsInputSchema,
  GetRiskyUsersInputSchema,
  GetScriptsInputSchema,
  GetScriptResultsInputSchema,
  GetXqlResultsInputSchema,
  InsertIndicatorsInputSchema,
  RunScriptInputSchema,
  RunXqlQueryInputSchema,
} from './types';
import type {
  GetAuditLogsInput,
  GetIndicatorsInput,
  GetScriptsInput,
  GetScriptResultsInput,
  GetXqlResultsInput,
  IndicatorInput,
  InsertIndicatorsInput,
  RunScriptInput,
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

interface InsertBody {
  reply?: { success?: boolean; validation_errors?: unknown[] };
}

/** Why Cortex XDR did not confirm an insert: the refused indicators, or the answer itself. */
const insertRefusal = (body: InsertBody | undefined): string => {
  const reply = body?.reply;
  if (reply?.validation_errors?.length) {
    return JSON.stringify(reply.validation_errors).slice(0, 500);
  }
  if (typeof reply === 'object' && reply !== null) return 'no indicator was accepted';
  return JSON.stringify(body ?? null).slice(0, 500);
};

const toVendorIndicator = (indicator: IndicatorInput) =>
  Object.fromEntries(
    Object.entries({
      indicator: indicator.indicator,
      type: indicator.type,
      severity: indicator.severity,
      expiration_date: indicator.expirationDate,
      comment: indicator.comment,
      reputation: indicator.reputation,
      reliability: indicator.reliability,
    }).filter(([, value]) => value !== undefined)
  );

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
  runScript: {
    isTool: false,
    scope: 'destroy',
    description:
      'Run a library script (script_uid from getScripts) on 1 to 1000 endpoints, with optional parameters and timeout. Cannot be undone; check is_high_risk in getScripts first. Returns actionId for getActionStatus and getScriptResults.',
    input: RunScriptInputSchema,
    handler: async (ctx, input: RunScriptInput) => {
      const body = await xdrPost<{ reply?: { action_id?: unknown } }>(
        ctx,
        '/scripts/run_script',
        {
          script_uid: input.scriptUid,
          filters: endpointIdFilter(input.endpointIds),
          // The tenant refuses a run without parameters_values (HTTP 500), so it is always sent.
          parameters_values: input.parameters ?? {},
          timeout: input.timeout,
          ...(input.caseId ? { incident_id: input.caseId } : {}),
        },
        { action: 'runScript', check: 'getScriptResults or getActionStatus' }
      );
      const actionId = body?.reply?.action_id;
      return {
        reply: body?.reply ?? null,
        actionId: actionId === undefined || actionId === null ? null : String(actionId),
      };
    },
  },
  getScriptResults: {
    isTool: true,
    scope: 'read',
    description:
      'Get the results of a runScript action by its action id: reply.script_name, reply.error_message and reply.results[] per endpoint (execution status, standard output, retrieved and failed files).',
    input: GetScriptResultsInputSchema,
    handler: async (ctx, input: GetScriptResultsInput) =>
      xdrPost(ctx, '/scripts/get_script_execution_results', {
        action_id: String(input.actionId),
      }),
  },
  insertIndicators: {
    isTool: false,
    scope: 'destroy',
    description:
      'Insert IOCs (1 to 1000), each with indicator, type and severity and optional expiration, comment, reputation and reliability. Returns success and validation_errors[] (the indicators Cortex XDR refused).',
    input: InsertIndicatorsInputSchema,
    handler: async (ctx, input: InsertIndicatorsInput) => {
      // validate: true makes Cortex XDR list the refused indicators instead of only answering true.
      const body = await xdrRequest<InsertBody>(ctx, {
        path: '/indicators/insert_jsons',
        body: { request_data: input.indicators.map(toVendorIndicator), validate: true },
        stateChanging: { action: 'insertIndicators', check: 'getIndicators' },
      });
      const reply = body?.reply;
      if (reply?.success !== true) {
        throw new Error(
          `insertIndicators: Cortex XDR did not confirm the change: ${insertRefusal(body)}`
        );
      }
      return { success: true, validation_errors: reply.validation_errors ?? [] };
    },
  },
};
