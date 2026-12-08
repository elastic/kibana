/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useQueries, useQuery } from '@kbn/react-query';
import { API_VERSIONS } from '../../../../../common/entity_analytics/constants';
import {
  AI_RISK_INPUTS_URL,
  type RiskInputsResponse,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { AI_AGENTS_QUERY_KEYS } from '../constants';
import { buildPersonGroupQuery } from '../queries/ai_tools_queries';
import type { SessionsFilter } from '../../../../../common/entity_analytics/ai_security/sessions/sessions_filter';
import { firstString, toStringArray } from '../utils';
import { esqlRecords } from './esql';
import { useSessionsOfEntity } from './use_scoped_sessions';

/** The sessions that match the filter, newest first, read through the sessions route. */
/**
 * A risk input names the alert's alias (`.alerts-security.alerts-demo`) and an alert read from a search
 * names its backing index (`.internal.alerts-security.alerts-demo-000001`). Both reduce to the alias.
 */
const toAlertAlias = (index: string): string =>
  index.replace(
    /^\.(?:internal\.)?alerts-security\.alerts-(.+?)(?:-\d{6})?$/,
    '.alerts-security.alerts-$1'
  );

/** One alert in a risk score's inputs: its index and its ID, never the ID alone. */
export const riskInputKey = (index: string, id: string): string => `${toAlertAlias(index)}|${id}`;

/**
 * The sessions of one person's accounts or one machine, read with no list built. A filter with no usable key
 * is an empty result and no request. `partial` is true when a source hit a row cap.
 */
export const useAiToolSessions = (filter: SessionsFilter | undefined, enabled = true) => {
  const read = useSessionsOfEntity(filter, enabled);
  return {
    ...read,
    data: useMemo(() => read.data?.records, [read.data]),
    partial: read.data?.partial === true,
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

/** The alerts in the entity's latest risk score, each as `index|id`. An alert counts only when both match. */
export const useLatestRiskInputIds = (entityId: string | undefined) => {
  const { http } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.riskInputIds, spaceId, entityId],
    enabled: !!spaceId && !!entityId,
    queryFn: async ({ signal }): Promise<ReadonlySet<string>> => {
      const { inputs } = await http.post<RiskInputsResponse>(AI_RISK_INPUTS_URL, {
        version: API_VERSIONS.internal.v1,
        body: JSON.stringify({ entityName: entityId }),
        signal,
      });
      return new Set(inputs.map(({ index, id }) => riskInputKey(index, id)));
    },
  });
};

/** A policy finding in a risk score's inputs, by its rule and group. The rule event it names changes on each evaluation. */
export const findingRiskKey = (ruleId: string, groupHash: string): string =>
  `${ruleId}|${groupHash}`;

/** Where a finding stands in a risk score: counted and listed, not listed, or outside a saved list that is full. */
export type FindingRiskState = 'in_score' | 'not_in_score' | 'outside_saved_inputs';

/**
 * The state of a finding in the latest scores of the entities it names. The engine scores from every input
 * and saves only the largest `limit`, so a finding that still matches and is absent from a full saved list may
 * have counted. Only a score with room left in its list, or no score, says the finding did not.
 */
export const getFindingRiskState = (
  finding: { ruleId: string; groupHash: string; stillMatches: boolean },
  responses: ReadonlyArray<Pick<RiskInputsResponse, 'inputs' | 'findings' | 'limit'>>
): FindingRiskState => {
  if (!finding.stillMatches) return 'not_in_score';
  const key = findingRiskKey(finding.ruleId, finding.groupHash);
  if (
    responses.some(({ findings }) =>
      (findings ?? []).some((f) => findingRiskKey(f.ruleId, f.groupHash) === key)
    )
  ) {
    return 'in_score';
  }
  return responses.some(({ inputs, limit }) => !!limit && inputs.length >= limit)
    ? 'outside_saved_inputs'
    : 'not_in_score';
};

/** What a finding contributed to the latest score, from its saved input. A finding outside the saved inputs has no figure. */
export const getFindingContribution = (
  finding: { ruleId: string; groupHash: string; stillMatches: boolean },
  responses: ReadonlyArray<Pick<RiskInputsResponse, 'findings'>>
): number | undefined => {
  if (!finding.stillMatches) return undefined;
  const key = findingRiskKey(finding.ruleId, finding.groupHash);
  return responses
    .flatMap(({ findings }) => findings ?? [])
    .find((f) => findingRiskKey(f.ruleId, f.groupHash) === key)?.contribution;
};

/**
 * Whether a finding is among the latest inputs of the score of any entity it names. The saved input
 * points at the winning rule event, so this matches by rule and group.
 */
export const useFindingInRiskScore = (
  finding: { ruleId: string; groupHash: string; stillMatches: boolean } | undefined,
  entityNames: ReadonlyArray<string | undefined>
) => {
  const { http } = useKibana().services;
  const spaceId = useSpaceId();
  const names = [...new Set(entityNames.filter((name): name is string => !!name))];
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.riskInputIds, spaceId, 'finding', names],
    enabled: !!spaceId && names.length > 0 && !!finding?.stillMatches,
    queryFn: ({ signal }): Promise<RiskInputsResponse[]> =>
      Promise.all(
        names.map((entityName) =>
          http.post<RiskInputsResponse>(AI_RISK_INPUTS_URL, {
            version: API_VERSIONS.internal.v1,
            body: JSON.stringify({ entityName }),
            signal,
          })
        )
      ),
    select: (responses): FindingRiskState =>
      finding ? getFindingRiskState(finding, responses) : 'not_in_score',
  });
};

/** The same read as {@link useFindingInRiskScore}, for the figure the finding contributed. */
export const useFindingContribution = (
  finding: { ruleId: string; groupHash: string; stillMatches: boolean } | undefined,
  entityNames: ReadonlyArray<string | undefined>
) => {
  const { http } = useKibana().services;
  const spaceId = useSpaceId();
  const names = [...new Set(entityNames.filter((name): name is string => !!name))];
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.riskInputIds, spaceId, 'finding', names],
    enabled: !!spaceId && names.length > 0 && !!finding?.stillMatches,
    queryFn: ({ signal }): Promise<RiskInputsResponse[]> =>
      Promise.all(
        names.map((entityName) =>
          http.post<RiskInputsResponse>(AI_RISK_INPUTS_URL, {
            version: API_VERSIONS.internal.v1,
            body: JSON.stringify({ entityName }),
            signal,
          })
        )
      ),
    select: (responses) => (finding ? getFindingContribution(finding, responses) : undefined),
  });
};

/** Keeps the dependency list of a filter stable between renders. */
export const useStableFilter = (filter: SessionsFilter | undefined): SessionsFilter | undefined =>
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useMemo(() => filter, [JSON.stringify(filter)]);

/** What a finding stands at in the latest risk scores: its state, and the figure it added where it counted. */
export interface FindingRiskSummary {
  readonly state: FindingRiskState;
  readonly contribution?: number;
}

/**
 * {@link useFindingInRiskScore} and {@link useFindingContribution} for a list of findings, one result for each, in
 * order. A finding is read under the same key as those two, so each read is shared with them. A finding whose scores
 * haven't arrived has no result yet.
 */
export const useFindingsRiskSummaries = (
  findings: ReadonlyArray<{ ruleId: string; groupHash: string; stillMatches: boolean }>,
  entityNamesOf: (index: number) => ReadonlyArray<string | undefined>
): Array<FindingRiskSummary | undefined> => {
  const { http } = useKibana().services;
  const spaceId = useSpaceId();
  return useQueries({
    queries: findings.map((finding, index) => {
      const names = [...new Set(entityNamesOf(index).filter((name): name is string => !!name))];
      return {
        queryKey: [AI_AGENTS_QUERY_KEYS.riskInputIds, spaceId, 'finding', names],
        enabled: !!spaceId && names.length > 0 && finding.stillMatches,
        queryFn: ({ signal }: { signal?: AbortSignal }): Promise<RiskInputsResponse[]> =>
          Promise.all(
            names.map((entityName) =>
              http.post<RiskInputsResponse>(AI_RISK_INPUTS_URL, {
                version: API_VERSIONS.internal.v1,
                body: JSON.stringify({ entityName }),
                signal,
              })
            )
          ),
        select: (responses: RiskInputsResponse[]): FindingRiskSummary => ({
          state: getFindingRiskState(finding, responses),
          contribution: getFindingContribution(finding, responses),
        }),
      };
    }),
  }).map(({ data }) => data);
};
