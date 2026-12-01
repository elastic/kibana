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
import {
  esqlRecords,
  optionalRecords,
  recordsIfIndexExists,
  type SearchService,
} from '../hooks/use_ai_agents';
import { isDefined } from '../queries/parse_rows';
import type { AgentInventoryRow } from '../types';
import { buildPeopleRows } from './build_people_rows';
import {
  buildClaudeCodeUsageQuery,
  buildCursorAuditUsageQuery,
  buildPeopleUserRowsQuery,
  buildPersonSessionsQuery,
  toClaudeCodeUsage,
  toCursorAuditUsage,
  toPersonSession,
  toPersonUserRow,
} from './people_queries';
import type {
  ClaudeCodeUsage,
  CursorAuditUsage,
  PersonRow,
  PersonSession,
  PersonUserRow,
} from './types';

interface PeopleSources {
  readonly claudeCode: readonly ClaudeCodeUsage[];
  readonly cursorAudit: readonly CursorAuditUsage[];
  readonly userRows: readonly PersonUserRow[];
  /** A telemetry source exists but couldn't be read, so usage may be missing. */
  readonly telemetryUnavailable: boolean;
}

const readUserRows = async (
  search: SearchService,
  space: string,
  match: { readonly emails: readonly string[]; readonly entityIds: readonly string[] },
  id: string,
  signal?: AbortSignal
): Promise<PersonUserRow[]> => {
  const query = buildPeopleUserRowsQuery(space, match);
  if (!query) return [];
  const records = await recordsIfIndexExists(search, query, id, signal);
  // MV_EXPAND repeats a row once per email.
  return Array.from(
    new Map(
      records
        .map(toPersonUserRow)
        .filter(isDefined)
        .map((row) => [row.entityId, row])
    ).values()
  );
};

/**
 * What the People tab reads when the page loads: vendor telemetry per account for the space's
 * namespace, then the stored user rows for those accounts and for the people agents act for.
 */
const usePeopleSources = (agents: readonly AgentInventoryRow[], enabled: boolean) => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  const agentAccounts = useMemo(
    () => ({
      emails: Array.from(
        new Set(agents.flatMap((agent) => agent.accountEmails.map((email) => email.toLowerCase())))
      ).sort(),
      entityIds: Array.from(new Set(agents.flatMap((agent) => agent.accountIds))).sort(),
    }),
    [agents]
  );
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.people, spaceId, agentAccounts],
    enabled: enabled && !!spaceId,
    queryFn: async ({ signal }): Promise<PeopleSources> => {
      const space = spaceId ?? 'default';
      const [claude, cursor] = await Promise.all([
        optionalRecords(data.search, buildClaudeCodeUsageQuery(space), 'people_claude', signal),
        optionalRecords(data.search, buildCursorAuditUsageQuery(space), 'people_cursor', signal),
      ]);
      const claudeCode = claude.records.map(toClaudeCodeUsage).filter(isDefined);
      const cursorAudit = cursor.records.map(toCursorAuditUsage).filter(isDefined);
      const emails = Array.from(
        new Set([
          ...claudeCode.map(({ email }) => email),
          ...cursorAudit.map(({ email }) => email),
          ...agentAccounts.emails,
        ])
      );
      const matched = await readUserRows(
        data.search,
        space,
        { emails, entityIds: agentAccounts.entityIds },
        'people_users',
        signal
      );
      const known = new Set(matched.map((row) => row.entityId));
      const missingTargets = Array.from(
        new Set(matched.flatMap((row) => row.resolvedTo).filter((id) => !known.has(id)))
      );
      const targets = await readUserRows(
        data.search,
        space,
        { emails: [], entityIds: missingTargets },
        'people_targets',
        signal
      );
      return {
        claudeCode,
        cursorAudit,
        userRows: [...matched, ...targets],
        telemetryUnavailable: claude.failed || cursor.failed,
      };
    },
  });
};

export interface People {
  readonly rows: readonly PersonRow[];
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly telemetryUnavailable: boolean;
}

/** One row per person who uses an AI tool, built from the agents already loaded and telemetry. */
export const usePeople = (agents: readonly AgentInventoryRow[], agentsLoaded: boolean): People => {
  const { data, isLoading, isError } = usePeopleSources(agents, agentsLoaded);
  const rows = useMemo(() => (data ? buildPeopleRows({ agents, ...data }) : []), [agents, data]);
  return {
    rows,
    isLoading: !agentsLoaded || isLoading,
    isError,
    telemetryUnavailable: !!data?.telemetryUnavailable,
  };
};

/** One person's Claude Code sessions from telemetry, read when their row is expanded. */
export const usePersonSessions = (emails: readonly string[]) => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.personSessions, spaceId, emails],
    enabled: !!spaceId && emails.length > 0,
    queryFn: async ({ signal }): Promise<PersonSession[]> =>
      (
        await esqlRecords(
          data.search,
          buildPersonSessionsQuery(spaceId ?? 'default', emails),
          'person_sessions',
          signal
        )
      )
        .map(toPersonSession)
        .filter(isDefined),
  });
};
