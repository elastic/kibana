/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { escapeStringValue } from '@kbn/esql-utils';
import {
  getClaudeCodeOtelIndex,
  getEndpointFileIndex,
  getEndpointNetworkIndex,
  getEndpointProcessIndex,
} from '../../../../../common/entity_analytics/ai_security/activity/constants';
import {
  firstString,
  toNumber,
  toStringArray,
} from '../../../../../common/entity_analytics/ai_security/activity/esql_values';
import {
  inRange,
  PROCESS_COLUMNS,
  PROCESS_START_FILTER,
  SET_UNMAPPED_NULLIFY,
} from '../../../../../common/entity_analytics/ai_security/activity/own_process_queries';
import { toProcessEvent } from '../../../../../common/entity_analytics/ai_security/activity/process_records';
import type {
  AgentIdentity,
  ProcessRecord,
  TimeWindow,
} from '../../../../../common/entity_analytics/ai_security/activity/types';
import type { SideEffects } from '../../../../../common/entity_analytics/ai_security/activity/run_reach';
import type { TelemetryEvent } from '../../../../../common/entity_analytics/ai_security/sessions/adapters';

type EsqlRecord = Record<string, unknown>;

const LIMIT = 10_000;
const IDS_PER_QUERY = 500;
const OWN_EVENT =
  '(process.ai_agent.is_descendant IS NULL OR process.ai_agent.is_descendant == false)';

const list = (values: readonly string[]): string => values.map(escapeStringValue).join(', ');

const isMissingIndexError = (error: unknown): boolean => {
  const { message, meta } = error as { message?: string; meta?: { body?: unknown } };
  return /Unknown index|index_not_found/.test(`${message} ${JSON.stringify(meta?.body ?? '')}`);
};

/** Runs an ES|QL query. A namespace with no such data stream yet reads as no rows. */
export const esqlRecords = async (
  esClient: ElasticsearchClient,
  query: string,
  signal?: AbortSignal
): Promise<EsqlRecord[]> => {
  try {
    const { columns, values } = (await esClient.esql.query({ query }, { signal })) as unknown as {
      columns: Array<{ name: string }>;
      values: unknown[][];
    };
    return values.map((row) => Object.fromEntries(columns.map(({ name }, i) => [name, row[i]])));
  } catch (error) {
    if (isMissingIndexError(error)) return [];
    throw error;
  }
};

const chunks = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size)
  );

/** Tools and hosts that had an agent event of any kind since the time. */
export const readActiveHosts = async (
  esClient: ElasticsearchClient,
  namespace: string,
  since: string,
  signal?: AbortSignal
): Promise<Array<{ agentName: string; hostId: string }>> =>
  (
    await esqlRecords(
      esClient,
      [
        SET_UNMAPPED_NULLIFY,
        `FROM ${getEndpointProcessIndex(namespace)}`,
        `| WHERE process.ai_agent.name IS NOT NULL AND host.id IS NOT NULL AND ${inRange(since)}`,
        '| STATS events = COUNT(*) BY process.ai_agent.name, host.id',
        `| LIMIT ${LIMIT}`,
      ].join('\n'),
      signal
    )
  ).flatMap((row) => {
    const agentName = firstString(row['process.ai_agent.name']);
    const hostId = firstString(row['host.id']);
    return agentName && hostId ? [{ agentName, hostId }] : [];
  });

/** The installs (one tool, host and OS user) that ran on those hosts in the window, from the agent's own events. */
export const readInstalls = async (
  esClient: ElasticsearchClient,
  namespace: string,
  hosts: ReadonlyArray<{ agentName: string; hostId: string }>,
  window: TimeWindow,
  signal?: AbortSignal
): Promise<AgentIdentity[]> => {
  const installs = new Map<string, AgentIdentity>();
  for (const batch of chunks(hosts, 100)) {
    const filter = batch
      .map(
        ({ agentName, hostId }) =>
          `(process.ai_agent.name == ${escapeStringValue(
            agentName
          )} AND host.id == ${escapeStringValue(hostId)})`
      )
      .join(' OR ');
    const rows = await esqlRecords(
      esClient,
      [
        SET_UNMAPPED_NULLIFY,
        `FROM ${getEndpointProcessIndex(namespace)}`,
        `| WHERE (${filter}) AND ${OWN_EVENT} AND user.name IS NOT NULL AND ${inRange(
          window.from,
          window.to
        )}`,
        '| STATS events = COUNT(*) BY process.ai_agent.name, host.id, user.name',
        `| LIMIT ${LIMIT}`,
      ].join('\n'),
      signal
    );
    rows.forEach((row) => {
      const agentName = firstString(row['process.ai_agent.name']);
      const hostId = firstString(row['host.id']);
      const userName = firstString(row['user.name']);
      if (agentName && hostId && userName) {
        const entityId = `${agentName}@${hostId}@${userName}`;
        installs.set(entityId, { entityId, agentName, hostId, userName });
      }
    });
  }
  return [...installs.values()];
};

/** When each of the install's own processes ended. */
export const readEndTimes = async (
  esClient: ElasticsearchClient,
  namespace: string,
  install: AgentIdentity,
  from: string,
  signal?: AbortSignal
): Promise<Map<string, string>> => {
  const rows = await esqlRecords(
    esClient,
    [
      SET_UNMAPPED_NULLIFY,
      `FROM ${getEndpointProcessIndex(namespace)}`,
      `| WHERE process.ai_agent.name == ${escapeStringValue(
        install.agentName
      )} AND host.id == ${escapeStringValue(install.hostId)}`,
      `    AND user.name == ${escapeStringValue(install.userName)} AND ${OWN_EVENT}`,
      `    AND MV_CONTAINS(event.action, "end") AND ${inRange(from)}`,
      '| STATS ended_at = MAX(@timestamp) BY process.entity_id',
      `| LIMIT ${LIMIT}`,
    ].join('\n'),
    signal
  );
  return new Map(
    rows.flatMap((row): Array<[string, string]> => {
      const id = firstString(row['process.entity_id']);
      const endedAt = firstString(row.ended_at);
      return id && endedAt ? [[id, endedAt]] : [];
    })
  );
};

/** Processes started by what the agent ran, on its host, in the window. */
export const readDescendantStarts = async (
  esClient: ElasticsearchClient,
  namespace: string,
  install: AgentIdentity,
  window: TimeWindow,
  signal?: AbortSignal
): Promise<ProcessRecord[]> =>
  (
    await esqlRecords(
      esClient,
      [
        SET_UNMAPPED_NULLIFY,
        `FROM ${getEndpointProcessIndex(namespace)} METADATA _id, _index`,
        `| WHERE process.ai_agent.name == ${escapeStringValue(
          install.agentName
        )} AND host.id == ${escapeStringValue(install.hostId)}`,
        `    AND process.ai_agent.is_descendant == true AND ${PROCESS_START_FILTER} AND ${inRange(
          window.from,
          window.to
        )}`,
        `| KEEP ${PROCESS_COLUMNS.join(', ')}`,
        '| SORT @timestamp DESC',
        `| LIMIT ${LIMIT}`,
      ].join('\n'),
      signal
    )
  ).flatMap((row) => toProcessEvent(row) ?? []);

/** Host names by host ID, from the Defend events. */
export const readHostNames = async (
  esClient: ElasticsearchClient,
  namespace: string,
  hostIds: readonly string[],
  signal?: AbortSignal
): Promise<Map<string, string>> => {
  const names = new Map<string, string>();
  for (const batch of chunks(hostIds, IDS_PER_QUERY)) {
    const rows = await esqlRecords(
      esClient,
      [
        SET_UNMAPPED_NULLIFY,
        `FROM ${getEndpointProcessIndex(namespace)}`,
        `| WHERE host.id IN (${list(batch)}) AND host.name IS NOT NULL`,
        '| STATS name = MAX(host.name) BY host.id',
        `| LIMIT ${LIMIT}`,
      ].join('\n'),
      signal
    );
    rows.forEach((row) => {
      const id = firstString(row['host.id']);
      const name = firstString(row.name);
      if (id && name) names.set(id, name);
    });
  }
  return names;
};

const CONVERSATION =
  '| EVAL conversation_id = COALESCE(gen_ai.conversation.id, claude_code.events.session.id)';

/** Session IDs with a Claude Code telemetry event since the time. */
export const readTelemetrySessionIds = async (
  esClient: ElasticsearchClient,
  namespace: string,
  since: string,
  signal?: AbortSignal
): Promise<string[]> =>
  (
    await esqlRecords(
      esClient,
      [
        SET_UNMAPPED_NULLIFY,
        `FROM ${getClaudeCodeOtelIndex(namespace)}`,
        `| WHERE ${inRange(since)}`,
        CONVERSATION,
        '| WHERE conversation_id IS NOT NULL',
        '| STATS events = COUNT(*) BY conversation_id',
        `| LIMIT ${LIMIT}`,
      ].join('\n'),
      signal
    )
  ).flatMap((row) => firstString(row.conversation_id) ?? []);

/** Every telemetry event of these sessions, reduced to what the adapters read. */
export const readTelemetryEvents = async (
  esClient: ElasticsearchClient,
  namespace: string,
  sessionIds: readonly string[],
  signal?: AbortSignal
): Promise<Map<string, TelemetryEvent[]>> => {
  const bySession = new Map<string, TelemetryEvent[]>();
  for (const batch of chunks(sessionIds, IDS_PER_QUERY)) {
    const rows = await esqlRecords(
      esClient,
      [
        SET_UNMAPPED_NULLIFY,
        `FROM ${getClaudeCodeOtelIndex(namespace)}`,
        CONVERSATION,
        `| WHERE conversation_id IN (${list(batch)})`,
        '| EVAL event_name = COALESCE(claude_code.events.event.name, event.action),',
        '    prompt = COALESCE(TO_STRING(gen_ai.input.messages), claude_code.events.prompt_text)',
        '| KEEP @timestamp, conversation_id, event_name, gen_ai.tool.name, process.command_line,',
        '    claude_code.events.to_mode, user.email, prompt, gen_ai.request.model,',
        '    gen_ai.usage.input_tokens, gen_ai.usage.output_tokens',
        '| SORT @timestamp ASC',
        `| LIMIT ${LIMIT}`,
      ].join('\n'),
      signal
    );
    rows.forEach((row) => {
      const sessionId = firstString(row.conversation_id);
      const timestamp = firstString(row['@timestamp']);
      if (!sessionId || !timestamp) return;
      bySession.set(sessionId, [
        ...(bySession.get(sessionId) ?? []),
        {
          timestamp,
          sessionId,
          eventName: firstString(row.event_name),
          toolName: firstString(row['gen_ai.tool.name']),
          commandLine: firstString(row['process.command_line']),
          toMode: firstString(row['claude_code.events.to_mode']),
          email: firstString(row['user.email']),
          promptText: firstString(row.prompt),
          model: firstString(row['gen_ai.request.model']),
          inputTokens: toNumber(row['gen_ai.usage.input_tokens']),
          outputTokens: toNumber(row['gen_ai.usage.output_tokens']),
        },
      ]);
    });
  }
  return bySession;
};

/** Most distinct files, names or addresses read per process. A count of a process that touches more stops here. */
const MAX_VALUES_PER_PROCESS = 50;

/**
 * What the install's processes touched in the window: each process's file paths, DNS names and
 * direct addresses, from Defend's file and network events. This is the heavy read of a run.
 */
export const readSideEffects = async (
  esClient: ElasticsearchClient,
  namespace: string,
  install: AgentIdentity,
  window: TimeWindow,
  signal?: AbortSignal
): Promise<Map<string, SideEffects>> => {
  const rows = await esqlRecords(
    esClient,
    [
      SET_UNMAPPED_NULLIFY,
      `FROM ${getEndpointFileIndex(namespace)}, ${getEndpointNetworkIndex(namespace)}`,
      `| WHERE process.ai_agent.name == ${escapeStringValue(install.agentName)}`,
      `  AND host.id == ${escapeStringValue(install.hostId)} AND ${inRange(
        window.from,
        window.to
      )}`,
      '| EVAL is_network = data_stream.dataset == "endpoint.events.network",',
      '    direct_ip = CASE(dns.question.name IS NULL, destination.ip, NULL)',
      '| STATS file_events = SUM(CASE(is_network, 0, 1)),',
      '    network_events = SUM(CASE(is_network, 1, 0)),',
      `    files = MV_SLICE(VALUES(file.path), 0, ${MAX_VALUES_PER_PROCESS - 1}),`,
      `    domains = MV_SLICE(VALUES(dns.question.name), 0, ${MAX_VALUES_PER_PROCESS - 1}),`,
      `    destinations = MV_SLICE(VALUES(direct_ip), 0, ${MAX_VALUES_PER_PROCESS - 1})`,
      '  BY process.entity_id',
      `| LIMIT ${LIMIT}`,
    ].join('\n'),
    signal
  );
  return new Map(
    rows.flatMap((row): Array<[string, SideEffects]> => {
      const entityId = firstString(row['process.entity_id']);
      return entityId
        ? [
            [
              entityId,
              {
                fileEvents: toNumber(row.file_events) ?? 0,
                networkEvents: toNumber(row.network_events) ?? 0,
                files: toStringArray(row.files),
                domains: toStringArray(row.domains),
                destinations: toStringArray(row.destinations),
              },
            ],
          ]
        : [];
    })
  );
};
