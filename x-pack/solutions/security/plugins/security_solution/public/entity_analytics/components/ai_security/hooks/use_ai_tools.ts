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
import { getSessionsWindow } from '../activity/build_agent_sessions';
import { AI_AGENTS_QUERY_KEYS } from '../constants';
import {
  buildAiToolSessionsQuery,
  buildLatestRiskInputsQuery,
  buildPersonGroupQuery,
  type AiToolSessionsFilter,
} from '../queries/ai_tools_queries';
import { toSessionRecord, type SessionRecord } from '../sessions/session_records';
import { isDefined, firstString, toStringArray } from '../utils';
import { esqlRecords, isMissingIndexError } from './esql';
import { useSessionsEnabled } from './use_session_summaries';

/** The sessions of the summaries that match the filter, newest first. Empty when the setting is off or there are none. */
export const useAiToolSessions = (filter: AiToolSessionsFilter | undefined, enabled = true) => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  const sessionsOn = useSessionsEnabled();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.aiToolSessions, spaceId, filter],
    enabled: enabled && sessionsOn && !!spaceId && !!filter,
    queryFn: async ({ signal }): Promise<SessionRecord[]> => {
      try {
        const { from } = getSessionsWindow(Date.now());
        const rows = await esqlRecords(
          data.search,
          buildAiToolSessionsQuery(spaceId ?? 'default', from, filter ?? {}),
          'ai_tool_sessions',
          signal
        );
        return rows.map(toSessionRecord).filter(isDefined);
      } catch (error) {
        if (!signal?.aborted && isMissingIndexError(error)) return [];
        throw error;
      }
    },
  });
};

/**
 * What a person's rows in the store say about their AI accounts: each vendor account row gives a tool
 * and an email, and every row's email can match a session whose source reported no store row. The
 * person's rows are the resolution target and the rows resolved to it, found by one search.
 */
export const usePersonAiAccounts = (entityRecord: unknown) => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  const record = entityRecord as
    | {
        entity?: {
          id?: string;
          relationships?: { resolution?: { resolved_to?: string | string[] } };
        };
      }
    | undefined;
  const resolvedTo = record?.entity?.relationships?.resolution?.resolved_to;
  const targetId = firstString(resolvedTo) ?? record?.entity?.id;
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.personAccounts, spaceId, targetId],
    enabled: !!spaceId && !!targetId,
    queryFn: async ({
      signal,
    }): Promise<{
      targetId: string;
      accounts: Array<{ tool: string; email: string }>;
      emails: string[];
    }> => {
      const rows = await esqlRecords(
        data.search,
        buildPersonGroupQuery(spaceId ?? 'default', targetId ?? ''),
        'person_group',
        signal
      );
      const accounts = rows.flatMap((row) => {
        const tool = firstString(row['entity.namespace']);
        const email = firstString(row['user.email']);
        return tool && email && ['claude_code', 'cursor'].includes(tool) ? [{ tool, email }] : [];
      });
      const emails = [...new Set(rows.flatMap((row) => toStringArray(row['user.email'])))];
      return { targetId: targetId ?? '', accounts, emails };
    },
  });
};

/** The alert IDs in the entity's latest risk score. */
export const useLatestRiskInputIds = (entityId: string | undefined) => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.riskInputIds, spaceId, entityId],
    enabled: !!spaceId && !!entityId,
    queryFn: async ({ signal }): Promise<ReadonlySet<string>> => {
      try {
        const [row] = await esqlRecords(
          data.search,
          buildLatestRiskInputsQuery(spaceId ?? 'default', entityId ?? ''),
          'risk_input_ids',
          signal
        );
        return toSet(
          toStringArray(row?.['user.risk.inputs.id']),
          toStringArray(row?.['host.risk.inputs.id'])
        );
      } catch (error) {
        if (!signal?.aborted && isMissingIndexError(error)) return new Set();
        throw error;
      }
    },
  });
};

const toSet = (...lists: string[][]): ReadonlySet<string> => new Set(lists.flat());

/** Keeps the dependency list of a filter stable between renders. */
export const useStableFilter = (
  filter: AiToolSessionsFilter | undefined
): AiToolSessionsFilter | undefined =>
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useMemo(() => filter, [JSON.stringify(filter)]);
