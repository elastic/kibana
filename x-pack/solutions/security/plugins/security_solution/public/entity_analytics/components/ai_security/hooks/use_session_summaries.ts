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
import { buildSessionListQuery } from '../queries/session_summary_queries';
import { toSessionRecord, type SessionRecord } from '../sessions/session_records';
import { isDefined } from '../utils';
import { esqlRecords, isMissingIndexError, type SearchService } from './esql';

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
