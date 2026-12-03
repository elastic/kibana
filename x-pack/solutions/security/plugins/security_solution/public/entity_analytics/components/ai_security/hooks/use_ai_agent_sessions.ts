/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useQuery } from '@kbn/react-query';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { ACTIVITY_MAX_PROCESS_EVENTS, AI_AGENTS_QUERY_KEYS } from '../constants';
import {
  buildDescendantProcessesQuery,
  buildOtelEventsQuery,
  buildOwnProcessesQuery,
  buildProcessSideEffectsQuery,
} from '../queries/activity_queries';
import { isDefined } from '../queries/parse_rows';
import { toOtelRecord, toProcessEvent, toSideEffects } from '../activity/build_agent_activity';
import { buildSessionDetail, getSessionWindow } from '../activity/build_agent_sessions';
import {
  buildSessionsFromSummaries,
  getSessionCommands,
} from '../activity/sessions_from_summaries';
import type {
  AgentSession,
  AgentSessionDetail,
  AgentSessions,
  OtelMatch,
  ProcessRecord,
} from '../activity/types';
import type { SessionCommands } from '../activity/session_commands';
import { useSessionAlerts } from '../sessions/use_session_alerts';
import type { SessionsState } from '../sessions/sessions_state';
import { getSessionsState } from '../sessions/sessions_state';
import type { AgentIdentity, AgentRow } from '../types';
import { isClaudeCode } from '../utils';
import { fetchOrderedArgs, optionalRecords, recordsIfIndexExists } from './use_ai_agents';
import {
  useAgentSessionRecords,
  useSessionRecords,
  useSessionsEnabled,
} from './use_session_summaries';

const NO_ALERTS: never[] = [];

/**
 * The agent's sessions in the last 30 days, newest first, from its session summaries: across every
 * machine and source, with the machine on each row. `state` says why there are none when the
 * setting is off, the read is loading, the index isn't there yet or the read failed.
 */
export const useAiAgentSessions = (agent: AgentRow | AgentIdentity | undefined) => {
  const records = useAgentSessionRecords(agent?.entityId);
  const alerts = useSessionAlerts();
  const enabled = useSessionsEnabled();
  const state: SessionsState = getSessionsState({
    enabled,
    isLoading: records.isLoading || (!!agent && enabled && alerts.isLoading),
    isError: records.isError,
    missing: records.data?.missing,
  });
  const agentId = agent?.entityId;
  const data = useMemo((): AgentSessions | undefined => {
    if (!agentId || state !== 'ready' || !records.data) return undefined;
    return buildSessionsFromSummaries({
      records: records.data.data,
      // Each alert finds its session by the session ID or process in its own source, so no store stamp is read.
      alerts: alerts.data ?? NO_ALERTS,
      now: records.dataUpdatedAt,
    });
  }, [agentId, state, records.data, records.dataUpdatedAt, alerts.data]);
  return { data, state, isLoading: state === 'loading', isError: state === 'error' };
};

/**
 * One session by its summary ID, whether or not it has an agent or an account. It is built the same
 * way as an agent's sessions, so the same row and the same timeline show it. `notFound` is true when
 * the summaries were read and none has this ID.
 */
export const useAiAgentSession = (sessionId: string) => {
  const records = useSessionRecords();
  const alerts = useSessionAlerts();
  const enabled = useSessionsEnabled();
  const state: SessionsState = getSessionsState({
    enabled,
    isLoading: records.isLoading || (enabled && alerts.isLoading),
    isError: records.isError,
    missing: records.data?.missing,
  });
  const record = records.data?.data.find(({ id }) => id === sessionId);
  const data = useMemo((): AgentSessions | undefined => {
    if (state !== 'ready' || !record) return undefined;
    return buildSessionsFromSummaries({
      records: [record],
      alerts: alerts.data ?? NO_ALERTS,
      now: records.dataUpdatedAt,
    });
  }, [state, record, records.dataUpdatedAt, alerts.data]);
  return { data, record, state, notFound: state === 'ready' && !record };
};

/** The commands each session ran, for the session rows, from the session summaries. */
export const useAiAgentSessionCommands = (
  _agent: AgentRow | AgentIdentity,
  sessions: AgentSessions | undefined
): { data: Map<string, SessionCommands> | undefined } => ({
  data: useMemo(() => (sessions ? getSessionCommands(sessions) : undefined), [sessions]),
});

export interface UseAiAgentSessionDetailParams {
  readonly agent: AgentRow | AgentIdentity;
  readonly sessions: AgentSessions;
  readonly session: AgentSession;
}

/** The session's own start, for a session Defend didn't see: a root with nothing but the session ID. */
const placeholderRoot = (session: AgentSession): ProcessRecord => ({
  ...session.root,
  entityId: session.root.entityId,
  sessionId: session.summary?.vendorSessionId,
});

/**
 * What one session did, read when its row is opened. Defend's events are read for the machine the
 * session ran on, in the session's time range, and the vendor's telemetry by the session ID. A
 * session only telemetry saw has no machine, so it shows the telemetry alone.
 */
export const useAiAgentSessionDetail = ({
  agent,
  sessions,
  session,
}: UseAiAgentSessionDetailParams) => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  const accountEmails = 'accountEmails' in agent ? agent.accountEmails : [];
  return useQuery({
    queryKey: [
      AI_AGENTS_QUERY_KEYS.sessionDetail,
      spaceId,
      agent.entityId,
      session.id,
      sessions.now,
    ],
    enabled: !!spaceId,
    queryFn: async ({ signal }): Promise<AgentSessionDetail> => {
      const space = spaceId ?? 'default';
      const facts = session.summary;
      const agentName = facts?.agentName ?? agent.agentName;
      const { from, to } = getSessionWindow(session, sessions.now);
      const machine: AgentIdentity | undefined =
        facts?.hostId && facts.userName
          ? { entityId: agent.entityId, agentName, hostId: facts.hostId, userName: facts.userName }
          : undefined;

      const [ownRecords, descendantRecords, sideEffectRecords] = machine
        ? await Promise.all([
            recordsIfIndexExists(
              data.search,
              buildOwnProcessesQuery(space, machine, from, to),
              'own',
              signal
            ),
            recordsIfIndexExists(
              data.search,
              buildDescendantProcessesQuery(space, machine, from, to),
              'descendants',
              signal
            ),
            optionalRecords(
              data.search,
              buildProcessSideEffectsQuery(space, machine, from, to),
              'effects',
              signal
            ),
          ]).then(([own, descendants, effects]) => [own, descendants, effects.records] as const)
        : ([[], [], []] as const);

      const vendorSessionId = facts?.vendorSessionId;
      // A launch of this session carries the vendor's session ID, so the telemetry finds it.
      const ownEvents = ownRecords
        .map(toProcessEvent)
        .filter(isDefined)
        .map((event) =>
          vendorSessionId && !event.sessionId ? { ...event, sessionId: vendorSessionId } : event
        );
      const rootId = facts?.processEntityId;
      const hasRoot = !!rootId && ownEvents.some(({ entityId }) => entityId === rootId);
      const detailEvents = hasRoot || !machine ? ownEvents : [];
      const ownInRange =
        hasRoot || ownEvents.length > 0 ? detailEvents : [placeholderRoot(session)];
      const descendantEvents = descendantRecords.map(toProcessEvent).filter(isDefined);

      const sessionIds = Array.from(
        new Set(
          [...ownInRange, ...descendantEvents].map(({ sessionId }) => sessionId).filter(isDefined)
        )
      );
      let otelMatch: OtelMatch = 'none';
      let otelQuery: string | undefined;
      if (isClaudeCode(agentName) && sessionIds.length > 0) {
        otelMatch = 'session';
        otelQuery = buildOtelEventsQuery(space, { sessionIds, from, to });
      } else if (isClaudeCode(agentName) && accountEmails.length > 0) {
        otelMatch = 'account';
        otelQuery = buildOtelEventsQuery(space, { emails: accountEmails, from, to });
      }

      const rootDocumentIds = ownInRange
        .filter(({ hasExec }) => hasExec)
        .map(({ documentId }) => documentId)
        .filter(isDefined);
      const [otel, rootArgs] = await Promise.all([
        otelQuery
          ? optionalRecords(data.search, otelQuery, 'otel', signal)
          : Promise.resolve({ records: [], failed: false }),
        fetchOrderedArgs(data.search, space, rootDocumentIds, signal).catch(
          () => new Map<string, string[]>()
        ),
      ]);

      const root =
        (rootId && ownInRange.find(({ entityId }) => entityId === rootId)) || ownInRange[0];
      return {
        ...buildSessionDetail({
          identity: machine ?? { ...agent, agentName },
          sessions: { ...sessions, ownEvents: ownInRange },
          session: { ...session, id: root?.entityId ?? session.id },
          descendantEvents,
          sideEffects: toSideEffects(sideEffectRecords),
          otelEvents: otel.records.map(toOtelRecord).filter(isDefined),
          otelMatch,
          rootArgs,
          truncated: descendantRecords.length >= ACTIVITY_MAX_PROCESS_EVENTS,
        }),
        otelFailed: otel.failed,
      };
    },
  });
};
