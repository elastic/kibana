/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useQuery } from '@kbn/react-query';
import { get } from 'lodash';
import { lastValueFrom } from 'rxjs';
import type { estypes } from '@elastic/elasticsearch';
import type { IKibanaSearchRequest, IKibanaSearchResponse } from '@kbn/search-types';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { esqlResponseToRecords } from '../../../../common/utils/esql';
import {
  buildExecutionContext,
  EA_EXECUTION_CONTEXT_NAMES,
} from '../../../../common/utils/execution_context';
import { runEsqlQuery } from '../../home/queries/run_esql_query';
import { AI_AGENTS_QUERY_KEYS, getEndpointProcessIndex } from '../constants';
import {
  buildAgentContextQuery,
  buildAgentInventoryQuery,
  buildAgentsForAccountsQuery,
  buildEntitiesByIdQuery,
  buildGroupQuery,
  buildSignedInAsQuery,
} from '../queries/agent_queries';
import { isDefined, toAgentRow, toInventoryPerson, toRelatedEntity } from '../queries/parse_rows';
import { buildAgentContext } from '../queries/build_agent_context';
import type { AgentContext, AgentIdentity, AgentRow, SignedInAccount } from '../types';
import {
  firstString,
  getAgentIdentity,
  getRequesterAccountId,
  getSignedInAccounts,
  toStringArray,
  type AccountLookup,
} from '../utils';

export type SearchService = DataPublicPluginStart['search'];
export type EsqlRecord = Record<string, unknown>;

const context = (id: string) =>
  buildExecutionContext(EA_EXECUTION_CONTEXT_NAMES.ENTITY_DETAILS_FLYOUT, `ai_agents_${id}`);

export const esqlRecords = async (
  search: SearchService,
  query: string,
  id: string,
  signal?: AbortSignal
): Promise<EsqlRecord[]> =>
  esqlResponseToRecords<EsqlRecord>(await runEsqlQuery(search, query, `ai_agents_${id}`, signal));

/** A space with no alerts yet has no alerts alias, which ES|QL reports as an unknown index. */
export const isMissingIndexError = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : '';
  const attributes =
    typeof error === 'object' && error !== null && 'attributes' in error
      ? JSON.stringify(error.attributes)
      : '';
  return /Unknown index|index_not_found/.test(`${message} ${attributes}`);
};

/**
 * Runs a query whose source may be missing. A missing index reads as no data, any other failure
 * as "couldn't read" for that layer.
 */
export const optionalRecords = async (
  search: SearchService,
  query: string,
  id: string,
  signal?: AbortSignal
): Promise<{ records: EsqlRecord[]; failed: boolean }> => {
  try {
    return { records: await esqlRecords(search, query, id, signal), failed: false };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { records: [], failed: !isMissingIndexError(error) };
  }
};

/** Reads a namespace's data stream, which may not exist yet. Any other failure still throws. */
export const recordsIfIndexExists = async (
  search: SearchService,
  query: string,
  id: string,
  signal?: AbortSignal
): Promise<EsqlRecord[]> => {
  try {
    return await esqlRecords(search, query, id, signal);
  } catch (error) {
    if (!signal?.aborted && isMissingIndexError(error)) return [];
    throw error;
  }
};

export interface StoreAgents {
  /** The agents Entity Store holds, each with the people its accounts are linked to. Empty when the store isn't installed. */
  readonly rows: ReadonlyArray<AgentRow & { readonly accounts: readonly SignedInAccount[] }>;
  /** The space has an Entity Store index. Without it the page reads the session summaries alone. */
  readonly installed: boolean;
}

/**
 * The user rows of some accounts and the people they are linked to. An account row's
 * `resolution.resolved_to` names the person, and that is the only way a person is found. A failed
 * read of either leaves the accounts without a person.
 */
export const readAccounts = async (
  search: SearchService,
  space: string,
  accountIds: readonly string[],
  signal?: AbortSignal
): Promise<Map<string, AccountLookup>> => {
  const accountRecords = accountIds.length
    ? (
        await optionalRecords(
          search,
          buildEntitiesByIdQuery(space, accountIds, accountIds.length),
          'accounts',
          signal
        )
      ).records
    : [];
  const accountRows = accountRecords.map(toRelatedEntity).filter(isDefined);
  const targetIds = Array.from(
    new Set(accountRows.flatMap((row) => row.resolvedTo.slice(0, 1)))
  ).filter((id) => !accountIds.includes(id));
  const targetRecords = targetIds.length
    ? (
        await optionalRecords(
          search,
          buildEntitiesByIdQuery(space, targetIds, targetIds.length),
          'people',
          signal
        )
      ).records
    : [];
  const recordsById = new Map(
    [...accountRecords, ...targetRecords].map((record) => [
      firstString(record['entity.id']),
      record,
    ])
  );
  return new Map<string, AccountLookup>(
    accountIds.map((id) => {
      const row = accountRows.find((candidate) => candidate.entityId === id);
      // A row other rows resolve to is the person's target itself, and carries the group's risk.
      const personId = row?.resolvedTo[0] ?? (row?.groupRiskScore !== undefined ? id : undefined);
      const record = personId ? recordsById.get(personId) : undefined;
      return [
        id,
        {
          hasRow: !!row,
          person: record ? toInventoryPerson(record) : undefined,
          personRisk: record ? toRelatedEntity(record)?.groupRiskScore : undefined,
        },
      ];
    })
  );
};

/** The agents, the user row of each agent's account, and the person that row is linked to. */
const readAgentsAndAccounts = async (
  search: SearchService,
  space: string,
  signal?: AbortSignal
): Promise<{ agents: AgentRow[]; accountsById: Map<string, AccountLookup> }> => {
  const agents = (await esqlRecords(search, buildAgentInventoryQuery(space), 'inventory', signal))
    .map(toAgentRow)
    .filter(isDefined);
  const accountIds = Array.from(new Set(agents.flatMap((agent) => agent.accountIds)));
  return { agents, accountsById: await readAccounts(search, space, accountIds, signal) };
};

/**
 * The agents in Entity Store, with their accounts and people. A space where the store was never
 * installed has no entity index, which reads as no agents and `installed: false`. The Agents list
 * doesn't need this: it adds the store's facts to the agents the session summaries name.
 */
export const useStoreAgents = () => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.inventory, spaceId],
    enabled: !!spaceId,
    queryFn: async ({ signal }): Promise<StoreAgents> => {
      const space = spaceId ?? 'default';
      try {
        const { agents, accountsById } = await readAgentsAndAccounts(data.search, space, signal);
        return {
          installed: true,
          rows: agents.map((agent) => ({
            ...agent,
            accounts: getSignedInAccounts(agent, accountsById),
          })),
        };
      } catch (error) {
        if (!signal?.aborted && isMissingIndexError(error)) return { installed: false, rows: [] };
        throw error;
      }
    },
  });
};

/** The agent row plus everything that gives it context: host, runs as, people and other installs. */
export const useAiAgentContext = (entityId: string) => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.context, spaceId, entityId],
    enabled: !!spaceId,
    queryFn: async ({ signal }): Promise<AgentContext & { identity?: AgentIdentity }> => {
      const space = spaceId ?? 'default';
      const parsed = getAgentIdentity(entityId);
      // A space with no Entity Store has no row for any agent. The agent is then read from its ID alone.
      const agentRows = await recordsIfIndexExists(
        data.search,
        buildEntitiesByIdQuery(space, [entityId]),
        'agent',
        signal
      );
      const agent = agentRows.map(toAgentRow).find((row) => row?.entityId === entityId);
      const identity: AgentIdentity | undefined = agent ?? parsed;
      if (!identity) return { people: [], otherAgentsOnHost: [], otherInstallsOnAccount: [] };

      const [relatedRecords, signedInRecords] = await Promise.all([
        recordsIfIndexExists(
          data.search,
          buildAgentContextQuery({
            spaceId: space,
            identity,
            accountIds: agent?.accountIds ?? [],
            dependsOnIds: agent?.dependsOnIds ?? [],
          }),
          'context',
          signal
        ),
        // One person's tool is signed in as that person, and has no install to read it from.
        identity.isAccountRow
          ? Promise.resolve({ records: [], failed: false })
          : optionalRecords(
              data.search,
              buildSignedInAsQuery(space, identity),
              'signed_in_as',
              signal
            ),
      ]);
      const direct = relatedRecords.map(toRelatedEntity).filter(isDefined);

      // The person's group: the target the account row is linked to, and every row linked to it.
      // The agents of those rows work for the same person.
      const accountIds = agent?.accountIds ?? [];
      const targetIds = Array.from(
        new Set([
          ...accountIds,
          ...direct
            .filter((row) => accountIds.includes(row.entityId))
            .flatMap((row) => row.resolvedTo.slice(0, 1)),
        ])
      );
      const groupRows = targetIds.length
        ? (await optionalRecords(data.search, buildGroupQuery(space, targetIds), 'group', signal))
            .records
        : [];
      const group = groupRows.map(toRelatedEntity).filter(isDefined);
      const groupIds = Array.from(new Set([...targetIds, ...group.map((row) => row.entityId)]));
      const sameAccountAgents = groupIds.length
        ? (
            await optionalRecords(
              data.search,
              buildAgentsForAccountsQuery(space, groupIds),
              'group_agents',
              signal
            )
          ).records
        : [];
      const related = Array.from(
        new Map(
          [...direct, ...group, ...sameAccountAgents.map(toRelatedEntity).filter(isDefined)].map(
            (row) => [row.entityId, row]
          )
        ).values()
      );

      return {
        identity,
        ...buildAgentContext({
          identity,
          agent,
          related,
          signedInAs: firstString(signedInRecords.records[0]?.['process.ai_agent.email']),
          signedInAt: firstString(signedInRecords.records[0]?.['@timestamp']),
        }),
      };
    },
  });
};

type ArgsRequest = IKibanaSearchRequest<estypes.SearchRequest>;
type ArgsResponse = IKibanaSearchResponse<estypes.SearchResponse<EsqlRecord>>;

/** Ordered `process.args` from `_source`. ES|QL returns keyword arrays sorted, which loses the prompt. */
export const fetchOrderedArgs = async (
  search: SearchService,
  namespace: string,
  documentIds: readonly string[],
  signal?: AbortSignal
): Promise<Map<string, string[]>> => {
  if (documentIds.length === 0) return new Map();
  const response = await lastValueFrom(
    search.search<ArgsRequest, ArgsResponse>(
      {
        params: {
          index: getEndpointProcessIndex(namespace),
          ignore_unavailable: true,
          size: documentIds.length,
          query: { ids: { values: [...documentIds] } },
          _source: ['process.entity_id', 'process.args'],
        },
      },
      { abortSignal: signal, executionContext: context('root_args') }
    )
  );
  return new Map(
    response.rawResponse.hits.hits.flatMap((hit) => {
      const entityId = firstString(get(hit._source, 'process.entity_id'));
      return entityId ? [[entityId, toStringArray(get(hit._source, 'process.args'))] as const] : [];
    })
  );
};

/**
 * The person for each requester, from the requester's own user row, with no agent row needed. This
 * is the route that works when Entity Store is installed without the agent type: the summary names
 * the requester and the tool, which make the account's user ID, and the row says who it resolves to.
 * `installed` is false when the space has no Entity Store index.
 */
export const useRequesterAccounts = (agentIds: readonly string[]) => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  const accountIds = useMemo(
    () => Array.from(new Set(agentIds.flatMap((id) => getRequesterAccountId(id) ?? []))).sort(),
    [agentIds]
  );
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.requesterAccounts, spaceId, accountIds],
    enabled: !!spaceId && accountIds.length > 0,
    queryFn: async ({
      signal,
    }): Promise<{ installed: boolean; byAgentId: Map<string, AccountLookup> }> => {
      const space = spaceId ?? 'default';
      try {
        // Reading the index first tells a space with no store from a store with no matching rows.
        await esqlRecords(
          data.search,
          buildEntitiesByIdQuery(space, accountIds.slice(0, 1), 1),
          'requester_probe',
          signal
        );
      } catch (error) {
        if (!signal?.aborted && isMissingIndexError(error))
          return { installed: false, byAgentId: new Map() };
        throw error;
      }
      const byAccountId = await readAccounts(data.search, space, accountIds, signal);
      return {
        installed: true,
        byAgentId: new Map(
          agentIds.flatMap((agentId): Array<[string, AccountLookup]> => {
            const lookup = byAccountId.get(getRequesterAccountId(agentId) ?? '');
            return lookup ? [[agentId, lookup]] : [];
          })
        ),
      };
    },
  });
};
