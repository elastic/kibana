/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import * as AgentService from '../agents';
import { appContextService } from '../app_context';

import { reassignAgentsToVersionSpecificPolicies } from './reassign_agents_to_version_specific_policies_task';
import { getPatchVariantVersionsForMinors } from '../../../common/services/otel_component_versions';

jest.mock('../agents');
jest.mock('../../../common/services/otel_component_versions', () => ({
  ...jest.requireActual('../../../common/services/otel_component_versions'),
  getPatchVariantVersionsForMinors: jest.fn().mockReturnValue([]),
}));
jest.mock('../app_context', () => ({
  appContextService: {
    getLogger: jest.fn().mockReturnValue({
      debug: jest.fn(),
      warn: jest.fn(),
    }),
    getInternalUserESClient: jest.fn(),
    getInternalUserSOClientWithoutSpaceExtension: jest.fn(),
  },
}));

describe('ReassignAgentsToVersionSpecificPoliciesTask', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should do nothing if there are no agents to reassign', async () => {
    jest.mocked(AgentService.getAgentsByKuery).mockResolvedValueOnce({
      total: 0,
      agents: [],
      page: 1,
      perPage: 20,
    });
    await reassignAgentsToVersionSpecificPolicies('policy-with-no-agents#8.19');
    expect(AgentService.reassignAgents).not.toHaveBeenCalled();
  });

  it('should reassign agents if found with query', async () => {
    jest.mocked(AgentService.getAgentsByKuery).mockResolvedValueOnce({
      total: 1,
      agents: [],
      page: 1,
      perPage: 20,
    });
    await reassignAgentsToVersionSpecificPolicies('policy-with-agents#9.3');
    expect(AgentService.reassignAgents).toHaveBeenCalledWith(
      undefined,
      undefined,
      {
        kuery:
          '((policy_id:("policy-with-agents" or "policy-with-agents#sentinel") AND agent.version:9.3.*) OR ((policy_id:policy-with-agents#* and not policy_id:"policy-with-agents#sentinel") AND agent.version:9.3.* AND upgraded_at:*)) AND not type:OPAMP',
        showInactive: false,
        spaceId: '*',
        _internalCrossSpace: true,
      },
      'policy-with-agents#9.3'
    );
  });

  describe('minor with patch variants', () => {
    beforeEach(() => {
      jest.mocked(getPatchVariantVersionsForMinors).mockReturnValue(['9.4.6']);
      jest
        .mocked(AgentService.getAgentsByKuery)
        .mockImplementation(async (_esClient, _soClient, { aggregations }) => ({
          total: 1,
          agents: [],
          page: 1,
          perPage: 0,
          ...(aggregations
            ? {
                aggregations: {
                  agent_versions: {
                    buckets: [{ key: '9.4.2' }, { key: '9.4.6' }, { key: '9.4.8' }],
                  },
                } as any,
              }
            : {}),
        }));
    });
    afterEach(() => {
      jest.mocked(getPatchVariantVersionsForMinors).mockReturnValue([]);
    });

    it.each([
      ['policy-with-agents#9.4.6', '("9.4.6" or "9.4.8")'],
      ['policy-with-agents#9.4', '("9.4.2")'],
    ])('only reassigns the agents of %s', async (variantPolicyId, agentVersions) => {
      await reassignAgentsToVersionSpecificPolicies(variantPolicyId);
      expect(AgentService.getAgentsByKuery).toHaveBeenNthCalledWith(
        1,
        undefined,
        undefined,
        expect.objectContaining({
          kuery:
            '((policy_id:("policy-with-agents" or "policy-with-agents#sentinel") AND agent.version:9.4.*) OR ((policy_id:policy-with-agents#* and not policy_id:"policy-with-agents#sentinel") AND agent.version:9.4.* AND upgraded_at:*)) AND not type:OPAMP',
        })
      );
      expect(AgentService.reassignAgents).toHaveBeenCalledWith(
        undefined,
        undefined,
        {
          kuery: `((policy_id:("policy-with-agents" or "policy-with-agents#sentinel") AND agent.version:${agentVersions}) OR ((policy_id:policy-with-agents#* and not policy_id:"policy-with-agents#sentinel") AND agent.version:${agentVersions} AND upgraded_at:*)) AND not type:OPAMP`,
          showInactive: false,
          spaceId: '*',
          _internalCrossSpace: true,
        },
        variantPolicyId
      );
    });

    it('warns and reassigns the agents of the versions read when there are more versions', async () => {
      jest
        .mocked(AgentService.getAgentsByKuery)
        .mockImplementation(async (_esClient, _soClient, { aggregations }) => ({
          total: 1,
          agents: [],
          page: 1,
          perPage: 0,
          ...(aggregations
            ? {
                aggregations: {
                  agent_versions: { buckets: [{ key: '9.4.6' }], sum_other_doc_count: 5 },
                } as any,
              }
            : {}),
        }));
      await reassignAgentsToVersionSpecificPolicies('policy-with-agents#9.4.6');
      expect(appContextService.getLogger().warn).toHaveBeenCalledWith(
        expect.stringContaining('More than 200 distinct agent versions')
      );
      expect(AgentService.reassignAgents).toHaveBeenCalled();
    });

    it('does nothing when no agent maps to the variant', async () => {
      await reassignAgentsToVersionSpecificPolicies('policy-with-agents#9.4.10');
      expect(AgentService.reassignAgents).not.toHaveBeenCalled();
    });
  });
});
