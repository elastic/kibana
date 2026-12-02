/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useKibana, useUiSetting$ } from '../../../../common/lib/kibana';
import { AI_AGENT_SESSIONS_SETTING } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { AI_AGENTS_QUERY_KEYS } from '../constants';
import { getSessionsWindow } from '../activity/build_agent_sessions';
import {
  buildAgentSessionsQuery,
  buildSessionListQuery,
  buildAgentSessionStatsQuery,
} from '../queries/session_summary_queries';
import { isDefined } from '../queries/parse_rows';
import { toSessionRecord, type SessionRecord } from '../sessions/session_records';
import type { AgentSessionStats } from '../types';
import { firstString, toNumber, toStringArray } from '../utils';
import { esqlRecords, isMissingIndexError, type SearchService } from './use_ai_agents';

export interface SessionRead<T> {
  readonly data: T;
  /** The space has no session index yet, so the maintainer hasn't written anything. */
  readonly missing: boolean;
}

const readSessions = async (
  search: SearchService,
  query: string,
  id: string,
  signal?: AbortSignal
): Promise<SessionRead<Array<Record<string, unknown>>>> => {
  try {
    return { data: await esqlRecords(search, query, id, signal), missing: false };
  } catch (error) {
    if (signal?.aborted) throw error;
    if (isMissingIndexError(error)) return { data: [], missing: true };
    throw error;
  }
};

/** Whether the space's advanced setting has the session maintainer on. */
export const useSessionsEnabled = (): boolean => {
  const [enabled] = useUiSetting$<boolean>(AI_AGENT_SESSIONS_SETTING);
  return enabled === true;
};

/** Per agent, from its session summaries: the sessions in 30 days, the unattended ones, where they ran. */
export const useAgentSessionStats = () => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  const enabled = useSessionsEnabled();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.agentSessionStats, spaceId],
    enabled: enabled && !!spaceId,
    queryFn: async ({ signal }): Promise<SessionRead<ReadonlyMap<string, AgentSessionStats>>> => {
      const { from } = getSessionsWindow(Date.now());
      const { data: rows, missing } = await readSessions(
        data.search,
        buildAgentSessionStatsQuery(spaceId ?? 'default', from),
        'session_summaries',
        signal
      );
      const summaries = new Map<string, AgentSessionStats>();
      rows.forEach((row) => {
        const agentId = firstString(row.agent_id);
        if (!agentId) return;
        const known = summaries.get(agentId);
        const hostId = firstString(row.host_id);
        const last = firstString(row.last_session);
        summaries.set(agentId, {
          sessions: (known?.sessions ?? 0) + (toNumber(row.sessions) ?? 0),
          launches: (known?.launches ?? 0) + (toNumber(row.launches) ?? 0),
          sources: [...new Set([...(known?.sources ?? []), ...toStringArray(row.sources)])],
          unattendedSessions: (known?.unattendedSessions ?? 0) + (toNumber(row.unattended) ?? 0),
          lastSessionAt: [known?.lastSessionAt, last].filter(isDefined).sort().pop(),
          machines: hostId
            ? [...(known?.machines ?? []), { hostId, hostName: firstString(row.host_name) }]
            : known?.machines ?? [],
        });
      });
      return { data: summaries, missing };
    },
  });
};

/** Every session in the window, newest first. */
export const useSessionRecords = () => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  const enabled = useSessionsEnabled();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.sessionList, spaceId],
    enabled: enabled && !!spaceId,
    queryFn: async ({ signal }): Promise<SessionRead<SessionRecord[]>> => {
      const { from } = getSessionsWindow(Date.now());
      const { data: rows, missing } = await readSessions(
        data.search,
        buildSessionListQuery(spaceId ?? 'default', from),
        'session_list',
        signal
      );
      return { data: rows.map(toSessionRecord).filter(isDefined), missing };
    },
  });
};

/** One agent's sessions in the window, for its flyout. */
export const useAgentSessionRecords = (agentId: string | undefined) => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  const enabled = useSessionsEnabled();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.agentSessionList, spaceId, agentId],
    enabled: enabled && !!spaceId && !!agentId,
    queryFn: async ({ signal }): Promise<SessionRead<SessionRecord[]>> => {
      const { from } = getSessionsWindow(Date.now());
      const { data: rows, missing } = await readSessions(
        data.search,
        buildAgentSessionsQuery(spaceId ?? 'default', agentId ?? '', from),
        'agent_sessions',
        signal
      );
      return { data: rows.map(toSessionRecord).filter(isDefined), missing };
    },
  });
};
