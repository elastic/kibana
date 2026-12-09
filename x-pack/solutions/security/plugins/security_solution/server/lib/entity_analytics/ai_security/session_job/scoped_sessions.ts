/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { getSessionsWindow } from '../../../../../common/entity_analytics/ai_security/activity/build_agent_sessions';
import type {
  TimeWindow,
  AgentIdentity,
} from '../../../../../common/entity_analytics/ai_security/activity/types';
import { ACTIVITY_MAX_PROCESS_EVENTS } from '../../../../../common/entity_analytics/ai_security/activity/constants';
import {
  getAgentGroup,
  type AgentGroup,
} from '../../../../../common/entity_analytics/ai_security/groups/agent_group';
import type {
  InventoryAlertSession,
  InventoryGroup,
  InventoryReadResponse,
} from '../../../../../common/entity_analytics/ai_security/groups/inventory_read';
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
  AiToolsSessionSummary,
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
  readonly orderByCursor?: boolean;
}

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

const PAGE_MARGIN_MS = 10 * 60 * 1000;

const clampTime = (time: number, { from, to }: TimeWindow): string =>
  new Date(Math.min(Math.max(time, Date.parse(from)), Date.parse(to))).toISOString();

/**
 * The span of the sessions on a page, with a margin, inside the read window. A session still running has no
 * end, so its span runs to the end of the window.
 */
const getPageWindow = (
  sessions: readonly AiAgentSessionSummary[],
  window: TimeWindow
): TimeWindow => {
  const starts = sessions.map(({ event }) => Date.parse(event.start));
  if (sessions.length === 0 || starts.some(Number.isNaN)) return window;
  const ends = sessions.map(({ event }) => (event.end ? Date.parse(event.end) : undefined));
  const running = ends.some((end) => end === undefined || Number.isNaN(end));
  return {
    from: clampTime(Math.min(...starts) - PAGE_MARGIN_MS, window),
    to: running ? window.to : clampTime(Math.max(...(ends as number[])) + PAGE_MARGIN_MS, window),
  };
};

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
  const summaries = selectSessions([...launches, ...standalone], { ...scope, from });
  if (scope.orderByCursor !== false) {
    summaries.sort((a, b) => compare(cursorFor(a), cursorFor(b)));
  }

  const hydrate = async (page: readonly AiAgentSessionSummary[], includeProcessDetails = true) => {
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
                ? (getSessionId(summary) ?? [])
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
        if (!includeProcessDetails) {
          for (const summary of launch(install, groups)) {
            if (summary.process) endpointByProcess.set(processKey(summary), summary);
          }
          return;
        }
        // Only the page's own sessions are shown, so read what happened around them. A machine with a month of
        // history would otherwise fill the read's row limit with nights nobody opened.
        const around = getPageWindow(
          page.filter((summary) => installsByProcess.get(processKey(summary)) === install),
          window
        );
        const key = JSON.stringify([install.agentName, install.hostId, around.from, around.to]);
        const descendants =
          byHost.get(key) ??
          readDescendantStarts(
            context.esClient,
            context.namespace,
            install,
            around,
            context.signal
          );
        byHost.set(key, descendants);
        const [events, reach] = await Promise.all([
          descendants,
          readSideEffects(context.esClient, context.namespace, install, around, context.signal),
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

  const hostedServices = new Map(
    nativeGroups.flatMap(({ source, nativeId, facts }) =>
      facts.hostedService
        ? [[JSON.stringify([source, nativeId]), facts.hostedService] as const]
        : []
    )
  );
  return { summaries, hydrate, hostedServices };
};

const MAX_INVENTORY_GROUPS = 10_000;
const MAX_MACHINES_PER_GROUP = 10_000;

const addToGroup = (
  group: AgentGroup,
  summary: AiAgentSessionSummary,
  placed: InventoryAlertSession,
  known: InventoryGroup | undefined
): InventoryGroup => {
  const { toolName, hostId, hostName, requesterEmail, sources, kind, isMock } = placed;
  const userName = summary.user?.name;
  const seen = summary.event.end ?? summary.event.start;
  const machines = known?.machines ?? [];
  const newMachine = hostId && !machines.some((machine) => machine.hostId === hostId);
  const unattended =
    summary.process?.interactive !== true &&
    summary.process?.entry_leader?.entry_meta?.type !== undefined;
  return {
    ...group,
    toolName,
    agentId: summary.gen_ai.agent.id,
    accountEmail: requesterEmail?.toLowerCase(),
    ...(group.kind === 'install' && { hostId, hostName, userName }),
    lastSeen: known && known.lastSeen > seen ? known.lastSeen : seen,
    sources: [...new Set([...(known?.sources ?? []), ...sources])],
    counts: { ...known?.counts, [kind]: (known?.counts[kind] ?? 0) + 1 },
    machines:
      hostId && newMachine && machines.length < MAX_MACHINES_PER_GROUP
        ? [...machines, { hostId, hostName }]
        : machines,
    unattendedSessions: (known?.unattendedSessions ?? 0) + Number(unattended),
    mockOnly: (known?.mockOnly ?? true) && isMock,
  };
};

type InventoryData = Pick<
  InventoryReadResponse,
  'groups' | 'sessions' | 'conversations' | 'processes'
>;

/**
 * Read the grouping facts, and index each session by the conversation and the launch process it came from. The page
 * joins its own alerts and findings to that index, so the request carries no evidence.
 */
export const readSessionInventory = async (
  input: ReadContext,
  now = Date.now()
): Promise<ReadResult<InventoryData>> => {
  const { context, status, isPartial, queryCount } = coverage(input);
  const { summaries } = await candidates(context, { orderByCursor: false }, now, status);
  const groups = new Map<string, InventoryGroup>();
  const sessions = new Map<string, InventoryAlertSession>();
  const conversations = new Map<string, string>();
  const processes = new Map<string, string>();
  const placements = summaries.flatMap((summary) => {
    const sessionId = displayId(summary);
    if (!sessionId) return [];
    const { name: toolName, id: agentId } = summary.gen_ai.agent;
    const { requester_email: requesterEmail, kind, sources } = summary.ai_agent_session;
    const { id: hostId, name: hostName } = summary.host ?? {};
    const group = getAgentGroup({
      toolName,
      agentId,
      requesterEmail,
      hostId,
      userName: summary.user?.name,
    });
    const placed: InventoryAlertSession = {
      sessionId,
      assetKey: group?.key,
      hostId,
      toolName,
      isMock: !!summary.tags?.includes('poc-mock'),
      start: summary.event.start,
      kind,
      sources,
      hostName,
      requesterEmail,
    };
    return [{ summary, group, placed }];
  });
  for (const { summary, placed } of placements) {
    const conversationId = summary.ai_agent_session.id;
    const processEntityId = summary.process?.entity_id;
    sessions.set(placed.sessionId, placed);
    // The first session with a key keeps it, as the page's own order of sessions would.
    if (conversationId && !conversations.has(conversationId)) {
      conversations.set(conversationId, placed.sessionId);
    }
    if (processEntityId && !processes.has(processEntityId)) {
      processes.set(processEntityId, placed.sessionId);
    }
  }
  for (const { summary, group, placed } of placements) {
    const known = group && groups.get(group.key);
    if (
      known &&
      placed.hostId &&
      known.machines.length === MAX_MACHINES_PER_GROUP &&
      !known.machines.some(({ hostId }) => hostId === placed.hostId)
    ) {
      status.partial = true;
    }
    if (group) groups.set(group.key, addToGroup(group, summary, placed, known || undefined));
  }
  const orderedGroups = [...groups.entries()].sort(([, a], [, b]) =>
    b.lastSeen.localeCompare(a.lastSeen)
  );
  if (orderedGroups.length > MAX_INVENTORY_GROUPS) status.partial = true;
  return {
    data: {
      groups: Object.fromEntries(orderedGroups.slice(0, MAX_INVENTORY_GROUPS)),
      sessions: Object.fromEntries(sessions),
      conversations: Object.fromEntries(conversations),
      processes: Object.fromEntries(processes),
    },
    partial: isPartial(),
    queries: queryCount(),
  };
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
): Promise<ReadResult<readonly AiToolsSessionSummary[]>> => {
  if (
    !filter.asset &&
    !filter.hostId &&
    !filter.hostName &&
    !filter.userName &&
    !filter.emails?.length &&
    !filter.accounts?.length
  ) {
    return { data: [], partial: false, queries: 0 };
  }
  const { context, status, isPartial, queryCount } = coverage(input);
  const { summaries, hydrate, hostedServices } = await candidates(context, { filter }, now, status);
  // Preserve every session identity, and bound the additional vendor evidence read for the asset.
  const detailLimit = 100;
  const detailed = filter.asset ? await hydrate(summaries.slice(0, detailLimit), false) : [];
  if (filter.asset && summaries.length > detailLimit) status.partial = true;
  const data = [...detailed, ...summaries.slice(detailed.length)].map(
    (summary): AiToolsSessionSummary => {
      const { id, kind, requester_email: requesterEmail } = summary.ai_agent_session;
      const { process } = summary;
      if (filter.asset) {
        const hostedService = hostedServices.get(
          JSON.stringify([summary.ai_agent_session.sources[0], id])
        );
        return {
          event: summary.event,
          gen_ai: summary.gen_ai,
          host: summary.host,
          tags: summary.tags,
          user: summary.user,
          process,
          ai_agent_session: {
            ...summary.ai_agent_session,
            ...(hostedService && { hosted_service: hostedService }),
          },
        };
      }
      return {
        event: { start: summary.event.start },
        gen_ai: { agent: summary.gen_ai.agent },
        host: summary.host,
        tags: summary.tags,
        user: summary.user,
        process: process && {
          entity_id: process.entity_id,
          interactive: process.interactive,
          entry_leader: process.entry_leader,
        },
        ai_agent_session: {
          id,
          kind,
          requester_email: requesterEmail,
          sources: summary.ai_agent_session.sources,
        },
      };
    }
  );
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
