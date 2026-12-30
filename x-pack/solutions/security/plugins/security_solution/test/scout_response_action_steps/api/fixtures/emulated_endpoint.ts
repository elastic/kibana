/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { EsClient, KbnClient, ScoutTestConfig } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import { ACTION_DETAILS_ROUTE, ENDPOINT_ACTIONS_DS } from '../../../../common/endpoint/constants';
import type { ActionDetails } from '../../../../common/endpoint/types';
import {
  sendEndpointActionResponse,
  sendFleetActionResponse,
} from '../../../../scripts/endpoint/common/response_actions';
import { createSystemIndicesEsClient } from '../../../scout/edr_response_actions/ui/fixtures/system_indices_es_client';

/** An ES client that can read and write restricted indices (the action and response indices). */
export type SystemEsClient = Awaited<ReturnType<typeof createSystemIndicesEsClient>>;

const ENDPOINT_ACTIONS_INDEX_PATTERN = `${ENDPOINT_ACTIONS_DS}-*`;
const PAGE_SIZE = 100;

export type EmulatedOutcome = 'success' | 'failure';

/** Writes Fleet acknowledgements and Endpoint outcomes only for the requested hosts. */
export const respondToAction = async ({
  esClient,
  kbnClient,
  config,
  spaceId,
  actionId,
  outcomes,
}: {
  esClient: EsClient;
  kbnClient: KbnClient;
  config: ScoutTestConfig;
  spaceId: string;
  actionId: string;
  outcomes: Readonly<Record<string, EmulatedOutcome>>;
}): Promise<ActionDetails> => {
  const response = await kbnClient.request<{ data: ActionDetails }>({
    method: 'GET',
    path: `/s/${spaceId}${ACTION_DETAILS_ROUTE.replace('{action_id}', actionId)}`,
    headers: { 'elastic-api-version': '2023-10-31' },
  });
  const action = response.data.data;

  for (const agentId of Object.keys(outcomes)) {
    if (!action.agents.includes(agentId)) {
      throw new Error(`Agent ${agentId} is not part of action ${actionId}`);
    }
  }

  const systemEs = await createSystemIndicesEsClient(esClient, config);
  try {
    for (const [agentId, outcome] of Object.entries(outcomes)) {
      // Both helpers answer every pending agent of the action, so narrow it to one host.
      const single: ActionDetails = { ...action, agents: [agentId] };
      const acknowledgement = await sendFleetActionResponse(systemEs, single, { state: 'success' });
      if (acknowledgement?.error) {
        throw new Error(`Fleet acknowledgement for ${actionId} failed: ${acknowledgement.error}`);
      }
      await sendEndpointActionResponse(systemEs, single, { state: outcome });
    }
  } finally {
    await systemEs.close();
  }

  return action;
};

/**
 * Every action id for one host, in any space, including actions of earlier cases. Keyset-paginated
 * (`search_after`), because earlier actions stay and the result is unbounded.
 */
export const findHostActionIds = async (
  systemEs: SystemEsClient,
  agentId: string
): Promise<Set<string>> => {
  await systemEs.indices.refresh({ index: ENDPOINT_ACTIONS_INDEX_PATTERN }, { ignore: [404] });
  const ids = new Set<string>();
  let searchAfter: estypes.SortResults | undefined;
  while (true) {
    const result = await systemEs.search<{ EndpointActions?: { action_id?: string } }>({
      index: ENDPOINT_ACTIONS_INDEX_PATTERN,
      ignore_unavailable: true,
      size: PAGE_SIZE,
      query: { term: { 'agent.id': agentId } },
      sort: [{ 'EndpointActions.action_id': 'asc' }],
      search_after: searchAfter,
      _source: ['EndpointActions.action_id'],
    });
    const { hits } = result.hits;
    for (const hit of hits) {
      const id = hit._source?.EndpointActions?.action_id;
      if (id) ids.add(id);
    }

    if (hits.length < PAGE_SIZE) return ids;
    searchAfter = hits[hits.length - 1].sort;
  }
};

/**
 * Action ids created since `since` for any of `agentIds`. A teardown fallback for dispatches a
 * failed case could not register: `since` (taken before seeding) keeps it to this run's actions.
 */
export const findActionIdsSince = async (
  systemEs: SystemEsClient,
  agentIds: readonly string[],
  since: string
): Promise<string[]> => {
  if (agentIds.length === 0) return [];
  await systemEs.indices.refresh({ index: ENDPOINT_ACTIONS_INDEX_PATTERN }, { ignore: [404] });
  const ids = new Set<string>();
  let searchAfter: estypes.SortResults | undefined;
  while (true) {
    const result = await systemEs.search<{ EndpointActions?: { action_id?: string } }>({
      index: ENDPOINT_ACTIONS_INDEX_PATTERN,
      ignore_unavailable: true,
      size: PAGE_SIZE,
      query: {
        bool: {
          filter: [
            { terms: { 'agent.id': [...agentIds] } },
            { range: { '@timestamp': { gte: since } } },
          ],
        },
      },
      sort: [{ 'EndpointActions.action_id': 'asc' }],
      search_after: searchAfter,
      _source: ['EndpointActions.action_id'],
    });
    const { hits } = result.hits;
    for (const hit of hits) {
      const id = hit._source?.EndpointActions?.action_id;
      if (id) ids.add(id);
    }

    if (hits.length < PAGE_SIZE) return [...ids];
    searchAfter = hits[hits.length - 1].sort;
  }
};

/** Nothing was created for the host since `before`. */
export const expectNoNewAction = (before: Set<string>, after: Set<string>): void => {
  expect(after).toStrictEqual(before);
};

/** Exactly one action, `actionId`, was created for the host since `before`. */
export const expectOneNewAction = (
  before: Set<string>,
  after: Set<string>,
  actionId: string
): void => {
  const created = new Set([...after].filter((id) => !before.has(id)));
  expect(created).toStrictEqual(new Set([actionId]));
};

/** The `originSpaceId` of the action request document(s) of `actionId`: the space it was created from. */
export const findActionOriginSpaceIds = async (
  systemEs: SystemEsClient,
  actionId: string
): Promise<string[]> => {
  await systemEs.indices.refresh({ index: ENDPOINT_ACTIONS_INDEX_PATTERN }, { ignore: [404] });
  const result = await systemEs.search<{ originSpaceId?: string }>({
    index: ENDPOINT_ACTIONS_INDEX_PATTERN,
    ignore_unavailable: true,
    size: PAGE_SIZE,
    query: { term: { 'EndpointActions.action_id': actionId } },
    _source: ['originSpaceId'],
  });

  return result.hits.hits.flatMap((hit) =>
    hit._source?.originSpaceId ? [hit._source.originSpaceId] : []
  );
};
