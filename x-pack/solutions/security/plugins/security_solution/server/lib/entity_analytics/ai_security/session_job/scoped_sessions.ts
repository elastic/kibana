/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { getSessionsWindow } from '../../../../../common/entity_analytics/ai_security/activity/build_agent_sessions';
import { ACTIVITY_MAX_PROCESS_EVENTS } from '../../../../../common/entity_analytics/ai_security/activity/constants';
import type { AgentIdentity } from '../../../../../common/entity_analytics/ai_security/activity/types';
import { getAgentGroup } from '../../../../../common/entity_analytics/ai_security/groups/agent_group';
import type { AgentGroup } from '../../../../../common/entity_analytics/ai_security/groups/agent_group';
import {
  computeGroupSessions,
  computeLaunchSessions,
} from '../../../../../common/entity_analytics/ai_security/sessions/compute_sessions';
import {
  getToolProcessRules,
  TOOL_PROCESS_RULES,
} from '../../../../../common/entity_analytics/ai_security/sessions/endpoint/process_rules';
import type { NormalisedGroup } from '../../../../../common/entity_analytics/ai_security/sessions/readers/types';
import { getSessionId } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import type {
  AiAgentSessionSummary,
  SessionKind,
  SessionSource,
} from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import { selectSessions } from '../../../../../common/entity_analytics/ai_security/sessions/sessions_filter';
import type { SessionsFilter } from '../../../../../common/entity_analytics/ai_security/sessions/sessions_filter';
import { readOwnProcessEvents } from './read_process_events';
import {
  readAccountHosts,
  readDescendantLinks,
  readScopedEnds,
  readScopedInstalls,
} from './read_scoped_endpoint';
import { readDescendantStarts, readHostNames, readSideEffects } from './read_session_inputs';
import { SOURCE_READERS } from './readers/registry';
import type { ReadContext, SourceReader } from './readers/types';

interface SessionScope {
  readonly from?: string;
  readonly to?: string;
  readonly filter?: SessionsFilter;
}

export interface InventoryGroup extends AgentGroup {
  readonly toolName: string;
  readonly agentId?: string;
  readonly accountEmail?: string;
  readonly hostId?: string;
  readonly hostName?: string;
  readonly userName?: string;
  readonly lastSeen: string;
  readonly sources: readonly SessionSource[];
  readonly counts: Readonly<Partial<Record<SessionKind, number>>>;
}

type AiToolsSession = Pick<AiAgentSessionSummary, 'user'> & {
  readonly event: Pick<AiAgentSessionSummary['event'], 'start'>;
  readonly gen_ai: { readonly agent: Pick<AiAgentSessionSummary['gen_ai']['agent'], 'name'> };
  readonly process?: Pick<
    NonNullable<AiAgentSessionSummary['process']>,
    'entity_id' | 'entry_leader' | 'interactive'
  >;
  readonly ai_agent_session: Pick<
    AiAgentSessionSummary['ai_agent_session'],
    'id' | 'kind' | 'requester_email'
  >;
};

export interface SessionCursor {
  readonly start: string;
  readonly sessionId: string;
  readonly source: SessionSource;
  readonly processId?: string;
  readonly evidenceId?: string;
}

interface ActivityPage {
  readonly summaries: readonly AiAgentSessionSummary[];
  readonly next?: SessionCursor;
}

interface ReadResult<T> {
  readonly data: T;
  readonly partial: boolean;
  /** The ES|QL and search requests the read made. */
  readonly queries: number;
}

const coverage = (context: ReadContext) => {
  const status = { partial: false };
  let rowLimits = 0;
  let queries = 0;
  let splitBatches = 0;
  const raw = context.esClient;
  const esql = new Proxy(raw.esql, {
    get: (target, property) =>
      property === 'query'
        ? async (...args: Parameters<typeof target.query>) => {
            queries++;
            const result = await target.query(...args);
            const { values, is_partial: isPartial } = result as {
              values?: readonly object[];
              is_partial?: boolean;
            };
            if (isPartial) status.partial = true;
            if ((values?.length ?? 0) >= 10_000) rowLimits++;
            return result;
          }
        : Reflect.get(target, property),
  });
  const esClient = new Proxy(raw, {
    get: (target, property) => {
      if (property === 'esql') return esql;
      if (property !== 'search') return Reflect.get(target, property);
      return async (...args: Parameters<ElasticsearchClient['search']>) => {
        queries++;
        const result = await target.search(...args);
        if (
          result.timed_out ||
          result._shards.failed > 0 ||
          result.hits.hits.length >= 10_000 ||
          Object.values(result.aggregations ?? {}).some(
            (agg) => 'sum_other_doc_count' in agg && Number(agg.sum_other_doc_count) > 0
          )
        ) {
          status.partial = true;
        }
        return result;
      };
    },
  });
  return {
    context: {
      ...context,
      esClient,
      onBatchSplit: () => {
        splitBatches++;
      },
    },
    status,
    isPartial: () => status.partial || rowLimits > splitBatches,
    /** The ES|QL and search requests made so far. */
    queryCount: () => queries,
  };
};

const includesTool = (filter: SessionsFilter | undefined, source: SessionSource): boolean => {
  const { asset, accounts, emails, userName, hostId, hostName } = filter ?? {};
  if (
    asset?.hostId !== undefined ||
    (asset && asset.agentName !== source) ||
    (source === 'claude_code' && (asset?.agentId !== undefined || asset?.userName !== undefined))
  ) {
    return false;
  }
  if (emails?.length || (userName && source !== 'claude_code')) return true;
  if (accounts?.length) return accounts.some(({ tool }) => tool === source);
  return !hostId && !hostName && !userName;
};

const readGroups = async <Raw>(
  reader: SourceReader<Raw>,
  context: ReadContext,
  ids: readonly string[]
): Promise<NormalisedGroup[]> =>
  [...(await reader.readGroups(context, ids)).values()].flatMap(
    (entry) => reader.normalise(entry) ?? []
  );

const groupSummaries = (groups: readonly NormalisedGroup[]): AiAgentSessionSummary[] =>
  computeGroupSessions(groups, (name, line) => TOOL_PROCESS_RULES[name]?.commandName(line));

const displayId = (summary: AiAgentSessionSummary): string | undefined =>
  getSessionId(summary) ?? summary.process?.entity_id;

const cursorFor = (summary: AiAgentSessionSummary): SessionCursor => {
  const source = summary.ai_agent_session.sources[0];
  return {
    start: summary.event.start,
    sessionId: getSessionId(summary) ?? '',
    source,
    processId: summary.process?.entity_id,
    evidenceId: summary.ai_agent_session.source_refs?.[source]?.id,
  };
};

const compare = (a: SessionCursor, b: SessionCursor): number =>
  b.start.localeCompare(a.start) ||
  a.sessionId.localeCompare(b.sessionId) ||
  a.source.localeCompare(b.source) ||
  (a.processId ?? '').localeCompare(b.processId ?? '') ||
  (a.evidenceId ?? '').localeCompare(b.evidenceId ?? '');

const candidates = async (
  context: ReadContext,
  scope: SessionScope,
  now: number,
  status: { partial: boolean },
  id?: string
) => {
  const window = getSessionsWindow(now);
  const filter = scope.filter;
  const since = window.from;
  const accountScoped = !!(
    filter?.emails?.length ||
    filter?.accounts?.length ||
    filter?.asset?.requesterEmail
  );
  const native = await Promise.all(
    SOURCE_READERS.map(async (reader) => {
      if (id) {
        const keys = reader.resolveReadKeys ? await reader.resolveReadKeys(context, id) : [id];
        return readGroups(reader, context, keys);
      }
      if (!includesTool(filter, reader.source)) return [];
      if (reader.readGroupFacts) {
        return reader.readGroupFacts(context, {
          since,
          nativeIds: [],
          ...(!accountScoped && { from: scope.from, to: scope.to }),
        });
      }
      return readGroups(reader, context, await reader.discoverChanged(context, since));
    })
  );
  const nativeGroups = native.flat();
  const accountEmails =
    !id && !filter?.hostId && !filter?.hostName && !filter?.userName
      ? [
          ...(filter?.emails ?? []),
          ...(filter?.accounts ?? []).map(({ email }) => email),
          ...(filter?.asset?.requesterEmail ? [filter.asset.requesterEmail] : []),
        ]
      : [];
  const accountIds = nativeGroups
    .filter(
      ({ endpointLink, facts }) =>
        endpointLink &&
        facts.requesterEmail &&
        accountEmails.some((email) => facts.requesterEmail?.toLowerCase() === email.toLowerCase())
    )
    .map(({ nativeId }) => nativeId);
  const accountHosts = accountEmails.length
    ? await readAccountHosts(context, window, accountEmails, accountIds)
    : undefined;
  const installs = await readScopedInstalls(context, window, filter, id, accountHosts);
  const [own, ends, links, names] = await Promise.all([
    readOwnProcessEvents({
      ...context,
      agents: installs,
      window,
      signal: context.signal ?? new AbortController().signal,
    }),
    readScopedEnds(context, installs, window),
    readDescendantLinks(context, installs, window),
    readHostNames(
      context.esClient,
      context.namespace,
      [...new Set(installs.map(({ hostId }) => hostId))],
      context.signal
    ),
  ]);
  if (
    own.failedAgents ||
    [...own.eventsByAgent.values()].some((rows) => rows.length >= ACTIVITY_MAX_PROCESS_EVENTS)
  ) {
    status.partial = true;
  }

  const linkedTools = new Set(
    SOURCE_READERS.flatMap(({ endpointLink }) => endpointLink?.agentName ?? [])
  );
  const installsByProcess = new Map<string, AgentIdentity>();
  const processKey = (summary: AiAgentSessionSummary) =>
    JSON.stringify([
      summary.gen_ai.agent.name,
      summary.host?.id,
      summary.user?.name,
      summary.process?.entity_id,
    ]);
  const launch = (
    install: AgentIdentity,
    groups: ReadonlyMap<string, NormalisedGroup>,
    descendantEvents = links.get(install.entityId) ?? [],
    sideEffects?: Awaited<ReturnType<typeof readSideEffects>>
  ) => {
    const rules = getToolProcessRules(install.agentName);
    if (!rules) return [];
    const summaries = computeLaunchSessions({
      rules,
      linkedToGroups: linkedTools.has(install.agentName),
      window,
      now,
      ownEvents: own.eventsByAgent.get(install.entityId) ?? [],
      endTimes: ends.get(install.entityId),
      descendantEvents,
      groups,
      host: { id: install.hostId, name: names.get(install.hostId) },
      userName: install.userName,
      sideEffects,
    });
    for (const summary of summaries) installsByProcess.set(processKey(summary), install);
    return summaries;
  };
  const discovered = installs.flatMap((install) => launch(install, new Map()));
  const matchesId = (summary: AiAgentSessionSummary) =>
    !id || displayId(summary) === id || summary.process?.entity_id === id;
  const linkedIds = [
    ...new Set(discovered.filter(matchesId).flatMap((session) => getSessionId(session) ?? [])),
  ];
  const existingGroups = new Map(
    nativeGroups.filter(({ endpointLink }) => endpointLink).map((group) => [group.nativeId, group])
  );
  const missingIds = linkedIds.filter((key) => !existingGroups.has(key));
  const more = await Promise.all(
    SOURCE_READERS.filter(({ endpointLink }) => endpointLink).map((reader) =>
      !id && reader.readGroupFacts
        ? reader.readGroupFacts(context, { nativeIds: missingIds })
        : readGroups(reader, context, missingIds)
    )
  );
  for (const group of more.flat()) existingGroups.set(group.nativeId, group);
  const launches = installs
    .flatMap((install) => launch(install, existingGroups))
    .filter((summary) => matchesId(summary) && (!summary.event.end || summary.event.end >= since));
  const joined = new Set(launches.flatMap((session) => getSessionId(session) ?? []));
  const standalone = groupSummaries(
    nativeGroups.filter(({ endpointLink, nativeId }) => !(endpointLink && joined.has(nativeId)))
  );
  const from = scope.from && scope.from > since ? scope.from : since;
  const summaries = selectSessions([...launches, ...standalone], { ...scope, from }).sort((a, b) =>
    compare(cursorFor(a), cursorFor(b))
  );

  const hydrate = async (page: readonly AiAgentSessionSummary[]) => {
    const endpointByProcess = new Map<string, AiAgentSessionSummary>();
    const selectedInstalls = new Set<AgentIdentity>();
    for (const summary of page) {
      const install = installsByProcess.get(processKey(summary));
      if (install) selectedInstalls.add(install);
    }
    const groups = new Map<string, NormalisedGroup>();
    const fullGroups = new Map<string, AiAgentSessionSummary>();
    await Promise.all(
      SOURCE_READERS.filter(({ readGroupFacts }) => readGroupFacts).map(async (reader) => {
        const ids = [
          ...new Set(
            page.flatMap((summary) =>
              summary.ai_agent_session.sources.includes(reader.source)
                ? getSessionId(summary) ?? []
                : []
            )
          ),
        ];
        const facts = id
          ? ids.flatMap((key) => existingGroups.get(key) ?? [])
          : await readGroups(reader, context, ids);
        for (const group of facts) {
          if (group.endpointLink) groups.set(group.nativeId, group);
          fullGroups.set(
            JSON.stringify([group.source, group.nativeId]),
            groupSummaries([group])[0]
          );
        }
      })
    );
    const byHost = new Map<string, ReturnType<typeof readDescendantStarts>>();
    await Promise.all(
      [...selectedInstalls].map(async (install) => {
        const key = JSON.stringify([install.agentName, install.hostId]);
        const descendants =
          byHost.get(key) ??
          readDescendantStarts(
            context.esClient,
            context.namespace,
            install,
            window,
            context.signal
          );
        byHost.set(key, descendants);
        const [events, reach] = await Promise.all([
          descendants,
          readSideEffects(context.esClient, context.namespace, install, window, context.signal),
        ]);
        for (const summary of launch(install, groups, events, reach)) {
          if (summary.process) endpointByProcess.set(processKey(summary), summary);
        }
      })
    );
    return page.map((summary) => {
      if (summary.process) return endpointByProcess.get(processKey(summary)) ?? summary;
      const source = summary.ai_agent_session.sources[0];
      return fullGroups.get(JSON.stringify([source, getSessionId(summary)])) ?? summary;
    });
  };

  return { summaries, hydrate };
};

/** Read and group the facts displayed in the inventory. */
export const readSessionInventory = async (
  input: ReadContext,
  scope: SessionScope = {},
  now = Date.now()
): Promise<ReadResult<Readonly<Record<string, InventoryGroup>>>> => {
  const { context, status, isPartial, queryCount } = coverage(input);
  const { summaries } = await candidates(context, scope, now, status);
  const groups = new Map<string, InventoryGroup>();
  for (const summary of summaries) {
    const { id: agentId, name: toolName } = summary.gen_ai.agent;
    const { requester_email: requesterEmail, sources, kind } = summary.ai_agent_session;
    const group = getAgentGroup({
      toolName,
      agentId,
      requesterEmail,
      hostId: summary.host?.id,
      userName: summary.user?.name,
    });
    if (group) {
      const known = groups.get(group.key);
      const seen = summary.event.end ?? summary.event.start;
      groups.set(group.key, {
        ...group,
        toolName,
        agentId,
        accountEmail: requesterEmail?.toLowerCase(),
        ...(group.kind === 'install' && {
          hostId: summary.host?.id,
          hostName: summary.host?.name,
          userName: summary.user?.name,
        }),
        lastSeen: known && known.lastSeen > seen ? known.lastSeen : seen,
        sources: [...new Set([...(known?.sources ?? []), ...sources])],
        counts: { ...known?.counts, [kind]: (known?.counts[kind] ?? 0) + 1 },
      });
    }
  }
  return { data: Object.fromEntries(groups), partial: isPartial(), queries: queryCount() };
};

/** Read one page, fetching the full list-row facts only for the selected sessions. */
export const readSessionActivity = async (
  input: ReadContext,
  scope: SessionScope & { readonly size: number; readonly after?: SessionCursor },
  now = Date.now()
): Promise<ReadResult<ActivityPage>> => {
  const { context, status, isPartial, queryCount } = coverage(input);
  const { summaries, hydrate } = await candidates(context, scope, now, status);
  const after = scope.after;
  const remaining = after
    ? summaries.filter((summary) => compare(cursorFor(summary), after) > 0)
    : summaries;
  const size = Number.isFinite(scope.size)
    ? Math.max(1, Math.min(100, Math.floor(scope.size)))
    : 25;
  const selected = remaining.slice(0, size);
  const page = await hydrate(selected);
  return {
    data: {
      summaries: page,
      ...(remaining.length > size && { next: cursorFor(selected[size - 1]) }),
    },
    partial: isPartial(),
    queries: queryCount(),
  };
};

/** Read all matching session identities and launch facts for one person or host. */
export const readAiToolsSessions = async (
  input: ReadContext,
  filter: SessionsFilter,
  now = Date.now()
): Promise<ReadResult<readonly AiToolsSession[]>> => {
  if (
    !filter.hostId &&
    !filter.hostName &&
    !filter.userName &&
    !filter.emails?.length &&
    !filter.accounts?.length
  ) {
    return { data: [], partial: false, queries: 0 };
  }
  const { context, status, isPartial, queryCount } = coverage(input);
  const { summaries } = await candidates(context, { filter }, now, status);
  const data = summaries.map((summary): AiToolsSession => {
    const { id, kind, requester_email: requesterEmail } = summary.ai_agent_session;
    const { process } = summary;
    return {
      event: { start: summary.event.start },
      gen_ai: { agent: { name: summary.gen_ai.agent.name } },
      user: summary.user,
      process: process && {
        entity_id: process.entity_id,
        interactive: process.interactive,
        entry_leader: process.entry_leader,
      },
      ai_agent_session: { id, kind, requester_email: requesterEmail },
    };
  });
  return { data, partial: isPartial(), queries: queryCount() };
};

/** Read a session using its displayed ID, or the Defend root process ID where available. */
export const readSessionById = async (
  input: ReadContext,
  sessionId: string,
  now = Date.now()
): Promise<ReadResult<AiAgentSessionSummary | undefined>> => {
  const { context, status, isPartial, queryCount } = coverage(input);
  const { summaries, hydrate } = await candidates(context, {}, now, status, sessionId);
  const matches = summaries.filter(
    (summary) => displayId(summary) === sessionId || summary.process?.entity_id === sessionId
  );
  if (matches.length > 1) status.partial = true;
  const [session] = await hydrate(matches.slice(0, 1));
  return { data: session, partial: isPartial(), queries: queryCount() };
};
