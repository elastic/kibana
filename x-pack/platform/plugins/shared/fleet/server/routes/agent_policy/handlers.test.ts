/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';

import { agentPolicyService, appContextService } from '../../services';

import type { FleetRequestHandlerContext } from '../..';
import { xpackMocks } from '../../mocks';
import type { AgentClient } from '../../services/agents';
import type { AgentPolicy } from '../../types';

import { createAgentPolicyWithPackages } from '../../services/agent_policy_create';

import {
  bulkGetAgentPoliciesHandler,
  createAgentPolicyHandler,
  downloadFullAgentPolicy,
  getFullAgentPolicy,
  populateAssignedAgentsCount,
  updateAgentPolicyHandler,
} from './handlers';

jest.mock('../../services/agent_policy', () => {
  return {
    agentPolicyService: {
      get: jest.fn(),
      update: jest.fn(),
      getByIDs: jest.fn(),
      copy: jest.fn(),
      listAllOutputsForPolicies: jest.fn(),
      getFullAgentPolicy: jest.fn(),
      getFleetServerPolicy: jest.fn(),
      getFullAgentConfigMap: jest.fn(),
    },
  };
});

jest.mock('../../services/agent_policy_create', () => ({
  createAgentPolicyWithPackages: jest.fn(),
}));

jest.mock('../../services/fleet_proxies', () => ({
  listFleetProxies: jest.fn().mockResolvedValue({ items: [] }),
}));

const agentPolicyServiceMock = agentPolicyService as jest.Mocked<typeof agentPolicyService>;

describe('Agent policy API handlers', () => {
  let context: FleetRequestHandlerContext;
  let response: ReturnType<typeof httpServerMock.createResponseFactory>;

  beforeEach(async () => {
    context = xpackMocks.createRequestHandlerContext() as unknown as FleetRequestHandlerContext;
    response = httpServerMock.createResponseFactory();
  });

  describe('updateAgentPolicyHandler ID immutability', () => {
    beforeEach(() => {
      jest.spyOn(appContextService, 'getSecurityCore').mockReturnValue({
        authc: { getCurrentUser: jest.fn().mockReturnValue(undefined) },
      } as any);
      jest.spyOn(appContextService, 'getInternalUserSOClientForSpaceId').mockReturnValue({} as any);
      agentPolicyServiceMock.update.mockResolvedValue({ id: 'policy' } as AgentPolicy);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('should reject a body id that does not match the path id', async () => {
      const request = httpServerMock.createKibanaRequest({
        params: { agentPolicyId: 'policy' },
        body: { id: '../../../some-other-policy', name: 'Policy', namespace: 'default' },
      });

      await updateAgentPolicyHandler(context, request, response);

      expect(response.badRequest).toHaveBeenCalledWith({
        body: {
          message: expect.stringContaining('Cannot change agent policy ID'),
        },
      });
      expect(agentPolicyServiceMock.update).not.toHaveBeenCalled();
    });

    it('should accept a body id matching the path id and not pass it to the service', async () => {
      const request = httpServerMock.createKibanaRequest({
        params: { agentPolicyId: 'policy' },
        body: { id: 'policy', name: 'Policy', namespace: 'default' },
      });

      await updateAgentPolicyHandler(context, request, response);

      expect(response.badRequest).not.toHaveBeenCalled();
      expect(agentPolicyServiceMock.update).toHaveBeenCalledTimes(1);
      expect(agentPolicyServiceMock.update.mock.calls[0][2]).toBe('policy');
      expect(agentPolicyServiceMock.update.mock.calls[0][3]).not.toHaveProperty('id');
    });
  });

  describe('Settings-gated overrides', () => {
    const setAllSettings = async (allSettings: boolean) => {
      const fleetContext = (await context.fleet) as any;
      fleetContext.authz.fleet.allSettings = allSettings;
    };

    beforeEach(() => {
      jest.clearAllMocks();
      jest.spyOn(appContextService, 'getSecurityCore').mockReturnValue({
        authc: { getCurrentUser: jest.fn().mockReturnValue(undefined) },
      } as any);
      jest.spyOn(appContextService, 'getInternalUserSOClientForSpaceId').mockReturnValue({} as any);
      (createAgentPolicyWithPackages as jest.Mock).mockResolvedValue({
        id: 'new-policy',
        name: 'New policy',
      } as AgentPolicy);
      agentPolicyServiceMock.update.mockResolvedValue({ id: 'policy' } as AgentPolicy);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    describe('createAgentPolicyHandler', () => {
      it('rejects outputs overrides without Settings: All before creating the policy', async () => {
        await setAllSettings(false);
        const request = httpServerMock.createKibanaRequest({
          body: {
            name: 'Policy',
            namespace: 'default',
            overrides: { outputs: { default: { hosts: ['https://es.example:9200'] } } },
          },
        });

        await expect(createAgentPolicyHandler(context, request, response)).rejects.toThrow(
          /requires Settings All privilege/
        );
        expect(createAgentPolicyWithPackages).not.toHaveBeenCalled();
      });

      it('allows outputs overrides when the caller also has Settings: All', async () => {
        await setAllSettings(true);
        const request = httpServerMock.createKibanaRequest({
          body: {
            name: 'Policy',
            namespace: 'default',
            overrides: { outputs: { default: { hosts: ['https://es:9200'] } } },
          },
        });

        await createAgentPolicyHandler(context, request, response);

        expect(response.ok).toHaveBeenCalled();
        expect(createAgentPolicyWithPackages).toHaveBeenCalled();
      });

      it('allows non-gated overrides with only agent policy privileges', async () => {
        await setAllSettings(false);
        const request = httpServerMock.createKibanaRequest({
          body: {
            name: 'Policy',
            namespace: 'default',
            overrides: { 'agent.logging.level': 'debug' },
          },
        });

        await createAgentPolicyHandler(context, request, response);

        expect(response.ok).toHaveBeenCalled();
        expect(createAgentPolicyWithPackages).toHaveBeenCalled();
      });
    });

    describe('updateAgentPolicyHandler', () => {
      it('rejects fleet overrides without Settings: All before updating the policy', async () => {
        await setAllSettings(false);
        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy' },
          body: {
            name: 'Policy',
            namespace: 'default',
            overrides: { fleet: { hosts: ['https://fleet.example:8220'] } },
          },
        });

        await expect(updateAgentPolicyHandler(context, request, response)).rejects.toThrow(
          /requires Settings All privilege/
        );
        expect(agentPolicyServiceMock.update).not.toHaveBeenCalled();
      });

      it('allows fleet overrides when the caller also has Settings: All', async () => {
        await setAllSettings(true);
        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy' },
          body: {
            name: 'Policy',
            namespace: 'default',
            overrides: { fleet: { hosts: ['https://fleet:8220'] } },
          },
        });

        await updateAgentPolicyHandler(context, request, response);

        expect(agentPolicyServiceMock.update).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('bulkGetAgentPoliciesHandler', () => {
    it('should deduplicate ids', async () => {
      agentPolicyServiceMock.getByIDs.mockResolvedValueOnce([]);
      const request = httpServerMock.createKibanaRequest({
        body: {
          ids: ['1', '1'],
        },
      });
      await bulkGetAgentPoliciesHandler(context, request, response);
      expect(agentPolicyServiceMock.getByIDs).toHaveBeenCalledWith(
        expect.anything(),
        ['1'],
        expect.anything()
      );
    });
  });

  describe('getFullAgentPolicy / downloadFullAgentPolicy — proxy secret redaction', () => {
    const POLICY_WITH_SECRETS = {
      id: 'policy-1',
      outputs: {
        default: {
          type: 'elasticsearch',
          hosts: ['https://es:9200'],
          proxy_url: 'https://proxy.fr',
          proxy_headers: { Authorization: 'Bearer SECRET' },
          ssl: { key: 'PRIVATE_KEY', certificate: 'my-cert' },
        },
      },
      fleet: {
        hosts: ['https://fleet:8220'],
        proxy_url: 'https://proxy.fr',
        proxy_headers: { Authorization: 'Bearer SECRET' },
        ssl: { key: 'PRIVATE_KEY' },
      },
      agent: {
        download: {
          sourceURI: 'https://artifacts.elastic.co',
          proxy_headers: { Authorization: 'Bearer SECRET' },
          ssl: { key: 'PRIVATE_KEY' },
        },
        monitoring: { enabled: false, metrics: false, logs: false, traces: false },
        features: {},
        protection: { enabled: false, uninstall_token_hash: '', signing_key: '' },
      },
      inputs: [],
      revision: 2,
      signed: { data: '', signature: '' },
      secret_references: [],
    };

    beforeEach(() => {
      jest.clearAllMocks();
    });

    describe('main composition path (no kubernetes)', () => {
      it('passes redactProxySecrets:true when caller lacks fleet-settings-read', async () => {
        const fleetContext = (await context.fleet) as any;
        fleetContext.authz.fleet.readSettings = false;
        agentPolicyServiceMock.getFullAgentPolicy.mockResolvedValue(POLICY_WITH_SECRETS as any);

        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy-1' },
          query: {},
        });

        await getFullAgentPolicy(context, request, response);

        expect(agentPolicyServiceMock.getFullAgentPolicy).toHaveBeenCalledWith(
          expect.anything(),
          'policy-1',
          expect.objectContaining({ redactProxySecrets: true })
        );
      });

      it('passes redactProxySecrets:false when caller has fleet-settings-read', async () => {
        const fleetContext = (await context.fleet) as any;
        fleetContext.authz.fleet.readSettings = true;
        agentPolicyServiceMock.getFullAgentPolicy.mockResolvedValue(POLICY_WITH_SECRETS as any);

        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy-1' },
          query: {},
        });

        await getFullAgentPolicy(context, request, response);

        expect(agentPolicyServiceMock.getFullAgentPolicy).toHaveBeenCalledWith(
          expect.anything(),
          'policy-1',
          expect.objectContaining({ redactProxySecrets: false })
        );
      });
    });

    describe('?kubernetes=true branch', () => {
      it('passes redactProxySecrets:true to getFullAgentConfigMap when caller lacks fleet-settings-read', async () => {
        const fleetContext = (await context.fleet) as any;
        fleetContext.authz.fleet.readSettings = false;
        fleetContext.agentClient.asInternalUser.getLatestAgentAvailableDockerImageVersion.mockResolvedValue(
          '8.19.0'
        );
        agentPolicyServiceMock.getFullAgentConfigMap.mockResolvedValue('configmap-yaml');

        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy-1' },
          query: { kubernetes: true },
        });

        await getFullAgentPolicy(context, request, response);

        expect(agentPolicyServiceMock.getFullAgentConfigMap).toHaveBeenCalledWith(
          expect.anything(),
          'policy-1',
          '8.19.0',
          expect.objectContaining({ redactProxySecrets: true })
        );
      });

      it('passes redactProxySecrets:false to getFullAgentConfigMap when caller has fleet-settings-read', async () => {
        const fleetContext = (await context.fleet) as any;
        fleetContext.authz.fleet.readSettings = true;
        fleetContext.agentClient.asInternalUser.getLatestAgentAvailableDockerImageVersion.mockResolvedValue(
          '8.19.0'
        );
        agentPolicyServiceMock.getFullAgentConfigMap.mockResolvedValue('configmap-yaml');

        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy-1' },
          query: { kubernetes: true },
        });

        await getFullAgentPolicy(context, request, response);

        expect(agentPolicyServiceMock.getFullAgentConfigMap).toHaveBeenCalledWith(
          expect.anything(),
          'policy-1',
          '8.19.0',
          expect.objectContaining({ redactProxySecrets: false })
        );
      });
    });

    describe('downloadFullAgentPolicy', () => {
      it('strips proxy secrets from the download YAML when caller lacks fleet-settings-read', async () => {
        const fleetContext = (await context.fleet) as any;
        fleetContext.authz.fleet.readSettings = false;
        agentPolicyServiceMock.getFullAgentPolicy.mockResolvedValue(POLICY_WITH_SECRETS as any);

        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy-1' },
          query: {},
        });

        await downloadFullAgentPolicy(context, request, response);

        expect(agentPolicyServiceMock.getFullAgentPolicy).toHaveBeenCalledWith(
          expect.anything(),
          'policy-1',
          expect.objectContaining({ redactProxySecrets: true })
        );
      });
    });
  });

  describe('populateAssignedAgentsCount', () => {
    const makeAgentClient = (
      listAgents: jest.Mock
    ): { agentClient: AgentClient; listAgents: jest.Mock } => ({
      agentClient: { listAgents } as unknown as AgentClient,
      listAgents,
    });

    it('does not query agents when there are no policies', async () => {
      const { agentClient, listAgents } = makeAgentClient(jest.fn());

      await populateAssignedAgentsCount(agentClient, []);

      expect(listAgents).not.toHaveBeenCalled();
    });

    it('populates counts for every policy from a single bucketed aggregation', async () => {
      const listAgents = jest.fn().mockResolvedValue({
        aggregations: {
          policies: {
            buckets: {
              'policy-1': {
                doc_count: 5,
                unprivileged: { doc_count: 2 },
              },
              'policy-2': {
                doc_count: 0,
                unprivileged: { doc_count: 0 },
              },
            },
          },
        },
      });
      const { agentClient } = makeAgentClient(listAgents);

      const agentPolicies = [{ id: 'policy-1' }, { id: 'policy-2' }] as AgentPolicy[];

      await populateAssignedAgentsCount(agentClient, agentPolicies);

      expect(listAgents).toHaveBeenCalledTimes(1);
      const listAgentsArgs = listAgents.mock.calls[0][0];
      expect(listAgentsArgs.perPage).toBe(0);
      expect(Object.keys(listAgentsArgs.aggregations.policies.filters.filters)).toEqual([
        'policy-1',
        'policy-2',
      ]);

      expect(agentPolicies[0]).toEqual(
        expect.objectContaining({
          agents: 5,
          unprivileged_agents: 2,
        })
      );
      expect(agentPolicies[1]).toEqual(
        expect.objectContaining({
          agents: 0,
          unprivileged_agents: 0,
        })
      );
    });

    it('defaults counts to zero when a policy has no aggregation bucket', async () => {
      const listAgents = jest.fn().mockResolvedValue({
        aggregations: { policies: { buckets: {} } },
      });
      const { agentClient } = makeAgentClient(listAgents);

      const agentPolicies = [{ id: 'policy-without-bucket' }] as AgentPolicy[];

      await populateAssignedAgentsCount(agentClient, agentPolicies);

      expect(agentPolicies[0]).toEqual(
        expect.objectContaining({
          agents: 0,
          unprivileged_agents: 0,
        })
      );
    });
  });
});
