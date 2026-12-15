/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { PUBLIC_API_HEADERS } from '@kbn/scout-security';
import type { ApiClientFixture } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import { AGENT_ACTIONS_RESULTS_INDEX } from '@kbn/fleet-plugin/common';
import {
  ACTION_DETAILS_ROUTE,
  ENDPOINT_ACTION_RESPONSES_INDEX_PATTERN,
  ENDPOINT_ACTIONS_DS,
  ENDPOINT_ACTIONS_INDEX,
  ISOLATE_HOST_ROUTE_V2,
} from '../../../../common/endpoint/constants';
import type { ActionDetails } from '../../../../common/endpoint/types';
import { endpointActionGenerator } from '../../../../scripts/endpoint/common/response_actions';
import { createSystemIndicesEsClient } from '../../../scout/edr_response_actions/ui/fixtures/system_indices_es_client';
import type { ResponseActionStepsEnvironment } from '../fixtures';
import { apiTest, findActionIdsSince, findHostActionIds, respondToAction } from '../fixtures';

// Self-checks of the fixtures every step suite relies on. They run on the worker's emulated hosts,
// and the actions they create are left to the worker teardown, which finds them by time.

const headersOf = (env: ResponseActionStepsEnvironment) => ({
  ...env.adminHeaders,
  ...PUBLIC_API_HEADERS,
  'kbn-xsrf': 'scout',
});

/** Creates an isolate action directly through the route, without a workflow. */
const isolate = async (
  apiClient: ApiClientFixture,
  env: ResponseActionStepsEnvironment,
  endpointIds: readonly string[],
  comment: string
): Promise<string> => {
  const response = await apiClient.post(`s/${env.spaceId}${ISOLATE_HOST_ROUTE_V2}`, {
    headers: headersOf(env),
    responseType: 'json',
    body: { endpoint_ids: endpointIds, comment: `scout fixtures: ${comment}` },
  });
  expect(response).toHaveStatusCode(200);

  return (response.body as { data: ActionDetails }).data.id;
};

const actionDetails = async (
  apiClient: ApiClientFixture,
  env: ResponseActionStepsEnvironment,
  actionId: string
): Promise<ActionDetails> => {
  const response = await apiClient.get(
    `s/${env.spaceId}${ACTION_DETAILS_ROUTE.replace('{action_id}', actionId)}`,
    { headers: headersOf(env), responseType: 'json' }
  );
  expect(response).toHaveStatusCode(200);

  return (response.body as { data: ActionDetails }).data;
};

apiTest.describe('response action step fixtures', { tag: ['@local-stateful-classic'] }, () => {
  apiTest(
    'respondToAction: one host fails, the other is not answered',
    async ({ apiClient, esClient, kbnClient, config, responseActionSteps: env }) => {
      const [hostA, hostB] = env.hosts;
      const actionId = await isolate(
        apiClient,
        env,
        [hostA.agentId, hostB.agentId],
        'one host fails'
      );

      await respondToAction({
        esClient,
        kbnClient,
        config,
        spaceId: env.spaceId,
        actionId,
        outcomes: { [hostA.agentId]: 'failure' },
      });

      const details = await actionDetails(apiClient, env, actionId);
      expect(details.agentState[hostA.agentId].isCompleted).toBe(true);
      expect(details.agentState[hostA.agentId].wasSuccessful).toBe(false);
      expect(details.agentState[hostA.agentId].errors?.length).toBeGreaterThan(0);
      expect(details.agentState[hostB.agentId].isCompleted).toBe(false);
      expect(details.isCompleted).toBe(false);

      // Close the action for B too, so it doesn't stay pending for later cases.
      await respondToAction({
        esClient,
        kbnClient,
        config,
        spaceId: env.spaceId,
        actionId,
        outcomes: { [hostB.agentId]: 'failure' },
      });
    }
  );

  apiTest(
    'respondToAction: a host that is not in the action throws and writes nothing',
    async ({ apiClient, esClient, kbnClient, config, responseActionSteps: env }) => {
      const [hostA] = env.hosts;
      const actionId = await isolate(apiClient, env, [hostA.agentId], 'dropped host');
      const notInAction = randomUUID();

      await expect(
        respondToAction({
          esClient,
          kbnClient,
          config,
          spaceId: env.spaceId,
          actionId,
          outcomes: { [hostA.agentId]: 'success', [notInAction]: 'success' },
        })
      ).rejects.toThrow(`Agent ${notInAction} is not part of action ${actionId}`);

      // The check runs before any write, so not even the valid host was answered. Both helpers
      // write with `refresh: 'wait_for'`; the Fleet results data stream can't be refreshed by a
      // client and is only readable with Fleet's product origin.
      await env.systemEs.indices.refresh(
        { index: ENDPOINT_ACTION_RESPONSES_INDEX_PATTERN },
        { ignore: [404] }
      );
      const fleetResponses = await env.systemEs.count(
        {
          index: AGENT_ACTIONS_RESULTS_INDEX,
          ignore_unavailable: true,
          query: { term: { action_id: actionId } },
        },
        { headers: { 'X-elastic-product-origin': 'fleet' } }
      );
      const endpointResponses = await env.systemEs.count({
        index: ENDPOINT_ACTION_RESPONSES_INDEX_PATTERN,
        ignore_unavailable: true,
        query: { term: { 'EndpointActions.action_id': actionId } },
      });
      expect(fleetResponses.count).toBe(0);
      expect(endpointResponses.count).toBe(0);
      expect((await actionDetails(apiClient, env, actionId)).isCompleted).toBe(false);

      await respondToAction({
        esClient,
        kbnClient,
        config,
        spaceId: env.spaceId,
        actionId,
        outcomes: { [hostA.agentId]: 'failure' },
      });
    }
  );

  apiTest(
    'findHostActionIds: follows search_after past one page',
    async ({ esClient, config }) => {
      // A host id of its own, so the count is exact and nothing touches the seeded hosts.
      const agentId = randomUUID();
      const actionIds = Array.from({ length: 250 }, () => randomUUID());
      const systemEs = await createSystemIndicesEsClient(esClient, config);
      try {
        const bulk = await systemEs.bulk({
          refresh: 'wait_for',
          operations: actionIds.flatMap((actionId) => [
            { create: { _index: ENDPOINT_ACTIONS_INDEX } },
            endpointActionGenerator.generate({
              agent: { id: [agentId] },
              EndpointActions: { action_id: actionId },
            }),
          ]),
        });
        expect(bulk.errors).toBe(false);

        const found = await findHostActionIds(systemEs, agentId);
        expect(found).toStrictEqual(new Set(actionIds));
      } finally {
        await systemEs
          .deleteByQuery({
            index: `${ENDPOINT_ACTIONS_DS}-*`,
            ignore_unavailable: true,
            refresh: true,
            conflicts: 'proceed',
            query: { term: { 'agent.id': agentId } },
          })
          .finally(() => systemEs.close());
      }
    }
  );

  apiTest(
    'findActionIdsSince: finds an action no case recorded, for the worker teardown',
    async ({ apiClient, esClient, kbnClient, config, responseActionSteps: env }) => {
      const [, hostB] = env.hosts;
      // Created outside any workflow, so the workflows client never records its id: only the
      // teardown's lookup by time and host can find it (the suite's final check shows it is gone).
      const actionId = await isolate(apiClient, env, [hostB.agentId], 'unrecorded action');

      const found = await findActionIdsSince(
        env.systemEs,
        [...env.hosts.map(({ agentId }) => agentId), env.otherSpaceHost.agentId],
        env.startedAt
      );
      expect(found).toContain(actionId);
      expect(
        await findActionIdsSince(env.systemEs, [hostB.agentId], new Date().toISOString())
      ).not.toContain(actionId);

      await respondToAction({
        esClient,
        kbnClient,
        config,
        spaceId: env.spaceId,
        actionId,
        outcomes: { [hostB.agentId]: 'failure' },
      });
    }
  );
});
