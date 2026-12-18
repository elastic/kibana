/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentPolicy, NewPackagePolicy, PackageInfo, PackagePolicy } from '../../../../types';
import {
  sendBulkInstallPackages,
  sendCreateAgentPolicy,
  sendCreatePackagePolicyForRq,
} from '../../../../hooks';
import { sendCreateAgentlessPolicy } from '../../../../../../hooks/use_request/agentless_policy';

import {
  createPackagePolicy,
  CreatePackagePolicyError,
  getPostSaveFormState,
} from './create_package_policy';
import type { CreatePackagePolicyResult } from './create_package_policy';
import { prepareInputPackagePolicyDataset } from './prepare_input_pkg_policy_dataset';

jest.mock('../../../../hooks', () => ({
  ...jest.requireActual('../../../../hooks'),
  sendBulkInstallPackages: jest.fn(),
  sendCreateAgentPolicy: jest.fn(),
  sendCreatePackagePolicyForRq: jest.fn(),
}));

jest.mock('../../../../../../hooks/use_request/agentless_policy', () => ({
  sendCreateAgentlessPolicy: jest.fn(),
}));

jest.mock('./prepare_input_pkg_policy_dataset', () => ({
  prepareInputPackagePolicyDataset: jest.fn(),
}));

const packageInfo = { name: 'nginx', version: '2.3.1', type: 'integration' } as PackageInfo;

const packagePolicy: NewPackagePolicy = {
  name: 'nginx-1',
  description: '',
  namespace: 'default',
  policy_id: 'existing-policy',
  policy_ids: ['existing-policy'],
  enabled: true,
  inputs: [],
  package: { name: 'nginx', title: 'Nginx', version: '2.3.1' },
};

const savedPackagePolicy = (policyIds: string[]) =>
  ({ ...packagePolicy, id: 'package-policy-1', policy_ids: policyIds }) as PackagePolicy;

const newAgentPolicy = {
  agentPolicy: { name: 'Agent policy 1', namespace: 'default' },
  withSysMonitoring: true,
};

describe('createPackagePolicy', () => {
  beforeEach(() => {
    jest
      .mocked(prepareInputPackagePolicyDataset)
      .mockImplementation((policy) => ({ policy, forceCreateNeeded: false }));
    jest.mocked(sendBulkInstallPackages).mockResolvedValue({} as any);
    jest
      .mocked(sendCreateAgentPolicy)
      .mockResolvedValue({ data: { item: { id: 'new-policy' } as AgentPolicy }, error: null });
    jest
      .mocked(sendCreatePackagePolicyForRq)
      .mockImplementation(async (body) => ({ item: savedPackagePolicy(body.policy_ids!) }) as any);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('adds the package policy to the selected agent policies', async () => {
    const result = await createPackagePolicy({ packagePolicy, packageInfo });

    expect(sendCreateAgentPolicy).not.toHaveBeenCalled();
    expect(sendCreatePackagePolicyForRq).toHaveBeenCalledWith(
      expect.objectContaining({ policy_ids: ['existing-policy'], force: false }),
      undefined
    );
    expect(result).toEqual({
      savedPolicy: { type: 'packagePolicy', policy: savedPackagePolicy(['existing-policy']) },
      createdAgentPolicy: undefined,
      isAgentless: false,
      cloudSetup: undefined,
    });
  });

  it('creates a new agent policy with system monitoring first, and adds the package policy to it', async () => {
    const onAgentPolicyCreated = jest.fn();

    const result = await createPackagePolicy({
      packagePolicy,
      packageInfo,
      newAgentPolicy,
      onAgentPolicyCreated,
    });

    expect(sendBulkInstallPackages).toHaveBeenCalledWith([
      { name: 'nginx', version: '2.3.1' },
      'system',
    ]);
    expect(sendCreateAgentPolicy).toHaveBeenCalledWith(newAgentPolicy.agentPolicy, {
      withSysMonitoring: true,
    });
    expect(onAgentPolicyCreated).toHaveBeenCalledWith({ id: 'new-policy' });
    expect(sendCreatePackagePolicyForRq).toHaveBeenCalledWith(
      expect.objectContaining({ policy_ids: ['new-policy'] }),
      undefined
    );
    expect(result.createdAgentPolicy).toEqual({ id: 'new-policy' });
    expect(result.isAgentless).toBe(false);
  });

  it('passes the form options to the create request', async () => {
    await createPackagePolicy({
      packagePolicy,
      packageInfo,
      force: true,
      createDatasetTemplates: false,
      acknowledgeAgentVersionIncompatibility: true,
    });

    expect(sendCreatePackagePolicyForRq).toHaveBeenCalledWith(
      expect.objectContaining({
        force: true,
        create_dataset_templates: false,
        acknowledge_agent_version_incompatibility: true,
      }),
      undefined
    );
  });

  it('creates an agentless policy through the agentless API, forcing the install', async () => {
    jest.mocked(sendCreateAgentlessPolicy).mockResolvedValue({
      item: { id: 'agentless-1', name: 'nginx-1', package: packagePolicy.package },
    } as any);

    const result = await createPackagePolicy({
      packagePolicy: { ...packagePolicy, supports_agentless: true, policy_ids: [] },
      packageInfo,
      newAgentPolicy: {
        ...newAgentPolicy,
        agentPolicy: { ...newAgentPolicy.agentPolicy, supports_agentless: true },
      },
      isAgentlessPackage: true,
    });

    // The agentless API creates its own agent policy
    expect(sendCreateAgentPolicy).not.toHaveBeenCalled();
    expect(sendCreatePackagePolicyForRq).not.toHaveBeenCalled();
    expect(prepareInputPackagePolicyDataset).toHaveBeenCalledWith(
      expect.objectContaining({ force: true })
    );
    expect(sendCreateAgentlessPolicy).toHaveBeenCalled();
    expect(result.savedPolicy.type).toBe('agentless');
    expect(result.isAgentless).toBe(true);
    expect(result.cloudSetup).toBeUndefined();
  });

  it('forces the create when an input package needs it', async () => {
    jest
      .mocked(prepareInputPackagePolicyDataset)
      .mockImplementation((policy) => ({ policy, forceCreateNeeded: true }));

    await createPackagePolicy({
      packagePolicy,
      packageInfo: { ...packageInfo, type: 'input' },
    });

    expect(sendCreatePackagePolicyForRq).toHaveBeenCalledWith(
      expect.objectContaining({ force: true }),
      undefined
    );
  });

  it('does not create an agent policy again when retrying with one created earlier', async () => {
    const createdAgentPolicy = { id: 'created-earlier' } as AgentPolicy;

    const result = await createPackagePolicy({
      packagePolicy,
      packageInfo,
      newAgentPolicy,
      createdAgentPolicy,
      force: true,
    });

    expect(sendCreateAgentPolicy).not.toHaveBeenCalled();
    expect(sendCreatePackagePolicyForRq).toHaveBeenCalledWith(
      expect.objectContaining({ policy_ids: ['created-earlier'], force: true }),
      undefined
    );
    expect(result.createdAgentPolicy).toBe(createdAgentPolicy);
  });

  it('throws agentPolicyCreateFailed and saves nothing when the agent policy cannot be created', async () => {
    const apiError = new Error('agent policy name already exists');
    jest.mocked(sendCreateAgentPolicy).mockResolvedValue({ data: null, error: apiError } as any);

    const error = await createPackagePolicy({ packagePolicy, packageInfo, newAgentPolicy }).catch(
      (e) => e
    );

    expect(error).toBeInstanceOf(CreatePackagePolicyError);
    expect(error.reason).toBe('agentPolicyCreateFailed');
    expect(error.cause).toBe(apiError);
    expect(sendCreatePackagePolicyForRq).not.toHaveBeenCalled();
  });

  it('throws unverifiedPackage with the created agent policy, so the retry can reuse it', async () => {
    const apiError = { message: 'not verified', attributes: { type: 'verification_failed' } };
    jest.mocked(sendCreatePackagePolicyForRq).mockRejectedValue(apiError);

    const error = await createPackagePolicy({ packagePolicy, packageInfo, newAgentPolicy }).catch(
      (e) => e
    );

    expect(error).toBeInstanceOf(CreatePackagePolicyError);
    expect(error.reason).toBe('unverifiedPackage');
    expect(error.cause).toBe(apiError);
    expect(error.createdAgentPolicy).toEqual({ id: 'new-policy' });
  });

  it('throws agentVersionIncompatible with the agent version block', async () => {
    const agentVersionBlock = { incompatible_agents: 2 };
    jest.mocked(sendCreatePackagePolicyForRq).mockRejectedValue({
      message: 'incompatible agents',
      attributes: { type: 'agent_version_incompatible', agent_version_block: agentVersionBlock },
    });

    const error = await createPackagePolicy({ packagePolicy, packageInfo }).catch((e) => e);

    expect(error.reason).toBe('agentVersionIncompatible');
    expect(error.agentVersionBlock).toBe(agentVersionBlock);
  });

  it('throws packagePolicyCreateFailed for other save errors', async () => {
    jest.mocked(sendCreatePackagePolicyForRq).mockRejectedValue(new Error('boom'));

    const error = await createPackagePolicy({ packagePolicy, packageInfo }).catch((e) => e);

    expect(error.reason).toBe('packagePolicyCreateFailed');
    expect(error.message).toBe('boom');
  });
});

describe('getPostSaveFormState', () => {
  const result = (
    overrides: Partial<CreatePackagePolicyResult> = {}
  ): CreatePackagePolicyResult => ({
    savedPolicy: { type: 'packagePolicy', policy: savedPackagePolicy(['existing-policy']) },
    isAgentless: false,
    ...overrides,
  });

  it('prompts to enroll agents in a newly created agent policy', () => {
    expect(
      getPostSaveFormState({
        result: result({ createdAgentPolicy: { id: 'new-policy' } as AgentPolicy }),
        agentCount: 0,
        hasSelectedAgentPolicies: false,
        hasFleetAddAgentsPrivileges: true,
      })
    ).toEqual({ formState: 'SUBMITTED_NO_AGENTS', promptForAgentEnrollment: true });
  });

  it('prompts with the cloud setup when the policy has one', () => {
    expect(
      getPostSaveFormState({
        result: result({ cloudSetup: 'cloud_formation' }),
        agentCount: 0,
        hasSelectedAgentPolicies: true,
        hasFleetAddAgentsPrivileges: true,
      })
    ).toEqual({ formState: 'SUBMITTED_CLOUD_FORMATION', promptForAgentEnrollment: true });
  });

  it('does not prompt when the selected agent policies already have agents', () => {
    expect(
      getPostSaveFormState({
        result: result(),
        agentCount: 3,
        hasSelectedAgentPolicies: true,
        hasFleetAddAgentsPrivileges: true,
      })
    ).toEqual({ formState: 'SUBMITTED', promptForAgentEnrollment: false });
  });

  it('shows nothing for agentless policies or without the privilege to add agents', () => {
    expect(
      getPostSaveFormState({
        result: result({ isAgentless: true }),
        agentCount: 0,
        hasSelectedAgentPolicies: true,
        hasFleetAddAgentsPrivileges: true,
      })
    ).toEqual({ promptForAgentEnrollment: false });
    expect(
      getPostSaveFormState({
        result: result({ createdAgentPolicy: { id: 'new-policy' } as AgentPolicy }),
        agentCount: 0,
        hasSelectedAgentPolicies: false,
        hasFleetAddAgentsPrivileges: false,
      })
    ).toEqual({ promptForAgentEnrollment: false });
  });
});
