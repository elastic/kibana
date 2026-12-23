/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import {
  elasticsearchServiceMock,
  httpServerMock,
  loggingSystemMock,
  savedObjectsClientMock,
} from '@kbn/core/server/mocks';
import { createFleetAuthzMock } from '@kbn/fleet-plugin/common/mocks';
import { createFleetStartContractMock } from '@kbn/fleet-plugin/server/mocks';
import type { FleetStartContract } from '@kbn/fleet-plugin/server';
import { FleetAgentConnectorRunner } from './fleet_agent_connector_runner';

const request = httpServerMock.createKibanaRequest();

const setup = () => {
  const fleet = createFleetStartContractMock();
  const soClient = savedObjectsClientMock.create();
  const runner = new FleetAgentConnectorRunner({
    logger: loggingSystemMock.createLogger(),
    getStartServices: async () => ({
      fleet: fleet as unknown as FleetStartContract,
      esClient: elasticsearchServiceMock.createElasticsearchClient(),
      getSoClient: () => soClient,
    }),
  });
  const actionsClient = fleet.createFleetActionsClient('cel') as unknown as {
    create: jest.Mock;
    getResultsByIds: jest.Mock;
  };
  return { fleet, soClient, runner, actionsClient };
};

const linkedPolicy = (connectorId: string, overrides = {}) => ({
  id: `connector-${connectorId}`,
  name: `jenkins-connector-${connectorId}`,
  policy_ids: ['policy-1'],
  package: { name: 'connector_runner' },
  ...overrides,
});

describe('FleetAgentConnectorRunner', () => {
  describe('ensureAuthorized', () => {
    it('allows users who can write integration policies', async () => {
      const { fleet, runner } = setup();
      fleet.authz.fromRequest.mockResolvedValue(createFleetAuthzMock());

      await expect(runner.ensureAuthorized({ request })).resolves.toBeUndefined();
      expect(fleet.authz.fromRequest).toHaveBeenCalledWith(request);
    });

    it('rejects users who cannot', async () => {
      const { fleet, runner } = setup();
      const authz = createFleetAuthzMock();
      authz.integrations.writeIntegrationPolicies = false;
      fleet.authz.fromRequest.mockResolvedValue(authz);

      await expect(runner.ensureAuthorized({ request })).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
    });
  });

  describe('syncConnector', () => {
    const params = {
      connectorId: 'a',
      connectorTypeId: '.jenkins',
      agentPolicyId: 'policy-1',
      baseUrl: 'https://jenkins.internal',
      secrets: { authType: 'bearer', token: 'secret' },
      request,
    };

    it("rejects an agent policy that is not in the connector's space", async () => {
      const { fleet, runner } = setup();
      fleet.agentPolicyService.get.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError('fleet-agent-policies', 'policy-1')
      );

      await expect(runner.syncConnector(params)).rejects.toMatchObject({
        output: { statusCode: 400 },
      });
      expect(fleet.packagePolicyService.create).not.toHaveBeenCalled();
    });

    it('does not take a failed lookup for a missing integration', async () => {
      const { fleet, runner } = setup();
      fleet.agentPolicyService.get.mockResolvedValue({ id: 'policy-1' } as never);
      fleet.packagePolicyService.buildPackagePolicyFromPackage.mockResolvedValue({
        inputs: [{ type: 'cel', policy_template: 'runner', enabled: true, streams: [] }],
      } as never);
      fleet.packagePolicyService.get.mockRejectedValue(new Error('Elasticsearch is down'));

      await expect(runner.syncConnector(params)).rejects.toThrow('Elasticsearch is down');
      expect(fleet.packagePolicyService.create).not.toHaveBeenCalled();
    });
  });

  describe('execute', () => {
    const execute = (runner: FleetAgentConnectorRunner, overrides = {}) =>
      runner.execute({
        connectorId: 'a',
        connectorTypeId: '.jenkins',
        agentPolicyId: 'policy-1',
        request: {
          method: 'GET',
          url: 'https://jenkins.internal/job',
          headers: {},
          // Anything a caller adds to the request stays in the action's params.
          ...({ input_id: 'cel-runner-connector-b' } as {}),
        },
        ...overrides,
      });

    /** Integrations of connectors "a" and "b" both run on the same agent. */
    const withTwoConnectors = () => {
      const mocks = setup();
      mocks.fleet.packagePolicyService.get.mockImplementation(
        async (_, id) =>
          ({
            'connector-a': linkedPolicy('a'),
            'connector-b': linkedPolicy('b'),
          })[id] as never
      );
      const agentClient = { listAgents: jest.fn() };
      agentClient.listAgents.mockResolvedValue({
        agents: [
          {
            id: 'agent-1',
            components: [
              {
                units: ['a', 'b'].map((id) => ({
                  id: `cel-default-cel-runner-connector-${id}`,
                  status: 'HEALTHY',
                })),
              },
            ],
          },
        ],
      });
      mocks.fleet.agentService.asInternalScopedUser.mockReturnValue(agentClient as never);
      mocks.actionsClient.getResultsByIds.mockResolvedValue({
        items: [
          {
            agent_id: 'agent-1',
            action_response: { cel: { result: { status_code: 200, headers: [], body: 'ok' } } },
          },
        ],
      });
      return mocks;
    };

    it.each(['a', 'b'])('sends requests of connector "%s" to its own integration', async (id) => {
      const { runner, actionsClient } = withTwoConnectors();

      await expect(execute(runner, { connectorId: id })).resolves.toMatchObject({ status: 200 });

      expect(actionsClient.create).toHaveBeenCalledTimes(1);
      const { data, agents } = actionsClient.create.mock.calls[0][0];
      expect(agents).toEqual(['agent-1']);
      expect(data.input_id).toBe(`cel-runner-connector-${id}`);
      expect(data.params).toEqual({
        method: 'GET',
        url: 'https://jenkins.internal/job',
        headers: {},
      });
    });

    it.each([
      ['has no integration', { connectorId: 'c' }],
      ['now has another type', { connectorTypeId: '.http' }],
      ['now has another agent policy', { agentPolicyId: 'policy-2' }],
    ])('sends nothing when the connector %s', async (_, overrides) => {
      const { runner, actionsClient } = withTwoConnectors();

      await expect(execute(runner, overrides)).rejects.toThrow('is not linked to an integration');
      expect(actionsClient.create).not.toHaveBeenCalled();
    });

    it('sends nothing when the integration belongs to another package', async () => {
      const { fleet, runner, actionsClient } = withTwoConnectors();
      fleet.packagePolicyService.get.mockResolvedValue(
        linkedPolicy('a', { package: { name: 'cel' } }) as never
      );

      await expect(execute(runner)).rejects.toThrow('is not linked to an integration');
      expect(actionsClient.create).not.toHaveBeenCalled();
    });
  });
});
