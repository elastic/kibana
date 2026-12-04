/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useKibana, useUiSetting$ } from '../../../../common/lib/kibana';
import {
  AI_AGENT_SESSIONS_LIST_URL,
  AI_AGENT_SESSIONS_STORE_SETTING,
  type AiAgentSessionSummary,
  type SessionsMode,
} from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import type { SessionsFilter } from '../../../../../common/entity_analytics/ai_security/sessions/sessions_filter';
import { API_VERSIONS } from '../../../../../common/entity_analytics/constants';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { AI_AGENTS_QUERY_KEYS } from '../constants';
import { getSessionsWindow } from '../activity/build_agent_sessions';
import { summaryToRow, toSessionRecord, type SessionRecord } from '../sessions/session_records';
import { isDefined } from '../utils';

export interface SessionRead<T> {
  readonly data: T;
  /** `stored` only: the space has no session index yet, so the job hasn't written anything. */
  readonly missing: boolean;
  readonly mode: SessionsMode;
  /** What the route read and how long it took. */
  readonly stats?: SessionsListStats;
}

export interface SessionsListStats {
  readonly took: number;
  readonly recordsRead: number;
  readonly queries?: number;
  readonly sessionsInWindow: number;
  readonly sessions: number;
  readonly bySource: Readonly<
    Record<
      string,
      {
        readonly sessions: number;
        readonly lastRecordAt?: string;
        readonly lastWrittenAt?: string;
        readonly mockOnly: boolean;
      }
    >
  >;
}

interface SessionsListResponse {
  readonly mode: SessionsMode;
  readonly missing: boolean;
  readonly summaries: readonly AiAgentSessionSummary[];
  readonly stats: SessionsListStats;
}

/** Whether the space stores session summaries. Off by default: the list is then read from the sources. */
export const useSessionsStored = (): boolean => {
  const [stored] = useUiSetting$<boolean>(AI_AGENT_SESSIONS_STORE_SETTING);
  return stored === true;
};

/**
 * The page's only read of sessions. The route returns the sessions of a window that match a filter, from
 * the sources or from stored summaries, and nothing in the browser queries the summaries index.
 */
export const useSessionsRead = (filter?: SessionsFilter, enabled = true, mode?: SessionsMode) => {
  const { http } = useKibana().services;
  const spaceId = useSpaceId();
  const stored = useSessionsStored();
  return useQuery({
    queryKey: [
      AI_AGENTS_QUERY_KEYS.sessionList,
      spaceId,
      mode ?? (stored ? 'stored' : 'direct'),
      filter ?? null,
    ],
    enabled: enabled && !!spaceId,
    queryFn: async ({ signal }): Promise<SessionRead<SessionRecord[]>> => {
      const { from } = getSessionsWindow(Date.now());
      const response = await http.post<SessionsListResponse>(AI_AGENT_SESSIONS_LIST_URL, {
        version: API_VERSIONS.internal.v1,
        body: JSON.stringify({ from, mode, ...(filter && { filter }) }),
        signal,
      });
      return {
        data: response.summaries.map(summaryToRow).map(toSessionRecord).filter(isDefined),
        missing: response.missing,
        mode: response.mode,
        stats: response.stats,
      };
    },
  });
};

export const useSessionRecords = () => useSessionsRead();
