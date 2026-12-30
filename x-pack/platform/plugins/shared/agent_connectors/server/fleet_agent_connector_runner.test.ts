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
  const actionsClient = fleet.createFleetActionsClient('http_action') as unknown as {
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
      isUpdate: false,
    };

    const setupSync = (existing: unknown = null) => {
      const mocks = setup();
      mocks.fleet.agentPolicyService.get.mockResolvedValue({ id: 'policy-1' } as never);
      mocks.fleet.packagePolicyService.buildPackagePolicyFromPackage.mockResolvedValue({
        inputs: [{ type: 'http_action', policy_template: 'runner', enabled: true, streams: [] }],
      } as never);
      mocks.fleet.packagePolicyService.get.mockResolvedValue(existing as never);
      mocks.fleet.packagePolicyService.delete.mockResolvedValue([] as never);
      return mocks;
    };

    it("does not touch another connector's integration when a new connector uses its ID", async () => {
      const { fleet, runner } = setupSync(linkedPolicy('a'));

      await expect(runner.syncConnector(params)).rejects.toMatchObject({
        output: { statusCode: 409 },
      });
      expect(fleet.packagePolicyService.update).not.toHaveBeenCalled();
      expect(fleet.packagePolicyService.delete).not.toHaveBeenCalled();
    });

    it('updates the integration of an existing connector', async () => {
      const { fleet, runner } = setupSync(linkedPolicy('a', { version: 'v1' }));

      await runner.syncConnector({ ...params, isUpdate: true });

      expect(fleet.packagePolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'connector-a',
        expect.objectContaining({ version: 'v1', policy_ids: ['policy-1'] }),
        { force: true }
      );
    });

    it('deletes an integration that Fleet saved before failing', async () => {
      const { fleet, runner } = setupSync();
      fleet.packagePolicyService.create.mockRejectedValue(new Error('policy update failed'));

      await expect(runner.syncConnector(params)).rejects.toThrow('policy update failed');
      expect(fleet.packagePolicyService.delete).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        ['connector-a'],
        { force: true }
      );
    });

    it.each([
      ['ID', SavedObjectsErrorHelpers.createConflictError('ingest-package-policies', 'connector-a')],
      ['name', Object.assign(new Error('exists'), { name: 'PackagePolicyNameExistsError' })],
    ])('keeps an integration that already uses the %s', async (_, error) => {
      const { fleet, runner } = setupSync();
      fleet.packagePolicyService.create.mockRejectedValue(error);

      await expect(runner.syncConnector(params)).rejects.toThrow();
      expect(fleet.packagePolicyService.delete).not.toHaveBeenCalled();
    });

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
        inputs: [{ type: 'http_action', policy_template: 'runner', enabled: true, streams: [] }],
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
          ...({ input_id: 'http_action-runner-connector-b' } as {}),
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
                  id: `http_action-default-http_action-runner-connector-${id}`,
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
            action_response: {
              http_action: { result: { status_code: 200, headers: [], body: 'ok' } },
            },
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
      expect(data.input_id).toBe(`http_action-runner-connector-${id}`);
      expect(data.params).toEqual({
        method: 'GET',
        url: 'https://jenkins.internal/job',
        headers: {},
      });
    });

    it('signs the whole action', async () => {
      const { runner, actionsClient, fleet } = withTwoConnectors();

      await execute(runner);

      const { signed, ...action } = actionsClient.create.mock.calls[0][0];
      expect(fleet.messageSigningService.sign).toHaveBeenCalledWith(action);
      expect(signed.signature).toBe('thisisasignature');
      expect(JSON.parse(Buffer.from(signed.data, 'base64').toString())).toEqual(
        JSON.parse(JSON.stringify(action))
      );
      expect(action).toMatchObject({
        type: 'INPUT_ACTION',
        input_type: 'http_action',
        agents: ['agent-1'],
        expiration: expect.any(String),
      });
    });

    it('sends nothing when the action cannot be signed', async () => {
      const { runner, actionsClient, fleet } = withTwoConnectors();
      fleet.messageSigningService.sign.mockRejectedValueOnce(new Error('no key pair'));

      await expect(execute(runner)).rejects.toThrow('no key pair');
      expect(actionsClient.create).not.toHaveBeenCalled();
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
