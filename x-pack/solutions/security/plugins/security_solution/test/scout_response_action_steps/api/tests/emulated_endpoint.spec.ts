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
});
