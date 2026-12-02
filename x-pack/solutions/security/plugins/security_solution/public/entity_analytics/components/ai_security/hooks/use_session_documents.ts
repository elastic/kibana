/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { AI_AGENTS_QUERY_KEYS } from '../constants';
import { getSessionsWindow } from '../activity/build_agent_sessions';
import {
  buildAgentSessionsQuery,
  buildSessionListQuery,
  buildSessionSummariesQuery,
} from '../queries/session_document_queries';
import { isDefined } from '../queries/parse_rows';
import { toSessionRecord, type SessionRecord } from '../sessions/session_records';
import type { AgentSessionSummary } from '../types';
import { firstString, toNumber } from '../utils';
import { esqlRecords, isMissingIndexError, type SearchService } from './use_ai_agents';

export interface SessionRead<T> {
  readonly data: T;
  /** The space has no session index yet: the maintainer is off, or hasn't run. */
  readonly off: boolean;
}

const readSessions = async (
  search: SearchService,
  query: string,
  id: string,
  signal?: AbortSignal
): Promise<SessionRead<Array<Record<string, unknown>>>> => {
  try {
    return { data: await esqlRecords(search, query, id, signal), off: false };
  } catch (error) {
    if (signal?.aborted) throw error;
    if (isMissingIndexError(error)) return { data: [], off: true };
    throw error;
  }
};

/** Per agent, from its session documents: the sessions in 30 days, the unattended ones, where they ran. */
export const useSessionSummaries = () => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.sessionSummaries, spaceId],
    enabled: !!spaceId,
    queryFn: async ({ signal }): Promise<SessionRead<ReadonlyMap<string, AgentSessionSummary>>> => {
      const { from } = getSessionsWindow(Date.now());
      const { data: rows, off } = await readSessions(
        data.search,
        buildSessionSummariesQuery(spaceId ?? 'default', from),
        'session_summaries',
        signal
      );
      const summaries = new Map<string, AgentSessionSummary>();
      rows.forEach((row) => {
        const agentId = firstString(row.agent_id);
        if (!agentId) return;
        const known = summaries.get(agentId);
        const hostId = firstString(row.host_id);
        const last = firstString(row.last_session);
        summaries.set(agentId, {
          sessions: (known?.sessions ?? 0) + (toNumber(row.sessions) ?? 0),
          unattendedSessions: (known?.unattendedSessions ?? 0) + (toNumber(row.unattended) ?? 0),
          lastSessionAt: [known?.lastSessionAt, last].filter(isDefined).sort().pop(),
          machines: hostId
            ? [...(known?.machines ?? []), { hostId, hostName: firstString(row.host_name) }]
            : known?.machines ?? [],
        });
      });
      return { data: summaries, off };
    },
  });
};

/** Every session in the window, newest first. */
export const useSessionRecords = () => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.sessionList, spaceId],
    enabled: !!spaceId,
    queryFn: async ({ signal }): Promise<SessionRead<SessionRecord[]>> => {
      const { from } = getSessionsWindow(Date.now());
      const { data: rows, off } = await readSessions(
        data.search,
        buildSessionListQuery(spaceId ?? 'default', from),
        'session_list',
        signal
      );
      return { data: rows.map(toSessionRecord).filter(isDefined), off };
    },
  });
};

/** One agent's sessions in the window, for its flyout. */
export const useAgentSessionRecords = (agentId: string) => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.agentSessionList, spaceId, agentId],
    enabled: !!spaceId,
    queryFn: async ({ signal }): Promise<SessionRead<SessionRecord[]>> => {
      const { from } = getSessionsWindow(Date.now());
      const { data: rows, off } = await readSessions(
        data.search,
        buildAgentSessionsQuery(spaceId ?? 'default', agentId, from),
        'agent_sessions',
        signal
      );
      return { data: rows.map(toSessionRecord).filter(isDefined), off };
    },
  });
};
