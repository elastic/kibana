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
import { AI_AGENTS_QUERY_KEYS } from '../constants';
import { buildLatestRiskInputsQuery, buildPersonGroupQuery } from '../queries/ai_tools_queries';
import type { SessionsFilter } from '../../../../../common/entity_analytics/ai_security/sessions/sessions_filter';
import { firstString, toStringArray } from '../utils';
import { esqlRecords, isMissingIndexError } from './esql';
import { useSessionsRead } from './use_session_summaries';

/** The sessions that match the filter, newest first, read through the sessions route. */
export const useAiToolSessions = (filter: SessionsFilter | undefined, enabled = true) => {
  const read = useSessionsRead(filter, enabled && !!filter);
  return {
    ...read,
    data: useMemo(() => read.data?.data, [read.data]),
  };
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
export const useStableFilter = (filter: SessionsFilter | undefined): SessionsFilter | undefined =>
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useMemo(() => filter, [JSON.stringify(filter)]);
