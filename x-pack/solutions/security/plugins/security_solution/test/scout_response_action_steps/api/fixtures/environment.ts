/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { kibanaPackageJson } from '@kbn/repo-info';
import { apiTest as baseApiTest } from '@kbn/scout-security';
import { deleteSubmittedHostActions } from '../../../scout/edr_response_actions/common/complete_host_action';
import { runCleanups } from '../../../scout/edr_response_actions/common/run_cleanups';
import {
  seedEndpointHosts,
  type SeededEndpointHost,
  type SeededEndpointHosts,
} from '../../../scout/edr_response_actions/common/seed_endpoint_hosts';
import { createSystemIndicesEsClient } from '../../../scout/edr_response_actions/ui/fixtures/system_indices_es_client';
import { findActionIdsSince, type SystemEsClient } from './emulated_endpoint';
import { takeDispatchedActionIds } from './workflows_client';

export const RESPONSE_ACTION_STEPS_SPACE = 'ra-wf-steps';
export const RESPONSE_ACTION_STEPS_OTHER_SPACE = 'ra-wf-steps-other';

export interface ResponseActionStepsEnvironment {
  spaceId: string;
  otherSpaceId: string;
  /** HOST_A and HOST_B, enrolled in `spaceId`. */
  hosts: readonly [SeededEndpointHost, SeededEndpointHost];
  /** HOST_X, enrolled in `otherSpaceId`. */
  otherSpaceHost: SeededEndpointHost;
  systemEs: SystemEsClient;
  adminHeaders: Record<string, string>;
  /** ISO time taken before seeding, for the teardown fallback that finds actions a failed case lost. */
  startedAt: string;
}

/** Seeds the shared response action environment once per worker and cleans up its resources. */
export const apiTest = baseApiTest.extend<
  {},
  { responseActionSteps: ResponseActionStepsEnvironment }
>({
  responseActionSteps: [
    async ({ esClient, kbnClient, config, requestAuth }, use) => {
      const startedAt = new Date().toISOString();
      const spaceIds = [RESPONSE_ACTION_STEPS_SPACE, RESPONSE_ACTION_STEPS_OTHER_SPACE];
      const seeds: SeededEndpointHosts[] = [];
      const systemEs = await createSystemIndicesEsClient(esClient, config);
      const hostAgentIds: string[] = [];

      const teardown = () =>
        runCleanups(
          [
            async () => {
              const actionIds = new Set(takeDispatchedActionIds());
              await runCleanups(
                [
                  async () => {
                    const found = await findActionIdsSince(systemEs, hostAgentIds, startedAt);
                    found.forEach((id) => actionIds.add(id));
                  },
                  () => deleteSubmittedHostActions({ esClient, config, actionIds: [...actionIds] }),
                ],
                'Failed to find or delete response actions'
              );
            },
            // Reverse order of creation: the other space's seed, then the first one.
            ...[...seeds].reverse().map((seed) => () => seed.cleanup()),
            ...[...spaceIds].reverse().map(
              (id) => () =>
                kbnClient.request({
                  method: 'DELETE',
                  path: `/api/spaces/space/${id}`,
                  ignoreErrors: [404],
                })
            ),
            () => systemEs.close(),
          ],
          'Failed to tear down the response action steps environment'
        );

      try {
        for (const id of spaceIds) {
          await kbnClient.request({
            method: 'POST',
            path: '/api/spaces/space',
            body: { id, name: id },
            ignoreErrors: [409],
          });
        }

        const agentVersion = kibanaPackageJson.version;
        const inSpace = await seedEndpointHosts({
          esClient,
          kbnClient,
          spaceId: RESPONSE_ACTION_STEPS_SPACE,
          config,
          count: 2,
          isolation: false,
          agentVersion,
        });
        seeds.push(inSpace);
        hostAgentIds.push(...inSpace.hosts.map(({ agentId }) => agentId));
        const inOtherSpace = await seedEndpointHosts({
          esClient,
          kbnClient,
          spaceId: RESPONSE_ACTION_STEPS_OTHER_SPACE,
          config,
          count: 1,
          isolation: false,
          agentVersion,
        });
        seeds.push(inOtherSpace);
        hostAgentIds.push(...inOtherSpace.hosts.map(({ agentId }) => agentId));

        if (inSpace.hosts.length < 2 || inOtherSpace.hosts.length < 1) {
          throw new Error(
            `Expected 2 and 1 seeded hosts, got ${inSpace.hosts.length} and ${inOtherSpace.hosts.length}`
          );
        }

        const hosts = [inSpace.hosts[0], inSpace.hosts[1]] as const;
        const otherSpaceHost = inOtherSpace.hosts[0];
        const { apiKeyHeader } = await requestAuth.getApiKeyForAdmin();

        await use({
          spaceId: RESPONSE_ACTION_STEPS_SPACE,
          otherSpaceId: RESPONSE_ACTION_STEPS_OTHER_SPACE,
          hosts,
          otherSpaceHost,
          systemEs,
          adminHeaders: { ...apiKeyHeader },
          startedAt,
        });
      } finally {
        await teardown();
      }
    },
    { scope: 'worker', timeout: 1_200_000 },
  ],
});
