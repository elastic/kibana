/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import { getEndpointProcessIndex } from '../../../../../common/entity_analytics/ai_security/activity/constants';
import { firstString } from '../../../../../common/entity_analytics/ai_security/activity/esql_values';
import {
  inRange,
  PROCESS_START_FILTER,
  SET_UNMAPPED_NULLIFY,
} from '../../../../../common/entity_analytics/ai_security/activity/own_process_queries';
import { toProcessEvent } from '../../../../../common/entity_analytics/ai_security/activity/process_records';
import type {
  AgentIdentity,
  ProcessRecord,
  TimeWindow,
} from '../../../../../common/entity_analytics/ai_security/activity/types';
import { TOOL_PROCESS_RULES } from '../../../../../common/entity_analytics/ai_security/sessions/endpoint/process_rules';
import type { SessionsFilter } from '../../../../../common/entity_analytics/ai_security/sessions/sessions_filter';
import { esqlRecords } from './read_session_inputs';
import type { ReadContext } from './readers/types';

const LIMIT = 10_000;
const tool = 'process.ai_agent.name';
const host = 'host.id';
const user = 'user.name';
const processId = 'process.entity_id';
const sessionId = 'process.ai_agent.session_id';
const email = 'process.ai_agent.email';
const own = '(process.ai_agent.is_descendant IS NULL OR process.ai_agent.is_descendant == false)';

const terms = (field: string, values: readonly string[]): string =>
  values.length ? `${field} IN (${values.map(escapeStringValue).join(', ')})` : 'false';

const source = ({ namespace }: ReadContext) => [
  SET_UNMAPPED_NULLIFY,
  `FROM ${getEndpointProcessIndex(namespace)}`,
];

const query = (context: ReadContext, clauses: readonly string[]) =>
  esqlRecords(
    context.esClient,
    [...source(context), ...clauses, `| LIMIT ${LIMIT}`].join('\n'),
    context.signal
  );

type Host = Pick<AgentIdentity, 'hostId' | 'agentName'>;
const hostKey = ({ agentName, hostId }: Host) => JSON.stringify([agentName, hostId]);
const hostFilter = ({ agentName, hostId }: Host) =>
  `(${terms(tool, [agentName])} AND ${terms(host, [hostId])})`;

const getHost = (row: Record<string, unknown>): Host | undefined => {
  const agentName = firstString(row[tool]);
  const hostId = firstString(row[host]);
  if (agentName && hostId) return { agentName, hostId };
};

const alternatives = (filter: SessionsFilter) => {
  const clauses = [];
  if (filter.hostId) clauses.push(terms(host, [filter.hostId]));
  if (filter.hostName && !filter.hostId) clauses.push('true');
  if (filter.userName) clauses.push(terms(user, [filter.userName]));
  if (filter.accounts?.length)
    clauses.push(
      terms(
        tool,
        filter.accounts.map(({ tool: name }) => name)
      )
    );
  if (filter.emails?.length) clauses.push('true');
  return clauses.length ? `(${clauses.join(' OR ')})` : 'true';
};

/** Restrict installs to keys that can contribute to the filter or direct lookup. */
export const readScopedInstalls = async (
  context: ReadContext,
  window: TimeWindow,
  filter: SessionsFilter = {},
  id?: string,
  accountHosts?: readonly Host[]
): Promise<AgentIdentity[]> => {
  const { asset } = filter;
  const toolNames = asset
    ? [asset.agentName].filter((name) => !!TOOL_PROCESS_RULES[name])
    : Object.keys(TOOL_PROCESS_RULES);
  if (!toolNames.length || asset?.agentId !== undefined) return [];
  const hostName = filter.hostName;
  const needsName =
    !filter.hostId &&
    hostName &&
    !filter.userName &&
    !filter.emails?.length &&
    !filter.accounts?.length;
  const names = needsName
    ? await query(context, [
        '| WHERE host.id IS NOT NULL AND host.name IS NOT NULL',
        '| STATS name = MAX(host.name) BY host.id',
        `| WHERE name == ${escapeStringValue(hostName)}`,
      ])
    : undefined;
  const lookup = id
    ? await query(context, [
        `| WHERE ${inRange(window.from, window.to)} AND (${terms(processId, [id])} OR ${terms(
          sessionId,
          [id]
        )})`,
        `| STATS records = COUNT(*) BY ${tool}, ${host}`,
      ])
    : undefined;
  const hosts = lookup?.flatMap((row) => getHost(row) ?? []) ?? accountHosts;
  if (hosts?.length === 0 || names?.length === 0) return [];
  // Keep a whole install for the root rules. A matching descendant need not carry its root's user.
  const scope = [
    terms(tool, toolNames),
    alternatives(filter),
    ...(asset?.hostId === undefined ? [] : [terms(host, [asset.hostId])]),
    ...(asset?.userName === undefined ? [] : [terms(user, [asset.userName])]),
    ...(names
      ? [
          terms(
            host,
            names.flatMap((row) => firstString(row[host]) ?? [])
          ),
        ]
      : []),
    ...(hosts ? [`(${hosts.map(hostFilter).join(' OR ')})`] : []),
  ];
  const rows = await query(context, [
    `| WHERE ${[...scope, own, PROCESS_START_FILTER, inRange(window.from, window.to)].join(
      ' AND '
    )}`,
    `    AND ${host} IS NOT NULL AND ${user} IS NOT NULL`,
    `| STATS records = COUNT(*) BY ${tool}, ${host}, ${user}`,
  ]);
  return rows.flatMap((row) => {
    const machine = getHost(row);
    const userName = firstString(row[user]);
    return machine && userName
      ? { ...machine, userName, entityId: `${machine.agentName}@${machine.hostId}@${userName}` }
      : [];
  });
};

export const readAccountHosts = async (
  context: ReadContext,
  window: TimeWindow,
  emails: readonly string[],
  nativeIds: readonly string[]
): Promise<Host[]> => {
  const rows = await query(context, [
    `| WHERE ${inRange(window.from, window.to)} AND ${PROCESS_START_FILTER}`,
    `    AND (${terms(
      `TO_LOWER(${email})`,
      emails.map((value) => value.toLowerCase())
    )} OR ${terms(sessionId, nativeIds)})`,
    `| STATS records = COUNT(*) BY ${tool}, ${host}`,
  ]);
  return rows.flatMap((row) => getHost(row) ?? []);
};

const chunks = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size)
  );

// Splitting capped batches preserves the original per-host limit and bounds each request's clauses.
// A single host that still fills the limit is read again from the oldest row it returned, so a busy machine is
// read whole. `newestFirst` is for a read sorted newest first, which can resume from its last row.
const readHostBatches = async (
  context: ReadContext,
  hosts: readonly Host[],
  clauses: (filter: string, upTo?: string) => readonly string[],
  batchSize = 100,
  newestFirst = false
): Promise<Array<Record<string, unknown>>> => {
  const read = async (batch: readonly Host[]): Promise<Array<Record<string, unknown>>> => {
    const filter = `${terms(tool, [batch[0].agentName])} AND ${terms(
      host,
      batch.map(({ hostId }) => hostId)
    )}`;
    const rows = await query(context, clauses(filter));
    if (rows.length < LIMIT) return rows;
    if (batch.length === 1) return newestFirst ? readOlder(filter, rows) : rows;
    context.onBatchSplit?.();
    const middle = Math.ceil(batch.length / 2);
    return [...(await read(batch.slice(0, middle))), ...(await read(batch.slice(middle)))];
  };
  const readOlder = async (
    filter: string,
    first: Array<Record<string, unknown>>
  ): Promise<Array<Record<string, unknown>>> => {
    const seen = new Set(first.map((row) => JSON.stringify(row)));
    const all = [...first];
    let page = first;
    while (page.length >= LIMIT) {
      const oldest = firstString(page[page.length - 1]['@timestamp']);
      if (!oldest) return all;
      const next = await query(context, clauses(filter, oldest));
      const fresh = next.filter((row) => !seen.has(JSON.stringify(row)));
      // Every row of a full page shares one timestamp, so it can't be read past. That read stays partial.
      if (fresh.length === 0) return all;
      context.onBatchSplit?.();
      fresh.forEach((row) => seen.add(JSON.stringify(row)));
      all.push(...fresh);
      page = next;
    }
    return all;
  };
  const rows = [];
  const byTool = new Map<string, Host[]>();
  for (const entry of hosts) {
    const toolHosts = byTool.get(entry.agentName) ?? [];
    toolHosts.push(entry);
    byTool.set(entry.agentName, toolHosts);
  }
  for (const toolHosts of byTool.values()) {
    for (const batch of chunks(toolHosts, batchSize)) rows.push(...(await read(batch)));
  }
  return rows;
};

/** Fetch just the descendant fields used to identify sessions and accounts. */
export const readDescendantLinks = async (
  context: ReadContext,
  installs: readonly AgentIdentity[],
  window: TimeWindow
): Promise<Map<string, ProcessRecord[]>> => {
  const hosts = [...new Map(installs.map((install) => [hostKey(install), install])).values()];
  const rows = await readHostBatches(
    context,
    hosts,
    (filter, upTo) => [
      `| WHERE ${filter} AND process.ai_agent.is_descendant == true AND ${PROCESS_START_FILTER}`,
      `    AND ${inRange(window.from, window.to)}${
        upTo ? ` AND @timestamp <= ${escapeStringValue(upTo)}` : ''
      }`,
      `| KEEP @timestamp, ${tool}, ${host}, ${processId}, process.parent.entity_id, process.Ext.ancestry, event.action, process.ai_agent.is_descendant, ${sessionId}, ${email}`,
      '| SORT @timestamp DESC',
    ],
    32,
    true
  );
  const byHost = new Map<string, ProcessRecord[]>();
  for (const row of rows) {
    const machine = getHost(row);
    const event = toProcessEvent(row);
    if (machine && event) {
      const key = hostKey(machine);
      byHost.set(key, [...(byHost.get(key) ?? []), event]);
    }
  }
  return new Map(installs.map((install) => [install.entityId, byHost.get(hostKey(install)) ?? []]));
};

/** Read end times for the selected tool and host combinations. */
export const readScopedEnds = async (
  context: ReadContext,
  installs: readonly AgentIdentity[],
  window: TimeWindow
): Promise<Map<string, Map<string, string>>> => {
  const hosts = [...new Map(installs.map((install) => [hostKey(install), install])).values()];
  const rows = await readHostBatches(context, hosts, (filter) => [
    `| WHERE ${filter} AND ${own} AND MV_CONTAINS(event.action, "end") AND ${inRange(window.from)}`,
    `| STATS ended_at = MAX(@timestamp) BY ${tool}, ${host}, ${user}, ${processId}`,
  ]);
  const result = new Map(installs.map(({ entityId }) => [entityId, new Map<string, string>()]));
  for (const row of rows) {
    const machine = getHost(row);
    const end = firstString(row.ended_at);
    const process = firstString(row[processId]);
    const userName = firstString(row[user]);
    if (machine && end && process && userName) {
      result.get(`${machine.agentName}@${machine.hostId}@${userName}`)?.set(process, end);
    }
  }
  return result;
};
