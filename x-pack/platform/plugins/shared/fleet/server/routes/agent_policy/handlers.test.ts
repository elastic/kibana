/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { fromKueryExpression, toElasticsearchQuery } from '@kbn/es-query';

import { agentPolicyService, appContextService, packagePolicyService } from '../../services';
import { listFleetProxies } from '../../services/fleet_proxies';

import type { FleetRequestHandlerContext } from '../..';
import { createAppContextStartContractMock, xpackMocks } from '../../mocks';
import type { AgentClient } from '../../services/agents';
import type { AgentPolicy } from '../../types';
import { createAgentPolicyWithPackages } from '../../services/agent_policy_create';
import { updateAgentPolicySpaces } from '../../services/spaces/agent_policy';
import { FLEET_API_PRIVILEGES } from '../../constants/api_privileges';
import { buildAgentVersionConditionAgentsFilter } from '../../services/package_policies/agent_version_guard';

import {
  bulkGetAgentPoliciesHandler,
  copyAgentPolicyHandler,
  createAgentPolicyHandler,
  deleteAgentPoliciesHandler,
  downloadFullAgentPolicy,
  getFullAgentPolicy,
  GetListAgentPolicyOutputsHandler,
  getAgentPoliciesHandler,
  getAgentPoliciesPackagePoliciesSummaryHandler,
  populateAssignedAgentsCount,
  updateAgentPolicyHandler,
} from './handlers';

jest.mock('../../services/agent_policy', () => {
  return {
    agentPolicyService: {
      get: jest.fn(),
      list: jest.fn(),
      getByIds: jest.fn(),
      copy: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      listAllOutputsForPolicies: jest.fn(),
      getFullAgentPolicy: jest.fn(),
      getFleetServerPolicy: jest.fn(),
      getFullAgentConfigMap: jest.fn(),
    },
  };
});

jest.mock('../../services/agent_policy_create', () => {
  return {
    createAgentPolicyWithPackages: jest.fn(),
  };
});

jest.mock('../../services/spaces/agent_policy', () => ({
  updateAgentPolicySpaces: jest.fn(),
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

  describe('createAgentPolicyHandler', () => {
    const createdAgentPolicy = { id: 'new-policy', name: 'New policy' } as AgentPolicy;

    beforeEach(() => {
      (createAgentPolicyWithPackages as jest.Mock).mockResolvedValue(createdAgentPolicy);
    });

    afterEach(() => {
      appContextService.stop();
    });

    it('should reject agentless agent policies when disableAgentlessLegacyAPI is enabled', async () => {
      appContextService.start(
        createAppContextStartContractMock({}, false, undefined, {
          disableAgentlessLegacyAPI: true,
        })
      );
      const request = httpServerMock.createKibanaRequest({
        body: { name: 'Agentless policy', namespace: 'default', supports_agentless: true },
      });

      await expect(createAgentPolicyHandler(context, request, response)).rejects.toThrow(
        /To create managed integrations/
      );
      expect(createAgentPolicyWithPackages).not.toHaveBeenCalled();
    });

    it('should allow agentless agent policies when disableAgentlessLegacyAPI is disabled', async () => {
      appContextService.start(createAppContextStartContractMock());
      const request = httpServerMock.createKibanaRequest({
        body: { name: 'Agentless policy', namespace: 'default', supports_agentless: true },
      });

      await createAgentPolicyHandler(context, request, response);

      expect(response.ok).toHaveBeenCalledWith({
        body: { item: createdAgentPolicy },
      });
      // Flag off: the legacy agentless write is allowed but logged so it stays
      // measurable before the flag is flipped fleet-wide.
      expect(appContextService.getLogger().warn).toHaveBeenCalledWith(
        expect.stringContaining('legacy_agentless_write_deprecation')
      );
    });

    it('should not log the legacy agentless deprecation for non-agentless agent policies when the flag is disabled', async () => {
      appContextService.start(createAppContextStartContractMock());
      const request = httpServerMock.createKibanaRequest({
        body: { name: 'Regular policy', namespace: 'default' },
      });

      await createAgentPolicyHandler(context, request, response);

      expect(response.ok).toHaveBeenCalled();
      expect(appContextService.getLogger().warn).not.toHaveBeenCalledWith(
        expect.stringContaining('legacy_agentless_write_deprecation')
      );
    });

    describe('Settings-gated overrides', () => {
      beforeEach(() => {
        (createAgentPolicyWithPackages as jest.Mock).mockClear();
        appContextService.start(createAppContextStartContractMock());
      });

      it('rejects outputs overrides without Settings: All before creating the policy', async () => {
        const request = httpServerMock.createKibanaRequest({
          body: {
            name: 'Policy',
            namespace: 'default',
            overrides: { outputs: { default: { hosts: ['https://es.example:9200'] } } },
          },
        });
        (request as any).authzResult = { 'fleet-agent-policies-all': true };

        await expect(createAgentPolicyHandler(context, request, response)).rejects.toThrow(
          /requires Settings All privilege/
        );
        expect(createAgentPolicyWithPackages).not.toHaveBeenCalled();
      });

      it('allows outputs overrides when the caller also has Settings: All', async () => {
        const request = httpServerMock.createKibanaRequest({
          body: {
            name: 'Policy',
            namespace: 'default',
            overrides: { outputs: { default: { hosts: ['https://es:9200'] } } },
          },
        });
        (request as any).authzResult = {
          'fleet-agent-policies-all': true,
          'fleet-settings-all': true,
        };

        await createAgentPolicyHandler(context, request, response);

        expect(response.ok).toHaveBeenCalled();
        expect(createAgentPolicyWithPackages).toHaveBeenCalled();
      });

      it('allows non-gated overrides with only agent policy privileges', async () => {
        const request = httpServerMock.createKibanaRequest({
          body: {
            name: 'Policy',
            namespace: 'default',
            overrides: { 'agent.logging.level': 'debug' },
          },
        });
        (request as any).authzResult = { 'fleet-agent-policies-all': true };

        await createAgentPolicyHandler(context, request, response);

        expect(response.ok).toHaveBeenCalled();
        expect(createAgentPolicyWithPackages).toHaveBeenCalled();
      });
    });
  });

  describe('deleteAgentPoliciesHandler', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      appContextService.start(createAppContextStartContractMock());
      agentPolicyServiceMock.delete.mockResolvedValue({ id: 'policy-1', name: 'Policy' } as any);
      jest.spyOn(packagePolicyService, 'findAllForAgentPolicy').mockResolvedValue([]);
    });

    const deleteRequest = (force?: boolean) =>
      httpServerMock.createKibanaRequest({ body: { agentPolicyId: 'policy-1', force } });

    it('rejects deleting an agentless policy without force', async () => {
      agentPolicyServiceMock.get.mockResolvedValue({
        id: 'policy-1',
        supports_agentless: true,
      } as any);

      await expect(deleteAgentPoliciesHandler(context, deleteRequest(), response)).rejects.toThrow(
        'To delete managed integrations, use the managed integrations API.'
      );
      expect(agentPolicyServiceMock.delete).not.toHaveBeenCalled();
    });

    it('allows deleting an agentless policy with force', async () => {
      await deleteAgentPoliciesHandler(context, deleteRequest(true), response);

      expect(agentPolicyServiceMock.delete).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'policy-1',
        expect.objectContaining({ force: true })
      );
    });

    it('allows deleting a regular policy without force', async () => {
      agentPolicyServiceMock.get.mockResolvedValue({
        id: 'policy-1',
        supports_agentless: false,
      } as any);

      await deleteAgentPoliciesHandler(context, deleteRequest(), response);

      expect(agentPolicyServiceMock.delete).toHaveBeenCalledTimes(1);
    });

    it.each([false, true])(
      'rejects deleting a policy with package policies managed by a cloud onboarding instance (force: %s)',
      async (force) => {
        agentPolicyServiceMock.get.mockResolvedValue({
          id: 'policy-1',
          supports_agentless: false,
        } as any);
        jest
          .spyOn(packagePolicyService, 'findAllForAgentPolicy')
          .mockResolvedValue([
            { id: 'unmanaged' },
            { id: 'managed', onboarding_deployment_id: 'deployment-1' },
          ] as any);

        await expect(
          deleteAgentPoliciesHandler(context, deleteRequest(force), response)
        ).rejects.toThrow(/can only be changed from the onboarding flow. Offending IDs: managed\./);
        expect(agentPolicyServiceMock.delete).not.toHaveBeenCalled();
      }
    );
  });

  describe('copyAgentPolicyHandler', () => {
    const copiedAgentPolicy = { id: 'copied-policy', name: 'Copied policy' } as AgentPolicy;

    beforeEach(() => {
      jest.clearAllMocks();
      agentPolicyServiceMock.copy.mockResolvedValue(copiedAgentPolicy);
    });

    afterEach(() => {
      appContextService.stop();
    });

    const getCopyRequest = () =>
      httpServerMock.createKibanaRequest({
        params: { agentPolicyId: 'source-policy' },
        body: { name: 'Copied policy', description: '' },
      });

    it('should reject copying agentless agent policies when disableAgentlessLegacyAPI is enabled', async () => {
      appContextService.start(
        createAppContextStartContractMock({}, false, undefined, {
          disableAgentlessLegacyAPI: true,
        })
      );
      agentPolicyServiceMock.get.mockResolvedValue({
        id: 'source-policy',
        supports_agentless: true,
      } as AgentPolicy);

      await expect(copyAgentPolicyHandler(context, getCopyRequest(), response)).rejects.toThrow(
        /Managed integrations cannot be copied.*Offending ID: source-policy\./
      );
      expect(agentPolicyServiceMock.copy).not.toHaveBeenCalled();
    });

    it('should allow copying regular agent policies when disableAgentlessLegacyAPI is enabled', async () => {
      appContextService.start(
        createAppContextStartContractMock({}, false, undefined, {
          disableAgentlessLegacyAPI: true,
        })
      );
      agentPolicyServiceMock.get.mockResolvedValue({ id: 'source-policy' } as AgentPolicy);

      await copyAgentPolicyHandler(context, getCopyRequest(), response);

      expect(response.ok).toHaveBeenCalledWith({
        body: { item: copiedAgentPolicy },
      });
    });

    it('should allow copying agentless agent policies when disableAgentlessLegacyAPI is disabled', async () => {
      appContextService.start(createAppContextStartContractMock());

      await copyAgentPolicyHandler(context, getCopyRequest(), response);

      expect(response.ok).toHaveBeenCalledWith({
        body: { item: copiedAgentPolicy },
      });
      expect(agentPolicyServiceMock.get).not.toHaveBeenCalled();
    });
  });

  describe('updateAgentPolicyHandler', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      appContextService.start(createAppContextStartContractMock());
      // Tag each SO client with the space it was created for so tests can assert which space a lookup used.
      jest
        .spyOn(appContextService, 'getInternalUserSOClientForSpaceId')
        .mockImplementation((spaceId) => ({ spaceTag: spaceId }) as any);
    });

    afterEach(() => {
      jest.restoreAllMocks();
      appContextService.stop();
    });

    it('should reject updating an agentless agent policy before applying any space change', async () => {
      agentPolicyServiceMock.get.mockResolvedValue({
        id: 'agentless-policy',
        supports_agentless: true,
      } as AgentPolicy);
      const request = httpServerMock.createKibanaRequest({
        params: { agentPolicyId: 'agentless-policy' },
        body: { name: 'Agentless policy', namespace: 'default', space_ids: ['*'] },
      });

      await expect(updateAgentPolicyHandler(context, request, response)).rejects.toThrow(
        /To update managed integrations/
      );
      // The guard looks the policy up in the request space, not the target `space_ids[0]`
      expect(agentPolicyServiceMock.get).toHaveBeenCalledWith(
        { spaceTag: 'default' },
        'agentless-policy',
        false
      );
      expect(updateAgentPolicySpaces).not.toHaveBeenCalled();
      expect(agentPolicyServiceMock.update).not.toHaveBeenCalled();
    });

    it('should reject setting supports_agentless on update before applying any space change', async () => {
      agentPolicyServiceMock.get.mockResolvedValue({ id: 'policy' } as AgentPolicy);
      const request = httpServerMock.createKibanaRequest({
        params: { agentPolicyId: 'policy' },
        body: {
          name: 'Policy',
          namespace: 'default',
          supports_agentless: true,
          space_ids: ['*'],
        },
      });

      await expect(updateAgentPolicyHandler(context, request, response)).rejects.toThrow(
        /To update managed integrations/
      );
      expect(updateAgentPolicySpaces).not.toHaveBeenCalled();
      expect(agentPolicyServiceMock.update).not.toHaveBeenCalled();
    });

    it('should abort without applying any change when the policy is not found in the request space', async () => {
      agentPolicyServiceMock.get.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError('fleet-agent-policies', 'policy')
      );
      const request = httpServerMock.createKibanaRequest({
        params: { agentPolicyId: 'policy' },
        body: { name: 'Policy', namespace: 'default', space_ids: ['space-b'] },
      });

      await expect(updateAgentPolicyHandler(context, request, response)).rejects.toThrow(
        /not found/i
      );
      expect(agentPolicyServiceMock.get).toHaveBeenCalledWith(
        { spaceTag: 'default' },
        'policy',
        false
      );
      expect(appContextService.getInternalUserSOClientForSpaceId).not.toHaveBeenCalledWith(
        'space-b'
      );
      expect(updateAgentPolicySpaces).not.toHaveBeenCalled();
      expect(agentPolicyServiceMock.update).not.toHaveBeenCalled();
    });

    describe('Settings-gated overrides', () => {
      it('rejects fleet overrides without Settings: All before any side effect', async () => {
        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy' },
          body: {
            name: 'Policy',
            namespace: 'default',
            overrides: { fleet: { hosts: ['https://fleet.example:8220'] } },
          },
        });
        (request as any).authzResult = { 'fleet-agent-policies-all': true };

        await expect(updateAgentPolicyHandler(context, request, response)).rejects.toThrow(
          /requires Settings All privilege/
        );
        // Gate runs before the policy is even looked up.
        expect(agentPolicyServiceMock.get).not.toHaveBeenCalled();
        expect(agentPolicyServiceMock.update).not.toHaveBeenCalled();
      });

      it('allows fleet overrides when the caller also has Settings: All', async () => {
        agentPolicyServiceMock.get.mockResolvedValue({ id: 'policy' } as AgentPolicy);
        agentPolicyServiceMock.update.mockResolvedValue({ id: 'policy' } as AgentPolicy);
        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy' },
          body: {
            name: 'Policy',
            namespace: 'default',
            overrides: { fleet: { hosts: ['https://fleet:8220'] } },
          },
        });
        (request as any).authzResult = {
          'fleet-agent-policies-all': true,
          'fleet-settings-all': true,
        };

        await updateAgentPolicyHandler(context, request, response);

        expect(agentPolicyServiceMock.update).toHaveBeenCalledTimes(1);
      });
    });

    describe('ID immutability', () => {
      beforeEach(() => {
        agentPolicyServiceMock.get.mockResolvedValue({ id: 'policy' } as AgentPolicy);
        agentPolicyServiceMock.update.mockResolvedValue({ id: 'policy' } as AgentPolicy);
      });

      it('should reject a body id that does not match the path id before any side effect', async () => {
        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy' },
          body: {
            id: '../../../some-other-policy',
            name: 'Policy',
            namespace: 'default',
            space_ids: ['*'],
          },
        });

        await updateAgentPolicyHandler(context, request, response);

        expect(response.badRequest).toHaveBeenCalledWith({
          body: {
            message: expect.stringContaining('Cannot change agent policy ID'),
          },
        });
        expect(updateAgentPolicySpaces).not.toHaveBeenCalled();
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

      it('should accept a request without a body id', async () => {
        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy' },
          body: { name: 'Policy', namespace: 'default' },
        });

        await updateAgentPolicyHandler(context, request, response);

        expect(response.badRequest).not.toHaveBeenCalled();
        expect(agentPolicyServiceMock.update).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('GetListAgentPolicyOutputsHandler', () => {
    it('should deduplicate ids', async () => {
      const request = httpServerMock.createKibanaRequest({
        body: {
          ids: ['1', '1'],
        },
      });
      await GetListAgentPolicyOutputsHandler(context, request, response);
      expect(agentPolicyServiceMock.getByIds).toHaveBeenCalledWith(
        expect.anything(),
        ['1'],
        expect.anything()
      );
    });
  });

  describe('getAgentPoliciesHandler', () => {
    beforeEach(() => {
      agentPolicyServiceMock.list.mockResolvedValue({ items: [], total: 0, page: 1, perPage: 20 });
    });

    it.each([true, false])('should pass showAgentless=%s to the service', async (showAgentless) => {
      const request = httpServerMock.createKibanaRequest({
        query: { showAgentless },
      });
      await getAgentPoliciesHandler(context, request, response);
      expect(agentPolicyServiceMock.list).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ showAgentless })
      );
    });
  });

  describe('getAgentPoliciesHandler for users without agent policies read privilege', () => {
    it('keeps supports_agentless in the sanitized policies', async () => {
      agentPolicyServiceMock.list.mockResolvedValue({
        items: [
          { id: 'agentless-policy', name: 'Agentless', supports_agentless: true },
          { id: 'regular-policy', name: 'Regular', supports_agentless: false },
        ] as AgentPolicy[],
        total: 2,
        page: 1,
        perPage: 20,
      });
      const request = httpServerMock.createKibanaRequest({ query: {} });
      // Agents read only: no agent policies read
      (request as any).authzResult = {
        [FLEET_API_PRIVILEGES.AGENTS.READ]: true,
        [FLEET_API_PRIVILEGES.AGENT_POLICIES.READ]: false,
      };

      await getAgentPoliciesHandler(context, request, response);

      const { items } = (response.ok as jest.Mock).mock.calls[0][0].body;
      expect(items).toEqual([
        expect.objectContaining({ id: 'agentless-policy', supports_agentless: true }),
        expect.objectContaining({ id: 'regular-policy', supports_agentless: false }),
      ]);
    });
  });

  describe('bulkGetAgentPoliciesHandler', () => {
    it('should deduplicate ids', async () => {
      agentPolicyServiceMock.getByIds.mockResolvedValueOnce([]);
      const request = httpServerMock.createKibanaRequest({
        body: {
          ids: ['1', '1'],
        },
      });
      await bulkGetAgentPoliciesHandler(context, request, response);
      expect(agentPolicyServiceMock.getByIds).toHaveBeenCalledWith(
        expect.anything(),
        ['1'],
        expect.anything()
      );
    });

    it('counts the agents of users without agent policies read privilege with the inactivity timeouts', async () => {
      agentPolicyServiceMock.getByIds.mockResolvedValueOnce([
        { id: 'policy-1', name: 'Policy 1', inactivity_timeout: 3600 },
      ] as AgentPolicy[]);
      const listAgents = jest.fn().mockResolvedValue({
        aggregations: {
          policies: { buckets: {} },
          active_policies: {
            buckets: { 'policy-1': { versions: { buckets: [{ key: '9.3.0', doc_count: 1 }] } } },
          },
        },
      });
      (await context.fleet).agentClient.asCurrentUser.listAgents = listAgents;
      const request = httpServerMock.createKibanaRequest({ body: { ids: ['policy-1'] } });
      // Agents read only: no agent policies read
      (request as any).authzResult = {
        [FLEET_API_PRIVILEGES.AGENTS.READ]: true,
        [FLEET_API_PRIVILEGES.AGENT_POLICIES.READ]: false,
      };

      await bulkGetAgentPoliciesHandler(context, request, response);

      expect(
        listAgents.mock.calls[0][0].aggregations.active_policies.filters.filters['policy-1'].bool
          .must_not
      ).toEqual(buildAgentVersionConditionAgentsFilter(3600).must_not);
      const [item] = (response.ok as jest.Mock).mock.calls[0][0].body.items;
      expect(item.active_agents_per_version).toEqual([{ version: '9.3.0', count: 1 }]);
      expect(item).not.toHaveProperty('inactivity_timeout');
    });
  });

  describe('getAgentPoliciesPackagePoliciesSummaryHandler', () => {
    const summary = {
      count: 4301,
      has_fleet_server: false,
      has_managed: false,
      has_root_integrations: true,
      has_shared: false,
    };

    it('should return the summary by agent policy id using the user scoped client', async () => {
      const getSummarySpy = jest
        .spyOn(packagePolicyService, 'getSummaryForAgentPolicies')
        .mockResolvedValueOnce(new Map([['policy-1', summary]]));
      const request = httpServerMock.createKibanaRequest({ body: { ids: ['policy-1'] } });

      await getAgentPoliciesPackagePoliciesSummaryHandler(context, request, response);

      expect(getSummarySpy).toHaveBeenCalledWith((await context.core).savedObjects.client, [
        'policy-1',
      ]);
      expect(response.ok).toHaveBeenCalledWith({ body: { items: { 'policy-1': summary } } });
    });

    it('should deduplicate ids', async () => {
      const getSummarySpy = jest
        .spyOn(packagePolicyService, 'getSummaryForAgentPolicies')
        .mockResolvedValueOnce(new Map());
      const request = httpServerMock.createKibanaRequest({
        body: { ids: ['policy-1', 'policy-1', 'policy-2'] },
      });

      await getAgentPoliciesPackagePoliciesSummaryHandler(context, request, response);

      expect(getSummarySpy).toHaveBeenCalledWith(expect.anything(), ['policy-1', 'policy-2']);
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

    describe('main composition path (no revision / no kubernetes)', () => {
      it('passes redactSecrets:true when caller lacks fleet-settings-read', async () => {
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
          expect.objectContaining({ redactSecrets: true })
        );
      });

      it('passes redactSecrets:false when caller has fleet-settings-read', async () => {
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
          expect.objectContaining({ redactSecrets: false })
        );
      });
    });

    describe('?revision=N branch', () => {
      // Deep-clone per test because redactProxySecretsFromPolicy mutates in place
      const makeStoredDoc = () => ({ data: JSON.parse(JSON.stringify(POLICY_WITH_SECRETS)) });

      beforeEach(() => {
        agentPolicyServiceMock.get.mockResolvedValue({ id: 'policy-1' } as any);
      });

      it('returns 404 when policy is not found in the current Space', async () => {
        agentPolicyServiceMock.get.mockRejectedValue(
          SavedObjectsErrorHelpers.createGenericNotFoundError('ingest-agent-policies', 'policy-id')
        );

        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'space-b-policy-id' },
          query: { revision: 1 },
        });

        await getFullAgentPolicy(context, request, response);

        expect(response.customError).toHaveBeenCalledWith(
          expect.objectContaining({ statusCode: 404 })
        );
        expect(agentPolicyServiceMock.getFleetServerPolicy).not.toHaveBeenCalled();
      });

      it('returns 404 on download when policy is not found in the current Space', async () => {
        agentPolicyServiceMock.get.mockRejectedValue(
          SavedObjectsErrorHelpers.createGenericNotFoundError('ingest-agent-policies', 'policy-id')
        );

        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'space-b-policy-id' },
          query: { revision: 1 },
        });

        await downloadFullAgentPolicy(context, request, response);

        expect(response.customError).toHaveBeenCalledWith(
          expect.objectContaining({ statusCode: 404 })
        );
        expect(agentPolicyServiceMock.getFleetServerPolicy).not.toHaveBeenCalled();
      });

      it('returns revision when agentPolicyId belongs to the current Space', async () => {
        agentPolicyServiceMock.getFleetServerPolicy.mockResolvedValue(makeStoredDoc() as any);

        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy-1' },
          query: { revision: 2 },
        });

        await getFullAgentPolicy(context, request, response);

        expect(agentPolicyServiceMock.get).toHaveBeenCalledWith(
          expect.anything(),
          'policy-1',
          false
        );
        expect(agentPolicyServiceMock.getFleetServerPolicy).toHaveBeenCalled();
        expect(response.ok).toHaveBeenCalled();
      });

      it('strips version suffix before Space check and returns revision for policy#version ID', async () => {
        agentPolicyServiceMock.getFleetServerPolicy.mockResolvedValue(makeStoredDoc() as any);

        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy-1#9.2' },
          query: { revision: 2 },
        });

        await getFullAgentPolicy(context, request, response);

        // Space check must use the base ID, not the version-suffixed ID
        expect(agentPolicyServiceMock.get).toHaveBeenCalledWith(
          expect.anything(),
          'policy-1',
          false
        );
        // getFleetServerPolicy must receive the original versioned ID
        expect(agentPolicyServiceMock.getFleetServerPolicy).toHaveBeenCalledWith(
          expect.anything(),
          'policy-1#9.2',
          2
        );
        expect(response.ok).toHaveBeenCalled();
      });

      it('returns 404 for policy#version ID when base policy is not found in the current Space', async () => {
        agentPolicyServiceMock.get.mockRejectedValue(
          SavedObjectsErrorHelpers.createGenericNotFoundError('ingest-agent-policies', 'policy-id')
        );

        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy-1#9.2' },
          query: { revision: 1 },
        });

        await getFullAgentPolicy(context, request, response);

        expect(agentPolicyServiceMock.get).toHaveBeenCalledWith(
          expect.anything(),
          'policy-1',
          false
        );
        expect(response.customError).toHaveBeenCalledWith(
          expect.objectContaining({ statusCode: 404 })
        );
        expect(agentPolicyServiceMock.getFleetServerPolicy).not.toHaveBeenCalled();
      });

      it('strips version suffix before Space check and returns YAML for policy#version ID on download', async () => {
        agentPolicyServiceMock.getFleetServerPolicy.mockResolvedValue(makeStoredDoc() as any);

        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy-1#9.2' },
          query: { revision: 2 },
        });

        await downloadFullAgentPolicy(context, request, response);

        expect(agentPolicyServiceMock.get).toHaveBeenCalledWith(
          expect.anything(),
          'policy-1',
          false
        );
        expect(agentPolicyServiceMock.getFleetServerPolicy).toHaveBeenCalledWith(
          expect.anything(),
          'policy-1#9.2',
          2
        );
        expect(response.ok).toHaveBeenCalled();
      });

      it('returns 404 on download for policy#version ID when base policy is not found in the current Space', async () => {
        agentPolicyServiceMock.get.mockRejectedValue(
          SavedObjectsErrorHelpers.createGenericNotFoundError('ingest-agent-policies', 'policy-id')
        );

        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy-1#9.2' },
          query: { revision: 1 },
        });

        await downloadFullAgentPolicy(context, request, response);

        expect(agentPolicyServiceMock.get).toHaveBeenCalledWith(
          expect.anything(),
          'policy-1',
          false
        );
        expect(response.customError).toHaveBeenCalledWith(
          expect.objectContaining({ statusCode: 404 })
        );
        expect(agentPolicyServiceMock.getFleetServerPolicy).not.toHaveBeenCalled();
      });

      it('strips proxy secrets from the response when caller lacks fleet-settings-read', async () => {
        const fleetContext = (await context.fleet) as any;
        fleetContext.authz.fleet.readSettings = false;
        agentPolicyServiceMock.getFleetServerPolicy.mockResolvedValue(makeStoredDoc() as any);

        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy-1' },
          query: { revision: 2 },
        });

        await getFullAgentPolicy(context, request, response);

        expect(response.ok).toHaveBeenCalled();
        const body = (response.ok as jest.Mock).mock.calls[0][0].body;
        // proxy-derived fields are redacted on the proxied output
        expect(body.item.outputs.default).not.toHaveProperty('proxy_headers');
        expect(body.item.outputs.default.ssl).not.toHaveProperty('key');
        expect(body.item.outputs.default.ssl?.certificate).toBe('my-cert');
        expect(body.item.outputs.default.proxy_url).toBe('https://proxy.fr');
        // fleet proxy_headers are redacted; fleet ssl.key is always a secret, so it is redacted too
        expect(body.item.fleet).not.toHaveProperty('proxy_headers');
        expect(body.item.fleet.ssl).not.toHaveProperty('key');
        // agent.download proxy_headers are redacted; ssl.key preserved (no proxy certificate_key)
        expect(body.item.agent.download).not.toHaveProperty('proxy_headers');
        expect(body.item.agent.download.ssl?.key).toBe('PRIVATE_KEY');
      });

      it('strips fleet and download ssl.key when the proxy has a certificate_key', async () => {
        const fleetContext = (await context.fleet) as any;
        fleetContext.authz.fleet.readSettings = false;
        agentPolicyServiceMock.getFleetServerPolicy.mockResolvedValue(makeStoredDoc() as any);
        (listFleetProxies as jest.Mock).mockResolvedValueOnce({
          items: [{ url: 'https://proxy.fr', certificate_key: 'PROXY_CERT_KEY' }],
        });

        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy-1' },
          query: { revision: 2 },
        });

        await getFullAgentPolicy(context, request, response);

        expect(response.ok).toHaveBeenCalled();
        const body = (response.ok as jest.Mock).mock.calls[0][0].body;
        // fleet ssl.key is proxy-derived — must be redacted when proxy has certificate_key
        expect(body.item.fleet).not.toHaveProperty('proxy_headers');
        expect(body.item.fleet.ssl).not.toHaveProperty('key');
        // agent.download has no proxy_url so its ssl.key cannot be matched — left intact
        expect(body.item.agent.download).not.toHaveProperty('proxy_headers');
        expect(body.item.agent.download.ssl?.key).toBe('PRIVATE_KEY');
      });

      it('returns full secrets in the response when caller has fleet-settings-read', async () => {
        const fleetContext = (await context.fleet) as any;
        fleetContext.authz.fleet.readSettings = true;
        agentPolicyServiceMock.getFleetServerPolicy.mockResolvedValue(makeStoredDoc() as any);

        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy-1' },
          query: { revision: 2 },
        });

        await getFullAgentPolicy(context, request, response);

        expect(response.ok).toHaveBeenCalled();
        const body = (response.ok as jest.Mock).mock.calls[0][0].body;
        expect(body.item.outputs.default.proxy_headers).toEqual({ Authorization: 'Bearer SECRET' });
        expect(body.item.outputs.default.ssl?.key).toBe('PRIVATE_KEY');
      });

      it('strips proxy secrets from the download YAML when caller lacks fleet-settings-read', async () => {
        const fleetContext = (await context.fleet) as any;
        fleetContext.authz.fleet.readSettings = false;
        agentPolicyServiceMock.getFleetServerPolicy.mockResolvedValue(makeStoredDoc() as any);

        const request = httpServerMock.createKibanaRequest({
          params: { agentPolicyId: 'policy-1' },
          query: { revision: 2 },
        });

        await downloadFullAgentPolicy(context, request, response);

        expect(response.ok).toHaveBeenCalled();
        const yaml: string = (response.ok as jest.Mock).mock.calls[0][0].body;
        // proxy_headers (bearer tokens) must be gone
        expect(yaml).not.toContain('Bearer SECRET');
        // proxy_url (non-secret) must remain
        expect(yaml).toContain('https://proxy.fr');
        // proxy has no certificate_key in this test — agent.download ssl.key must remain
        expect(yaml).toContain('PRIVATE_KEY');
      });

      describe('a stored policy with the Fleet Server host agent key', () => {
        const makeHostKeyDoc = () => ({
          data: {
            ...JSON.parse(JSON.stringify(POLICY_WITH_SECRETS)),
            fleet: {
              hosts: ['https://fleet:8220'],
              ssl: {
                certificate_authorities: ['/etc/ca.crt'],
                certificate: 'agent-cert',
                key: 'HOST_AGENT_KEY',
              },
            },
          },
        });

        it('redacts the key and keeps the CAs when caller lacks fleet-settings-read', async () => {
          const fleetContext = (await context.fleet) as any;
          fleetContext.authz.fleet.readSettings = false;
          agentPolicyServiceMock.getFleetServerPolicy.mockResolvedValue(makeHostKeyDoc() as any);

          const request = httpServerMock.createKibanaRequest({
            params: { agentPolicyId: 'policy-1' },
            query: { revision: 2 },
          });

          await getFullAgentPolicy(context, request, response);

          const body = (response.ok as jest.Mock).mock.calls[0][0].body;
          expect(body.item.fleet.ssl).toEqual({
            certificate_authorities: ['/etc/ca.crt'],
            certificate: 'agent-cert',
          });
        });

        it('leaves the key out of the download YAML when caller lacks fleet-settings-read', async () => {
          const fleetContext = (await context.fleet) as any;
          fleetContext.authz.fleet.readSettings = false;
          agentPolicyServiceMock.getFleetServerPolicy.mockResolvedValue(makeHostKeyDoc() as any);

          const request = httpServerMock.createKibanaRequest({
            params: { agentPolicyId: 'policy-1' },
            query: { revision: 2 },
          });

          await downloadFullAgentPolicy(context, request, response);

          const yaml: string = (response.ok as jest.Mock).mock.calls[0][0].body;
          expect(yaml).not.toContain('HOST_AGENT_KEY');
          expect(yaml).toContain('/etc/ca.crt');
        });

        it('keeps the key when caller has fleet-settings-read', async () => {
          const fleetContext = (await context.fleet) as any;
          fleetContext.authz.fleet.readSettings = true;
          agentPolicyServiceMock.getFleetServerPolicy.mockResolvedValue(makeHostKeyDoc() as any);

          const request = httpServerMock.createKibanaRequest({
            params: { agentPolicyId: 'policy-1' },
            query: { revision: 2 },
          });

          await getFullAgentPolicy(context, request, response);

          const body = (response.ok as jest.Mock).mock.calls[0][0].body;
          expect(body.item.fleet.ssl.key).toBe('HOST_AGENT_KEY');
        });
      });
    });

    describe('?kubernetes=true branch', () => {
      it('passes redactSecrets:true to getFullAgentConfigMap when caller lacks fleet-settings-read', async () => {
        const fleetContext = (await context.fleet) as any;
        fleetContext.authz.fleet.readSettings = false;
        fleetContext.agentClient.asInternalUser.getLatestAgentAvailableDockerImageVersion.mockResolvedValue(
          '9.6.0'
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
          '9.6.0',
          expect.objectContaining({ redactSecrets: true })
        );
      });

      it('passes redactSecrets:false to getFullAgentConfigMap when caller has fleet-settings-read', async () => {
        const fleetContext = (await context.fleet) as any;
        fleetContext.authz.fleet.readSettings = true;
        fleetContext.agentClient.asInternalUser.getLatestAgentAvailableDockerImageVersion.mockResolvedValue(
          '9.6.0'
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
          '9.6.0',
          expect.objectContaining({ redactSecrets: false })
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

    it('filters unprivileged and FIPS agents on the agent document fields', async () => {
      const { agentClient, listAgents } = makeAgentClient(
        jest.fn().mockResolvedValue({ aggregations: {} })
      );

      await populateAssignedAgentsCount(agentClient, [{ id: 'policy-1' } as AgentPolicy]);

      const { unprivileged, fips } = listAgents.mock.calls[0][0].aggregations.policies.aggs;
      expect(unprivileged.filter).toEqual(
        toElasticsearchQuery(fromKueryExpression('local_metadata.elastic.agent.unprivileged: true'))
      );
      expect(fips.filter).toEqual(
        toElasticsearchQuery(fromKueryExpression('local_metadata.elastic.agent.fips: true'))
      );
    });

    it('populates counts for every policy from a single bucketed aggregation', async () => {
      const listAgents = jest.fn().mockResolvedValue({
        aggregations: {
          policies: {
            buckets: {
              'policy-1': {
                doc_count: 5,
                unprivileged: { doc_count: 2 },
                fips: { doc_count: 1 },
                versions: {
                  buckets: [
                    { key: '8.0.0', doc_count: 3 },
                    { key: '8.1.0', doc_count: 2 },
                  ],
                },
              },
              // policy-2 has no matching agents
              'policy-2': {
                doc_count: 0,
                unprivileged: { doc_count: 0 },
                fips: { doc_count: 0 },
                versions: { buckets: [] },
              },
            },
          },
          active_policies: {
            buckets: {
              'policy-1': { versions: { buckets: [{ key: '8.1.0', doc_count: 2 }] } },
              'policy-2': { versions: { buckets: [] } },
            },
          },
        },
      });
      const { agentClient } = makeAgentClient(listAgents);

      const agentPolicies = [
        { id: 'policy-1', inactivity_timeout: 3600 },
        { id: 'policy-2' },
      ] as AgentPolicy[];

      await populateAssignedAgentsCount(agentClient, agentPolicies);

      // Only a single agents query is issued regardless of the number of policies
      expect(listAgents).toHaveBeenCalledTimes(1);
      const listAgentsArgs = listAgents.mock.calls[0][0];
      expect(listAgentsArgs.perPage).toBe(0);
      // One filter bucket per policy
      expect(Object.keys(listAgentsArgs.aggregations.policies.filters.filters)).toEqual([
        'policy-1',
        'policy-2',
      ]);
      // Active agents per version count the agents agent version conditions apply to, with the
      // same rules as Fleet's check, including each policy's inactivity timeout
      const activeFilters = listAgentsArgs.aggregations.active_policies.filters.filters;
      expect(activeFilters['policy-1'].bool.must_not).toEqual(
        buildAgentVersionConditionAgentsFilter(3600).must_not
      );
      expect(activeFilters['policy-2'].bool.must_not).toEqual(
        buildAgentVersionConditionAgentsFilter().must_not
      );

      expect(agentPolicies[0]).toEqual(
        expect.objectContaining({
          agents: 5,
          unprivileged_agents: 2,
          fips_agents: 1,
          agents_per_version: [
            { version: '8.0.0', count: 3 },
            { version: '8.1.0', count: 2 },
          ],
          active_agents_per_version: [{ version: '8.1.0', count: 2 }],
        })
      );
      expect(agentPolicies[1]).toEqual(
        expect.objectContaining({
          agents: 0,
          unprivileged_agents: 0,
          fips_agents: 0,
          agents_per_version: [],
          active_agents_per_version: [],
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
          fips_agents: 0,
          agents_per_version: [],
        })
      );
    });
  });
});
