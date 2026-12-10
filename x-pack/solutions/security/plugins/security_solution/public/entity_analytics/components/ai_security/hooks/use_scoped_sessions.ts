/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import {
  AI_AGENT_SESSION_GET_URL,
  AI_AGENT_SESSIONS_FOR_ENTITY_URL,
  type AiAgentSessionGetResponse,
  type AiAgentSessionsForEntityResponse,
  type AiAgentSessionSummary,
  type AiToolsSessionSummary,
} from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import type { SessionsFilter } from '../../../../../common/entity_analytics/ai_security/sessions/sessions_filter';
import { API_VERSIONS } from '../../../../../common/entity_analytics/constants';
import { AI_AGENTS_QUERY_KEYS } from '../constants';
import { summaryToRow, toSessionRecord, type SessionRecord } from '../sessions/session_records';
import { isDefined } from '../utils';

/** Whether a filter names an account, an email, a machine or an OS user. A filter that names none matches everything, so it is not read. */
export const hasUsableKeys = (filter: SessionsFilter | undefined): boolean =>
  !!filter &&
  (!!filter.asset?.agentName ||
    !!filter.accounts?.length ||
    !!filter.emails?.length ||
    !!filter.hostId ||
    !!filter.hostName ||
    !!filter.userName);

const toRecord = (
  summary: Partial<AiAgentSessionSummary> | AiToolsSessionSummary
): SessionRecord | undefined => {
  const record = toSessionRecord(summaryToRow(summary as AiAgentSessionSummary));
  const session = summary.ai_agent_session;
  return record &&
    session &&
    'hosted_service' in session &&
    typeof session.hosted_service === 'string'
    ? { ...record, hostedService: session.hosted_service }
    : record;
};

/** One session by its ID, read from the sources with no list built. A session no source's records give is `undefined`. */
export const useSessionById = (sessionId: string) => {
  const { http } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.sessionList, spaceId, 'by-id', sessionId],
    enabled: !!spaceId && !!sessionId,
    queryFn: async ({ signal }) => {
      const response = await http.post<AiAgentSessionGetResponse>(AI_AGENT_SESSION_GET_URL, {
        version: API_VERSIONS.internal.v1,
        body: JSON.stringify({ sessionId }),
        signal,
      });
      return {
        record: response.summary && toRecord(response.summary),
        partial: response.partial,
        took: response.took,
      };
    },
  });
};

/**
 * The sessions of one person's accounts or one machine, read from the sources with no list built. A
 * filter with no usable key reads nothing: it is an empty result and no request.
 */
export const useSessionsOfEntity = (filter: SessionsFilter | undefined, enabled = true) => {
  const { http } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.sessionList, spaceId, 'for-entity', filter ?? null],
    enabled: enabled && !!spaceId && hasUsableKeys(filter),
    queryFn: async ({ signal }) => {
      const response = await http.post<AiAgentSessionsForEntityResponse>(
        AI_AGENT_SESSIONS_FOR_ENTITY_URL,
        { version: API_VERSIONS.internal.v1, body: JSON.stringify(filter), signal }
      );
      return {
        records: response.sessions.map(toRecord).filter(isDefined),
        partial: response.partial,
        took: response.took,
      };
    },
  });
};
