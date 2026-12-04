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
import { buildAccountRowsQuery, buildPeopleQuery } from '../queries/requester_queries';
import type { AgentGroupRow, InventoryPerson, PersonRisk } from '../types';
import { CriticalityLevels } from '../../../../../common/entity_analytics/asset_criticality/constants';
import { firstString, toNumber, toStringArray } from '../utils';
import { esqlRecords, isMissingIndexError, type EsqlRecord } from './esql';

/** What the store knows about one vendor account. */
export interface RequesterPerson {
  /** The account's user row. */
  readonly accountEntityId: string;
  readonly person?: InventoryPerson;
  readonly personRisk?: PersonRisk;
}

const RISK_LEVELS = ['Unknown', 'Low', 'Moderate', 'High', 'Critical'] as const;

/** The key a group's account is looked up by: the tool and the lower-cased email. */
export const getRequesterKey = (tool: string, email: string): string =>
  `${tool}|${email.trim().toLowerCase()}`;

const toPerson = (row: EsqlRecord): InventoryPerson | undefined => {
  const entityId = firstString(row['entity.id']);
  if (!entityId) return undefined;
  const emails = toStringArray(row['user.email']);
  return {
    entityId,
    provider: firstString(row['entity.namespace']),
    providerUserId:
      toStringArray(row['user.id']).length === 1 ? firstString(row['user.id']) : undefined,
    name:
      firstString(row['user.full_name']) ??
      firstString(row['entity.name']) ??
      emails[0] ??
      entityId,
    emails,
    criticality: Object.values(CriticalityLevels).find(
      (level) => level === firstString(row['asset.criticality'])
    ),
  };
};

const toRisk = (row: EsqlRecord): PersonRisk | undefined => {
  const score = toNumber(row['entity.relationships.resolution.risk.calculated_score_norm']);
  if (score === undefined) return undefined;
  const level = firstString(row['entity.relationships.resolution.risk.calculated_level']);
  return {
    score,
    level: RISK_LEVELS.find((candidate) => candidate === level),
  };
};

/**
 * The person behind each account group, when Entity Store holds the vendor's account as a user row.
 * The row resolves to the person, and the person carries the group's risk. With no store the read
 * finds no index and returns `installed: false`, and the page shows the account as the source
 * reported it. Nothing here is needed to list or open a session.
 */
export const useRequesterPeople = (
  groups: ReadonlyArray<Pick<AgentGroupRow, 'toolName' | 'accountEmail'>>
) => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  const tools = useMemo(
    () =>
      [...new Set(groups.filter(({ accountEmail }) => accountEmail).map((g) => g.toolName))].sort(),
    [groups]
  );
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.requesterAccounts, spaceId, tools],
    enabled: !!spaceId && tools.length > 0,
    queryFn: async ({
      signal,
    }): Promise<{ installed: boolean; byAccount: ReadonlyMap<string, RequesterPerson> }> => {
      const space = spaceId ?? 'default';
      let accountRows: EsqlRecord[];
      try {
        accountRows = await esqlRecords(
          data.search,
          buildAccountRowsQuery(space, tools),
          'requesters',
          signal
        );
      } catch (error) {
        if (!signal?.aborted && isMissingIndexError(error)) {
          return { installed: false, byAccount: new Map() };
        }
        throw error;
      }
      const targetIds = [
        ...new Set(
          accountRows.flatMap((row) =>
            toStringArray(row['entity.relationships.resolution.resolved_to']).slice(0, 1)
          )
        ),
      ];
      let targets: EsqlRecord[] = [];
      if (targetIds.length > 0) {
        try {
          targets = await esqlRecords(
            data.search,
            buildPeopleQuery(space, targetIds),
            'people',
            signal
          );
        } catch (error) {
          if (signal?.aborted) throw error;
        }
      }
      const targetsById = new Map(targets.map((row) => [firstString(row['entity.id']), row]));
      const byAccount = new Map<string, RequesterPerson>();
      accountRows.forEach((row) => {
        const accountEntityId = firstString(row['entity.id']);
        const tool = firstString(row['entity.namespace']);
        const email = firstString(row['user.email']);
        if (!accountEntityId || !tool || !email) return;
        const personId = firstString(row['entity.relationships.resolution.resolved_to']);
        const personRow = personId ? targetsById.get(personId) : undefined;
        byAccount.set(getRequesterKey(tool, email), {
          accountEntityId,
          person: personRow ? toPerson(personRow) : undefined,
          personRisk: personRow ? toRisk(personRow) : undefined,
        });
      });
      return { installed: true, byAccount };
    },
  });
};
