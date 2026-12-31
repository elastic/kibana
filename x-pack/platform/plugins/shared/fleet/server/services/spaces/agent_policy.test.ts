/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createAppContextStartContractMock } from '../../mocks';
import { agentPolicyService } from '../agent_policy';
import { getAgentsByKuery } from '../agents';
import { appContextService } from '../app_context';
import { packagePolicyService } from '../package_policy';
import { syncPrevRevisionSpaces } from '../package_policies/prev_revision';

import { buildPolicyBaseIdWithFallbackKuery } from '../../../common/services/version_specific_policies_utils';

import { updateAgentPolicySpaces } from './agent_policy';
import { isSpaceAwarenessEnabled } from './helpers';
import { validatePackagePoliciesUniqueNameAcrossSpaces } from './policy_namespaces';

jest.mock('./policy_namespaces');
jest.mock('./helpers');
jest.mock('../agent_policy');
jest.mock('../package_policy');
jest.mock('../agents');
jest.mock('../package_policies/prev_revision');

const mockValidatePackagePoliciesUniqueNameAcrossSpaces =
  validatePackagePoliciesUniqueNameAcrossSpaces as jest.Mocked<
    typeof validatePackagePoliciesUniqueNameAcrossSpaces
  >;
describe('updateAgentPolicySpaces', () => {
  beforeEach(() => {
    jest.mocked(isSpaceAwarenessEnabled).mockResolvedValue(true);
    jest.mocked(agentPolicyService.get).mockResolvedValue({
      id: 'policy1',
      space_ids: ['default'],
    } as any);
    jest.mocked(packagePolicyService.findAllForAgentPolicy).mockResolvedValue([
      {
        id: 'package-policy-1',
        policy_ids: ['policy1'],
      },
      {
        id: 'package-policy-2',
        policy_ids: ['policy1'],
      },
    ] as any);
    appContextService.start(createAppContextStartContractMock());

    jest
      .mocked(appContextService.getInternalUserSOClientWithoutSpaceExtension())
      .updateObjectsSpaces.mockResolvedValue({ objects: [] });

    jest
      .mocked(appContextService.getInternalUserSOClientWithoutSpaceExtension())
      .find.mockResolvedValue({
        total: 1,
        page: 1,
        per_page: 100,
        saved_objects: [
          {
            id: 'token1',
            attributes: {
              namespaces: ['default'],
            },
          } as any,
        ],
      });

    jest.mocked(getAgentsByKuery).mockResolvedValue({
      agents: [],
    } as any);
    jest.mocked(syncPrevRevisionSpaces).mockResolvedValue();
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('does nothings if agent policy is already in correct space', async () => {
    const agentPolicy = {
      id: 'policy1',
      name: 'Policy 1',
      space_ids: ['default'],
    };

    await updateAgentPolicySpaces({
      agentPolicy,
      currentSpaceId: 'default',
      authorizedSpaces: ['default'],
    });
    expect(
      appContextService.getInternalUserSOClientWithoutSpaceExtension().updateObjectsSpaces
    ).not.toHaveBeenCalled();
  });

  it('does nothing if feature flag is not enabled', async () => {
    jest.mocked(isSpaceAwarenessEnabled).mockResolvedValue(false);
    const agentPolicy = {
      id: 'policy1',
      name: 'Policy 1',
      space_ids: ['default'],
    };

    await updateAgentPolicySpaces({
      agentPolicy,
      currentSpaceId: 'default',
      authorizedSpaces: ['test', 'default'],
    });

    expect(
      appContextService.getInternalUserSOClientWithoutSpaceExtension().updateObjectsSpaces
    ).not.toHaveBeenCalled();
  });

  it('allow to change spaces', async () => {
    const agentPolicy = {
      id: 'policy1',
      name: 'Policy 1',
      space_ids: ['test'],
    };

    await updateAgentPolicySpaces({
      agentPolicy,
      currentSpaceId: 'default',
      authorizedSpaces: ['test', 'default'],
    });

    expect(
      appContextService.getInternalUserSOClientWithoutSpaceExtension().updateObjectsSpaces
    ).toHaveBeenCalledWith(
      [
        { id: 'policy1', type: 'fleet-agent-policies' },
        { id: 'package-policy-1', type: 'fleet-package-policies' },
        { id: 'package-policy-2', type: 'fleet-package-policies' },
      ],
      ['test'],
      ['default'],
      { namespace: 'default', refresh: 'wait_for' }
    );

    expect(syncPrevRevisionSpaces).toHaveBeenCalledWith(['package-policy-1', 'package-policy-2']);

    expect(
      jest.mocked(appContextService.getInternalUserSOClientWithoutSpaceExtension()).bulkUpdate
    ).toHaveBeenCalledWith([
      {
        id: 'token1',
        type: 'fleet-uninstall-tokens',
        attributes: {
          namespaces: ['test'],
        },
      },
    ]);
  });

  it('does not fail the space change when the previous revisions spaces cannot be updated', async () => {
    jest.mocked(syncPrevRevisionSpaces).mockRejectedValue(new Error('boom'));

    await expect(
      updateAgentPolicySpaces({
        agentPolicy: { id: 'policy1', name: 'Policy 1', space_ids: ['test'] },
        currentSpaceId: 'default',
        authorizedSpaces: ['test', 'default'],
      })
    ).resolves.toBeUndefined();

    expect(
      jest.mocked(appContextService.getInternalUserSOClientWithoutSpaceExtension()).bulkUpdate
    ).toHaveBeenCalled();
  });

  it('moves the agents of the policy by their base policy id, so agents on #sentinel are moved too', async () => {
    await updateAgentPolicySpaces({
      agentPolicy: { id: 'policy1', name: 'Policy 1', space_ids: ['test'] },
      currentSpaceId: 'default',
      authorizedSpaces: ['test', 'default'],
    });

    expect(getAgentsByKuery).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ kuery: buildPolicyBaseIdWithFallbackKuery('policy1') })
    );
  });

  it('throw when trying to change space to a policy with reusable package policies', async () => {
    jest.mocked(packagePolicyService.findAllForAgentPolicy).mockResolvedValue([
      {
        id: 'package-policy-1',
        policy_ids: ['policy1'],
      },
      {
        id: 'package-policy-2',
        policy_ids: ['policy1', 'policy2'],
      },
    ] as any);

    const agentPolicy = {
      id: 'policy1',
      name: 'Policy 1',
      space_ids: ['test'],
    };

    await expect(
      updateAgentPolicySpaces({
        agentPolicy,
        currentSpaceId: 'default',
        authorizedSpaces: ['test', 'default'],
      })
    ).rejects.toThrow(
      /Agent policies using reusable integration policies cannot be moved to a different space./
    );
  });

  describe('with Synthetics package policies', () => {
    beforeEach(() => {
      jest.mocked(packagePolicyService.findAllForAgentPolicy).mockResolvedValue([
        {
          id: 'synthetics-package-policy',
          policy_ids: ['policy1'],
          package: { name: 'synthetics' },
        },
      ] as any);
    });

    it('throws when moving the policy to a different space', async () => {
      await expect(
        updateAgentPolicySpaces({
          agentPolicy: { id: 'policy1', name: 'Policy 1', space_ids: ['test'] },
          currentSpaceId: 'default',
          authorizedSpaces: ['test', 'default'],
        })
      ).rejects.toThrow(
        /Agent policies used by Synthetics private locations cannot be moved to a different space./
      );
      expect(
        appContextService.getInternalUserSOClientWithoutSpaceExtension().updateObjectsSpaces
      ).not.toHaveBeenCalled();
    });

    it('allows moving the policy with force', async () => {
      await updateAgentPolicySpaces({
        agentPolicy: { id: 'policy1', name: 'Policy 1', space_ids: ['test'] },
        currentSpaceId: 'default',
        authorizedSpaces: ['test', 'default'],
        options: { force: true },
      });

      expect(
        appContextService.getInternalUserSOClientWithoutSpaceExtension().updateObjectsSpaces
      ).toHaveBeenCalledWith(
        [
          { id: 'policy1', type: 'fleet-agent-policies' },
          { id: 'synthetics-package-policy', type: 'fleet-package-policies' },
        ],
        ['test'],
        ['default'],
        { namespace: 'default', refresh: 'wait_for' }
      );
    });

    it('allows adding a space without removing the existing one', async () => {
      await updateAgentPolicySpaces({
        agentPolicy: { id: 'policy1', name: 'Policy 1', space_ids: ['default', 'test'] },
        currentSpaceId: 'default',
        authorizedSpaces: ['test', 'default'],
      });

      expect(
        appContextService.getInternalUserSOClientWithoutSpaceExtension().updateObjectsSpaces
      ).toHaveBeenCalledWith(
        [
          { id: 'policy1', type: 'fleet-agent-policies' },
          { id: 'synthetics-package-policy', type: 'fleet-package-policies' },
        ],
        ['test'],
        [],
        { namespace: 'default', refresh: 'wait_for' }
      );
    });
  });

  it('throw when trying to change a managed policies space', async () => {
    jest.mocked(agentPolicyService.get).mockResolvedValue({
      id: 'policy1',
      space_ids: ['default'],
      is_managed: true,
    } as any);
    jest.mocked(packagePolicyService.findAllForAgentPolicy).mockResolvedValue([] as any);

    const agentPolicy = {
      id: 'policy1',
      name: 'Policy 1',
      space_ids: ['test'],
    };

    await expect(
      updateAgentPolicySpaces({
        agentPolicy,
        currentSpaceId: 'default',
        authorizedSpaces: ['test', 'default'],
      })
    ).rejects.toThrow(/Cannot update hosted agent policy policy1 space/);
  });

  it('throw when trying to add a space with missing permissions', async () => {
    const agentPolicy = {
      id: 'policy1',
      name: 'Policy 1',
      space_ids: ['default', 'test'],
    };

    await expect(
      updateAgentPolicySpaces({
        agentPolicy,
        currentSpaceId: 'default',
        authorizedSpaces: ['default'],
      })
    ).rejects.toThrow(/Not enough permissions to create policies in space test/);
  });

  it('throw when trying to remove a space with missing permissions', async () => {
    const agentPolicy = {
      id: 'policy1',
      name: 'Policy 1',
      space_ids: ['test'],
    };

    await expect(
      updateAgentPolicySpaces({
        agentPolicy,
        currentSpaceId: 'default',
        authorizedSpaces: ['test'],
      })
    ).rejects.toThrow(/Not enough permissions to remove policies from space default/);
  });

  it('throw when policy name already exists on another space', async () => {
    jest
      .mocked(mockValidatePackagePoliciesUniqueNameAcrossSpaces)
      .mockRejectedValueOnce(new Error('Name already exists'));

    const agentPolicy = {
      id: 'policy1',
      name: 'Policy 1',
      space_ids: ['test'],
    };

    await expect(
      updateAgentPolicySpaces({
        agentPolicy,
        currentSpaceId: 'default',
        authorizedSpaces: ['default', 'test'],
      })
    ).rejects.toThrow(/Name already exists/);
  });
});
