/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client as EsClient } from '@elastic/elasticsearch';
import type { ToolingLog } from '@kbn/tooling-log';
import { isAttachmentTool } from '@kbn/agent-builder-common/tools';
import { toHashedId } from '@kbn/agent-builder-server';
import pRetry from 'p-retry';

const FILESTORE_READ = 'filestore.read';

/**
 * Agent Builder anonymizes `gen_ai.conversation.id` before exporting spans
 * unless the `agentBuilder:tracing:includeRealIds` uiSetting is enabled — and it
 * defaults to `false`. The workflow step output, by contrast, always carries the
 * *real* dashed-UUID conversation id. Joining the raw id against exported spans
 * therefore matches nothing on a default-configured stack, which reads as "the
 * agent emitted no tool spans" rather than as an id-space mismatch.
 *
 * Reuses `toHashedId` — the same function `AgentBuilderSpanProcessor` applies —
 * so the two sides cannot drift.
 */
const expandWithHashedIds = (ids: string[]): string[] => {
  const expanded: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    for (const variant of [id, toHashedId(id)]) {
      if (!seen.has(variant)) {
        seen.add(variant);
        expanded.push(variant);
      }
    }
  }
  return expanded;
};

interface EsqlResponse {
  columns: Array<{ name: string; type: string }>;
  values: unknown[][];
}

/**
 * Explicit because ES|QL otherwise applies an implicit 1000-row default and
 * truncates silently, which would score routing against a partial trajectory
 * rather than fail visibly.
 */
const TOOL_SPAN_LIMIT = 10_000;

const assertSafeEsqlString = (value: string): string => {
  // Values are interpolated into ES|QL string literals, so reject anything
  // that could break out of one.
  if (!/^[A-Za-z0-9._-]+$/.test(value)) {
    throw new Error(`Unsafe value for ES|QL string literal: ${value}`);
  }
  return value;
};

const TOOL_NAME_COLUMN = 'attributes.gen_ai.tool.name';
const TOOL_FAILED_COLUMN = 'attributes.gen_ai.tool.call.failed';

/**
 * ES|QL rejects a query that references a field no index in the pattern maps.
 * When the agent never called a tool on a fresh stack, no TOOL span was ever
 * indexed, so the tool attributes are unmapped and the ordered-tool query
 * fails verification on every attempt, even though the conversation's spans
 * are present. These columns are dropped from the query when ES reports them
 * as unknown.
 */
const OPTIONAL_TOOL_COLUMNS: readonly string[] = [TOOL_NAME_COLUMN, TOOL_FAILED_COLUMN];

const getUnknownColumns = (error: unknown): string[] => {
  const reason = (error as { meta?: { body?: { error?: { reason?: unknown } } } })?.meta?.body
    ?.error?.reason;
  const text = [error instanceof Error ? error.message : String(error), reason]
    .filter((part): part is string => typeof part === 'string')
    .join('\n');
  return [...text.matchAll(/Unknown column \[([^\]]+)\]/g)].map((match) => match[1]);
};

const buildOrderedToolQuery = ({
  conversationIds,
  indexPattern,
  excludeToolIds,
  includeFailures,
  unmappedColumns,
}: {
  conversationIds: string[];
  indexPattern: string;
  excludeToolIds: string[];
  includeFailures: boolean;
  unmappedColumns: ReadonlySet<string>;
}): string => {
  const conversationClause =
    conversationIds.length === 1
      ? `attributes.gen_ai.conversation.id == "${assertSafeEsqlString(conversationIds[0])}"`
      : `attributes.gen_ai.conversation.id IN (${conversationIds
          .map((id) => `"${assertSafeEsqlString(id)}"`)
          .join(', ')})`;

  const excludeClause = excludeToolIds
    .map((id) => `AND tool_id != "${assertSafeEsqlString(id)}"`)
    .join('\n  ');

  const toolIdExpression = unmappedColumns.has(TOOL_NAME_COLUMN)
    ? 'name'
    : `COALESCE(${TOOL_NAME_COLUMN}, name)`;
  const keepFailed = includeFailures && !unmappedColumns.has(TOOL_FAILED_COLUMN);

  return `
FROM ${indexPattern}
| WHERE ${conversationClause}
  AND attributes.elastic.inference.span.kind == "TOOL"
| SORT @timestamp ASC
| EVAL tool_id = ${toolIdExpression}
| WHERE tool_id IS NOT NULL
  ${excludeClause}
| KEEP @timestamp, tool_id${keepFailed ? `, ${TOOL_FAILED_COLUMN}` : ''}
| LIMIT ${TOOL_SPAN_LIMIT}
`.trim();
};

const buildSpanProbeQuery = ({
  conversationIds,
  indexPattern,
}: {
  conversationIds: string[];
  indexPattern: string;
}): string => {
  const conversationClause =
    conversationIds.length === 1
      ? `attributes.gen_ai.conversation.id == "${assertSafeEsqlString(conversationIds[0])}"`
      : `attributes.gen_ai.conversation.id IN (${conversationIds
          .map((id) => `"${assertSafeEsqlString(id)}"`)
          .join(', ')})`;

  return `
FROM ${indexPattern}
| WHERE ${conversationClause}
| STATS span_count = COUNT(*)
`.trim();
};

const isToolId = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/**
 * Agent Builder gives every agent its attachment tools, even one with an empty tool list. They
 * fetch no evidence, so they are dropped; Agent Builder's own list also covers future ones.
 */
const isAgentToolCall = (value: unknown): value is string =>
  isToolId(value) && !isAttachmentTool(value);

/** Every tool id in the response, attachment tools included. */
const parseAllToolIds = (response: EsqlResponse): string[] => {
  const toolCol = response.columns.findIndex((column) => column.name === 'tool_id');
  if (toolCol === -1) {
    return [];
  }

  return response.values.map((row) => row[toolCol]).filter(isToolId);
};

const parseToolIds = (response: EsqlResponse): string[] =>
  parseAllToolIds(response).filter(isAgentToolCall);

const parseFailedToolIds = (response: EsqlResponse): string[] => {
  const toolCol = response.columns.findIndex((column) => column.name === 'tool_id');
  const failedCol = response.columns.findIndex((column) => column.name === TOOL_FAILED_COLUMN);
  if (toolCol === -1 || failedCol === -1) {
    return [];
  }

  return response.values
    .filter((row) => row[failedCol] === true)
    .map((row) => row[toolCol])
    .filter(isAgentToolCall);
};

const normalizeConversationIds = (conversationIds: string | string[] | undefined): string[] => {
  if (conversationIds === undefined) {
    return [];
  }
  const ids = (Array.isArray(conversationIds) ? conversationIds : [conversationIds]).filter(
    (id): id is string => typeof id === 'string' && id.length > 0
  );
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of ids) {
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
};

export interface ReadAgentToolCallsFromTracesParams {
  /** Golden/Scout ES client that holds OTEL traces. Optional → unavailable. */
  traceEsClient: EsClient | undefined;
  /**
   * One or more `ai.agent` conversation ids. Prefer an array when the workflow
   * has multiple agent steps — a single id silently drops later steps' spans.
   */
  conversationIds: string | string[] | undefined;
  log: ToolingLog;
  /** Defaults to `traces-*` (golden cluster / Scout EDOT export). */
  indexPattern?: string;
  /** Tool names to drop (default: filestore.read); attachment tools are always dropped. */
  excludeToolIds?: string[];
  /** When true, also return tools whose `gen_ai.tool.call.failed` flag is set. */
  includeFailures?: boolean;
}

export interface ReadAgentToolCallsFromTracesResult {
  toolCallIds: string[];
  failedToolCallIds?: string[];
  /** True when the client/join key was missing, or traces could not be read. */
  unavailable: boolean;
}

/**
 * Reads ordered agent tool-call names from OTEL spans for Watch/Worker evals.
 *
 * This is Security-private eval infra (not `@kbn/evals`): the join key for
 * workflow → `ai.agent` is `conversation_id` ↔ `gen_ai.conversation.id`, which
 * is different from Agent Builder converse evaluators that join on `trace.id`.
 */
export const readAgentToolCallsFromTraces = async ({
  traceEsClient,
  conversationIds,
  log,
  indexPattern = 'traces-*',
  excludeToolIds = [FILESTORE_READ],
  includeFailures = false,
}: ReadAgentToolCallsFromTracesParams): Promise<ReadAgentToolCallsFromTracesResult> => {
  const ids = expandWithHashedIds(normalizeConversationIds(conversationIds));

  if (!traceEsClient || ids.length === 0) {
    return { toolCallIds: [], unavailable: true };
  }

  try {
    // Validated once, outside pRetry: a rejected (unsafe) id is a permanent
    // failure and must not burn retries.
    const queryParams = { conversationIds: ids, indexPattern, excludeToolIds, includeFailures };
    buildOrderedToolQuery({ ...queryParams, unmappedColumns: new Set() }); // validates ids; throws before any request
    const spanProbeQuery = buildSpanProbeQuery({ conversationIds: ids, indexPattern });
    const runOrderedToolQuery = async (unmappedColumns: Set<string>): Promise<EsqlResponse> => {
      for (;;) {
        try {
          return await traceEsClient.transport.request<EsqlResponse>({
            method: 'POST',
            path: '/_query',
            body: { query: buildOrderedToolQuery({ ...queryParams, unmappedColumns }) },
          });
        } catch (error) {
          const newlyUnmapped = getUnknownColumns(error).filter(
            (column) => OPTIONAL_TOOL_COLUMNS.includes(column) && !unmappedColumns.has(column)
          );
          if (newlyUnmapped.length === 0) {
            throw error;
          }
          newlyUnmapped.forEach((column) => unmappedColumns.add(column));
        }
      }
    };

    const response = await pRetry(
      async () => {
        // Fresh per attempt, deliberately: an unmapped column is a property of
        // the index AT THIS MOMENT. `attributes.gen_ai.tool.call.failed` is
        // unmapped only until the first TOOL span is indexed, and this retry
        // loop exists precisely because that span may still be in flight — so a
        // set cached across attempts would keep dropping the failure column on
        // the attempt that finally had it mapped, and `includeFailures` would
        // report no failed tools for a span that does carry the flag.
        const result = await runOrderedToolQuery(new Set<string>());

        // Attachment-tool spans count here: they prove the conversation's spans are indexed.
        if (parseAllToolIds(result).length > 0) {
          return result;
        }

        // Empty tool list may mean "agent called no tools" OR "spans not yet
        // searchable". Probe for any span on these conversation ids; if none
        // exist yet, retry. If spans exist but no TOOL spans, accept empty.
        const probe = await traceEsClient.transport.request<EsqlResponse>({
          method: 'POST',
          path: '/_query',
          body: { query: spanProbeQuery },
        });
        const spanCount = (probe.values[0]?.[0] as number | undefined) ?? 0;
        if (spanCount === 0) {
          throw new Error(`No spans yet for conversation id(s) ${ids.join(', ')} — indexing lag`);
        }

        return result;
      },
      {
        retries: 5,
        minTimeout: 1000,
        maxTimeout: 4000,
        onFailedAttempt: (error) => {
          log.warning(
            `Could not resolve tool calls for conversation id(s) ${ids.join(', ')} ` +
              `(attempt ${error.attemptNumber}/${error.retriesLeft + error.attemptNumber}): ${
                error.message
              }`
          );
        },
      }
    );

    const toolCallIds = parseToolIds(response);
    if (!includeFailures) {
      return { toolCallIds, unavailable: false };
    }

    return {
      toolCallIds,
      failedToolCallIds: parseFailedToolIds(response),
      unavailable: false,
    };
  } catch (error) {
    log.warning(
      `Failed to read agent tool calls for conversation id(s) ${ids.join(', ')}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return { toolCallIds: [], unavailable: true };
  }
};
