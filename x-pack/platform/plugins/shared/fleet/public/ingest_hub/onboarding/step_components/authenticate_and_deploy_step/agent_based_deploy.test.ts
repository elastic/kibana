/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RegistryVarsEntry } from '../../../../../common/types/models/epm';

// Bare factory (not requireActual) — the Fleet barrel is heavy and we only need these senders.
jest.mock('../../../../hooks/use_request/agent_policy', () => ({
  ...jest.requireActual('../../../../hooks/use_request/agent_policy'),
  sendCreateAgentPolicyWithPackagePolicies: jest.fn(),
  sendGetAgentPolicies: jest.fn(),
}));
jest.mock('../../../../hooks/use_request/package_policy', () => ({
  ...jest.requireActual('../../../../hooks/use_request/package_policy'),
  sendCreatePackagePolicyForRq: jest.fn(),
}));
jest.mock('../../../../hooks/use_request/epm', () => ({
  ...jest.requireActual('../../../../hooks/use_request/epm'),
  sendGetPackageInfoByKeyForRq: jest.fn(),
}));
jest.mock('../../../../services/increment_policy_name', () => ({
  ...jest.requireActual('../../../../services/increment_policy_name'),
  incrementPolicyName: jest.requireActual('../../../../services/increment_policy_name')
    .incrementPolicyName,
}));

import {
  sendCreateAgentPolicyWithPackagePolicies,
  sendGetAgentPolicies,
} from '../../../../hooks/use_request/agent_policy';
import { sendCreatePackagePolicyForRq as sendCreatePackagePolicy } from '../../../../hooks/use_request/package_policy';
import { sendGetPackageInfoByKeyForRq } from '../../../../hooks/use_request/epm';
import {
  buildAgentBasedTargets,
  deployNewAgentPolicy,
  deployToExistingAgentPolicies,
  buildAgentPolicyName,
} from './agent_based_deploy';
import { extractErrorMessage } from './deploy_errors';
import type { AwsServiceMatrixEntry } from '../../aws_service_matrix';
import type { ServiceInstance } from '../service_settings_step/use_service_settings';

const mockSendCreateAgentPolicy = sendCreateAgentPolicyWithPackagePolicies as jest.Mock;
const mockSendCreatePackagePolicy = sendCreatePackagePolicy as jest.Mock;
const mockSendGetPackageInfo = sendGetPackageInfoByKeyForRq as jest.Mock;
const mockSendGetAgentPolicies = sendGetAgentPolicies as jest.Mock;

function makeVarDef(name: string, opts: Partial<RegistryVarsEntry> = {}): RegistryVarsEntry {
  return { name, type: 'text', title: name, ...opts } as RegistryVarsEntry;
}

/** A var the step-2 form prompts for: required AND show_user. */
function makeRequiredUserVar(name: string): RegistryVarsEntry {
  return makeVarDef(name, { required: true, show_user: true });
}

/**
 * GuardDuty-shaped service: one data stream, two inputs. `httpjson` declares two required vars;
 * `aws-s3` declares none. This is the shape that produced the reported failure.
 */
function makeGuardDutyService(): AwsServiceMatrixEntry {
  return {
    id: 'guardduty',
    name: 'AWS GuardDuty',
    packageName: 'aws',
    dataStreams: ['guardduty'],
    inputs: ['aws-s3', 'httpjson'],
    showInUI: true,
    deploymentMethods: [{ method: 'managed_integration', preferred: true }],
    varDefsByInput: {
      httpjson: {
        detector_id: makeRequiredUserVar('detector_id'),
        aws_region: makeRequiredUserVar('aws_region'),
      },
      'aws-s3': {
        bucket_arn: makeVarDef('bucket_arn'),
      },
    },
    varDefsByDataStream: {
      guardduty: {
        inputs: ['aws-s3', 'httpjson'],
        varDefsByInput: {
          httpjson: {
            detector_id: makeRequiredUserVar('detector_id'),
            aws_region: makeRequiredUserVar('aws_region'),
          },
          'aws-s3': {
            bucket_arn: makeVarDef('bucket_arn'),
          },
        },
      },
    },
  } as unknown as AwsServiceMatrixEntry;
}

/** Single-input service with no required vars — always deployable. */
function makeSimpleService(id = 'vpcflow'): AwsServiceMatrixEntry {
  return {
    id,
    name: `AWS ${id}`,
    packageName: 'aws',
    dataStreams: [id],
    inputs: ['aws-s3'],
    showInUI: true,
    deploymentMethods: [{ method: 'managed_integration', preferred: true }],
    varDefsByInput: { 'aws-s3': { bucket_arn: makeVarDef('bucket_arn') } },
    varDefsByDataStream: {
      [id]: {
        inputs: ['aws-s3'],
        varDefsByInput: { 'aws-s3': { bucket_arn: makeVarDef('bucket_arn') } },
      },
    },
  } as unknown as AwsServiceMatrixEntry;
}

function makeInstance(overrides: Partial<ServiceInstance> = {}): ServiceInstance {
  return {
    instanceId: 'vpcflow',
    serviceId: 'vpcflow',
    name: 'AWS vpcflow',
    isDuplicate: false,
    ...overrides,
  };
}

const BASE_OPTS = {
  namespace: 'default',
  globalRegion: 'us-east-1',
  storedServiceVars: {},
  authenticateAndDeployStep: {},
  pkgVersion: '',
};

beforeEach(() => {
  jest.clearAllMocks();
  // sendGetPackageInfoByKeyForRq uses sendRequestForRq — returns unwrapped { item } directly, no envelope.
  mockSendGetPackageInfo.mockResolvedValue({ item: { version: '3.0.0', vars: [] } });
  mockSendCreateAgentPolicy.mockResolvedValue({
    item: { id: 'agent-policy-1', package_policies: [] },
  });
  mockSendCreatePackagePolicy.mockResolvedValue({ item: { id: 'pp-1' } });
  mockSendGetAgentPolicies.mockResolvedValue({ data: { items: [] } });
});

describe('buildAgentBasedTargets', () => {
  it('keeps persisted instances whose service is still selected', () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets(
      [makeInstance()],
      ['vpcflow'],
      new Map([['vpcflow', svc]])
    );
    // One group (one original service)
    expect(groups).toHaveLength(1);
    expect(groups[0].instanceIds).toEqual(['vpcflow']);
  });

  it('splits originals of the same package into one group per namespace', () => {
    const vpc = makeSimpleService('vpcflow');
    const s3 = makeSimpleService('s3');
    const groups = buildAgentBasedTargets(
      [makeInstance(), makeInstance({ instanceId: 's3', serviceId: 's3', name: 'AWS s3' })],
      ['vpcflow', 's3'],
      new Map([
        ['vpcflow', vpc],
        ['s3', s3],
      ]),
      {
        vpcflow: { enabledDataStreams: ['vpcflow'], varsByDataStream: {}, namespace: 'prod' },
        s3: { enabledDataStreams: ['s3'], varsByDataStream: {}, namespace: 'staging' },
      }
    );
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.namespace).sort()).toEqual(['prod', 'staging']);
    expect(groups.map((g) => g.groupId).sort()).toEqual(['aws__prod', 'aws__staging']);
  });

  it('keeps originals of the same package and namespace in a single group', () => {
    const vpc = makeSimpleService('vpcflow');
    const s3 = makeSimpleService('s3');
    const groups = buildAgentBasedTargets(
      [makeInstance(), makeInstance({ instanceId: 's3', serviceId: 's3', name: 'AWS s3' })],
      ['vpcflow', 's3'],
      new Map([
        ['vpcflow', vpc],
        ['s3', s3],
      ]),
      {
        vpcflow: { enabledDataStreams: ['vpcflow'], varsByDataStream: {}, namespace: 'prod' },
        s3: { enabledDataStreams: ['s3'], varsByDataStream: {}, namespace: 'prod' },
      }
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].groupId).toBe('aws__prod');
    expect(groups[0].instanceIds.sort()).toEqual(['s3', 'vpcflow']);
  });

  it('keeps the package name as groupId when no namespace is set', () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets(
      [makeInstance()],
      ['vpcflow'],
      new Map([['vpcflow', svc]])
    );
    expect(groups[0].groupId).toBe('aws');
    expect(groups[0].namespace).toBe('');
  });

  it('carries a duplicate instance namespace onto its own group', () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets(
      [makeInstance({ instanceId: 'vpcflow__dup-1', name: 'Second', isDuplicate: true })],
      ['vpcflow'],
      new Map([['vpcflow', svc]]),
      {
        'vpcflow__dup-1': {
          enabledDataStreams: ['vpcflow'],
          varsByDataStream: {},
          namespace: 'eu',
        },
      }
    );
    const dup = groups.find((g) => g.isDuplicateGroup);
    expect(dup?.namespace).toBe('eu');
  });

  it("does not give a duplicate the original's namespace when it has none of its own", () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets(
      [
        makeInstance(),
        makeInstance({ instanceId: 'vpcflow__dup-1', name: 'Second', isDuplicate: true }),
      ],
      ['vpcflow'],
      new Map([['vpcflow', svc]]),
      {
        vpcflow: { enabledDataStreams: ['vpcflow'], varsByDataStream: {}, namespace: 'prod' },
        'vpcflow__dup-1': { enabledDataStreams: ['vpcflow'], varsByDataStream: {} },
      }
    );
    const dup = groups.find((g) => g.isDuplicateGroup);
    expect(dup?.namespace).toBe('');
  });

  it('drops persisted instances whose service was deselected in step 1', () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets(
      [makeInstance(), makeInstance({ instanceId: 'guardduty', serviceId: 'guardduty' })],
      ['vpcflow'],
      new Map([['vpcflow', svc]])
    );
    expect(groups.flatMap((g) => g.instanceIds)).toEqual(['vpcflow']);
  });

  it('adds a base instance for a selected service with no persisted instance', () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets([], ['vpcflow'], new Map([['vpcflow', svc]]));
    expect(groups).toHaveLength(1);
    expect(groups[0].instanceIds).toEqual(['vpcflow']);
  });

  it('keeps duplicates as separate groups from their original', () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets(
      [
        makeInstance(),
        makeInstance({ instanceId: 'vpcflow__dup-1', name: 'Second bucket', isDuplicate: true }),
      ],
      ['vpcflow'],
      new Map([['vpcflow', svc]])
    );
    // Original in a bundled group, duplicate in its own group
    expect(groups).toHaveLength(2);
    const allIds = groups.flatMap((g) => g.instanceIds);
    expect(allIds).toContain('vpcflow');
    expect(allIds).toContain('vpcflow__dup-1');
    // The duplicate group is a separate group
    const dupGroup = groups.find((g) => g.isDuplicateGroup);
    expect(dupGroup?.instanceIds).toEqual(['vpcflow__dup-1']);
  });

  it('bundles two originals of the same package into one group', () => {
    const s3Svc = makeSimpleService('s3');
    const vpcSvc = makeSimpleService('vpcflow');
    // Both have packageName: 'aws'
    const groups = buildAgentBasedTargets(
      [
        makeInstance({ instanceId: 's3', serviceId: 's3' }),
        makeInstance({ instanceId: 'vpcflow', serviceId: 'vpcflow' }),
      ],
      ['s3', 'vpcflow'],
      new Map([
        ['s3', s3Svc],
        ['vpcflow', vpcSvc],
      ])
    );
    // Both services share the 'aws' package → one bundled group
    expect(groups).toHaveLength(1);
    expect(groups[0].isDuplicateGroup).toBe(false);
    expect(groups[0].instanceIds).toContain('s3');
    expect(groups[0].instanceIds).toContain('vpcflow');
  });
});

describe('buildAgentPolicyName', () => {
  it('returns "Agent policy 1" when no existing policies exist', async () => {
    mockSendGetAgentPolicies.mockResolvedValue({ data: { items: [] } });
    const name = await buildAgentPolicyName();
    expect(name).toBe('Agent policy 1');
  });

  it('increments past the highest existing "Agent policy N" policy', async () => {
    mockSendGetAgentPolicies.mockResolvedValue({
      data: {
        items: [{ name: 'Agent policy 1' }, { name: 'Agent policy 3' }, { name: 'Agent policy 2' }],
      },
    });
    const name = await buildAgentPolicyName();
    expect(name).toBe('Agent policy 4');
  });

  it('falls back to "Agent policy 1" when the fetch fails', async () => {
    mockSendGetAgentPolicies.mockRejectedValue(new Error('Network error'));
    const name = await buildAgentPolicyName();
    expect(name).toBe('Agent policy 1');
  });
});

describe('deployNewAgentPolicy', () => {
  it('sends one request with one package policy per group', async () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets([], ['vpcflow'], new Map([['vpcflow', svc]]));

    await deployNewAgentPolicy(groups, { ...BASE_OPTS, agentPolicyName: 'AWS Agent Policy 1' });

    expect(mockSendCreateAgentPolicy).toHaveBeenCalledTimes(1);
    const body = mockSendCreateAgentPolicy.mock.calls[0][0];
    expect(body.package_policies).toHaveLength(1);
  });

  it('sends the kept secret refs instead of keys when the credentials were not retyped', async () => {
    mockSendGetPackageInfo.mockResolvedValue({
      item: { version: '3.0.0', vars: [{ name: 'access_key_id' }, { name: 'secret_access_key' }] },
    });
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets([], ['vpcflow'], new Map([['vpcflow', svc]]));

    await deployNewAgentPolicy(groups, {
      ...BASE_OPTS,
      authenticateAndDeployStep: {
        existingSecretRefs: new Map([
          ['access_key_id', { isSecretRef: true as const, id: 'ref-akid' }],
          ['secret_access_key', { isSecretRef: true as const, id: 'ref-secret' }],
        ]),
      },
      agentCredentials: { method: 'static_keys', access_key_id: '', secret_access_key: '' },
      agentPolicyName: 'AWS Agent Policy 1',
    });

    expect(mockSendCreateAgentPolicy.mock.calls[0][0].package_policies[0].vars).toEqual({
      default_region: undefined,
      access_key_id: { isSecretRef: true, id: 'ref-akid' },
      secret_access_key: { isSecretRef: true, id: 'ref-secret' },
    });
  });

  it('two services with same package → one package policy (bundled originals)', async () => {
    const s3Svc = makeSimpleService('s3');
    const vpcSvc = makeSimpleService('vpcflow');
    const groups = buildAgentBasedTargets(
      [
        makeInstance({ instanceId: 's3', serviceId: 's3' }),
        makeInstance({ instanceId: 'vpcflow', serviceId: 'vpcflow' }),
      ],
      ['s3', 'vpcflow'],
      new Map([
        ['s3', s3Svc],
        ['vpcflow', vpcSvc],
      ])
    );

    mockSendCreateAgentPolicy.mockImplementation(async (body: any) => {
      const names = body.package_policies.map((pp: any) => pp.name);
      return {
        item: {
          id: 'agent-policy-1',
          package_policies: names.map((name: string, i: number) => ({ id: `pp-${i}`, name })),
        },
      };
    });

    const result = await deployNewAgentPolicy(groups, {
      ...BASE_OPTS,
      agentPolicyName: 'AWS Agent Policy 1',
    });

    const body = mockSendCreateAgentPolicy.mock.calls[0][0];
    // One bundled group → one package policy
    expect(body.package_policies).toHaveLength(1);
    // Both instances map to the same package policy id
    expect(result.packagePolicyIdsByInstance.s3).toBe(result.packagePolicyIdsByInstance.vpcflow);
    expect(result.packagePolicyIdsByInstance.s3).toBeDefined();
  });

  it('names the package policy after the integration name and sets the description', async () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets([], ['vpcflow'], new Map([['vpcflow', svc]]));

    await deployNewAgentPolicy(groups, {
      ...BASE_OPTS,
      integrationName: ' my-aws ',
      description: ' Production AWS ',
      agentPolicyName: 'AWS Agent Policy 1',
    });

    const [packagePolicy] = mockSendCreateAgentPolicy.mock.calls[0][0].package_policies;
    expect(packagePolicy.name).toBe('my-aws');
    expect(packagePolicy.description).toBe('Production AWS');
  });

  it('omits the description when it is blank', async () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets([], ['vpcflow'], new Map([['vpcflow', svc]]));

    await deployNewAgentPolicy(groups, {
      ...BASE_OPTS,
      integrationName: 'my-aws',
      description: '   ',
      agentPolicyName: 'AWS Agent Policy 1',
    });

    const [packagePolicy] = mockSendCreateAgentPolicy.mock.calls[0][0].package_policies;
    expect(packagePolicy).not.toHaveProperty('description');
  });

  it('puts namespace on the agent policy and omits it per package policy', async () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets([], ['vpcflow'], new Map([['vpcflow', svc]]));

    await deployNewAgentPolicy(groups, {
      ...BASE_OPTS,
      namespace: 'custom-ns',
      agentPolicyName: 'AWS Agent Policy 1',
    });

    const body = mockSendCreateAgentPolicy.mock.calls[0][0];
    expect(body.namespace).toBe('custom-ns');
    expect(body.package_policies[0].namespace).toBeUndefined();
  });

  it('sets the instance namespace on the package policy and keeps the agent policy default', async () => {
    const svc = makeSimpleService();
    const storedServiceVars = {
      vpcflow: { enabledDataStreams: ['vpcflow'], varsByDataStream: {}, namespace: 'prod' },
    };
    const groups = buildAgentBasedTargets(
      [],
      ['vpcflow'],
      new Map([['vpcflow', svc]]),
      storedServiceVars
    );

    await deployNewAgentPolicy(groups, {
      ...BASE_OPTS,
      storedServiceVars,
      agentPolicyName: 'AWS Agent Policy 1',
    });

    const body = mockSendCreateAgentPolicy.mock.calls[0][0];
    expect(body.namespace).toBe('default');
    expect(body.package_policies[0].namespace).toBe('prod');
  });

  it.each([
    ['prod.eu', 'prod_eu'],
    ['prod(}', 'prod)^'],
  ])(
    'gives distinct package policy names to namespaces %s and %s, which sanitize to the same string',
    async (vpcNamespace, s3Namespace) => {
      const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1);
      const vpc = makeSimpleService('vpcflow');
      const s3 = makeSimpleService('s3');
      const storedServiceVars = {
        vpcflow: { enabledDataStreams: ['vpcflow'], varsByDataStream: {}, namespace: vpcNamespace },
        s3: { enabledDataStreams: ['s3'], varsByDataStream: {}, namespace: s3Namespace },
      };
      const groups = buildAgentBasedTargets(
        [makeInstance(), makeInstance({ instanceId: 's3', serviceId: 's3', name: 'AWS s3' })],
        ['vpcflow', 's3'],
        new Map([
          ['vpcflow', vpc],
          ['s3', s3],
        ]),
        storedServiceVars
      );

      await deployNewAgentPolicy(groups, {
        ...BASE_OPTS,
        storedServiceVars,
        agentPolicyName: 'AWS Agent Policy 1',
      });

      const names = mockSendCreateAgentPolicy.mock.calls[0][0].package_policies.map(
        (pp: { name: string }) => pp.name
      );
      expect(new Set(names).size).toBe(2);
      nowSpy.mockRestore();
    }
  );

  it('passes sys_monitoring: true when withSysMonitoring is true', async () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets([], ['vpcflow'], new Map([['vpcflow', svc]]));

    await deployNewAgentPolicy(groups, {
      ...BASE_OPTS,
      agentPolicyName: 'AWS Agent Policy 1',
      withSysMonitoring: true,
    });

    expect(mockSendCreateAgentPolicy).toHaveBeenCalledWith(expect.any(Object), {
      sys_monitoring: true,
    });
  });

  it('omits sys_monitoring when withSysMonitoring is false', async () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets([], ['vpcflow'], new Map([['vpcflow', svc]]));

    await deployNewAgentPolicy(groups, {
      ...BASE_OPTS,
      agentPolicyName: 'AWS Agent Policy 1',
      withSysMonitoring: false,
    });

    expect(mockSendCreateAgentPolicy).toHaveBeenCalledWith(expect.any(Object), undefined);
  });

  it('never sends cloud_connector — that is an agentless-only auth mechanism', async () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets([], ['vpcflow'], new Map([['vpcflow', svc]]));

    await deployNewAgentPolicy(groups, {
      ...BASE_OPTS,
      authenticateAndDeployStep: { connectorId: 'connector-1' } as never,
      agentPolicyName: 'AWS Agent Policy 1',
    });

    const serialized = JSON.stringify(mockSendCreateAgentPolicy.mock.calls[0][0]);
    expect(serialized).not.toContain('cloud_connector');
    expect(serialized).not.toContain('connector-1');
  });

  it('maps returned package policy ids back by name, not array index', async () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets(
      [
        makeInstance(),
        makeInstance({ instanceId: 'vpcflow__dup-1', name: 'Second bucket', isDuplicate: true }),
      ],
      ['vpcflow'],
      new Map([['vpcflow', svc]])
    );

    // Capture the names we sent, then reply with them in REVERSED order. Index alignment would
    // swap the two ids; keying by name must not.
    let sentNames: string[] = [];
    mockSendCreateAgentPolicy.mockImplementation(async (body: any) => {
      sentNames = body.package_policies.map((pp: any) => pp.name);
      return {
        item: {
          id: 'agent-policy-1',
          package_policies: [
            { id: 'pp-second', name: sentNames[1] },
            { id: 'pp-first', name: sentNames[0] },
          ],
        },
      };
    });

    const result = await deployNewAgentPolicy(groups, {
      ...BASE_OPTS,
      agentPolicyName: 'AWS Agent Policy 1',
    });

    expect(result.packagePolicyIdsByInstance.vpcflow).toBe('pp-first');
    expect(result.packagePolicyIdsByInstance['vpcflow__dup-1']).toBe('pp-second');
  });

  it('gives duplicate instances distinct bucket_arns in separate documents', async () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets(
      [
        makeInstance(),
        makeInstance({ instanceId: 'vpcflow__dup-1', name: 'Second bucket', isDuplicate: true }),
      ],
      ['vpcflow'],
      new Map([['vpcflow', svc]])
    );

    await deployNewAgentPolicy(groups, {
      ...BASE_OPTS,
      storedServiceVars: {
        vpcflow: {
          enabledDataStreams: ['vpcflow'],
          varsByDataStream: {
            vpcflow: {
              enabledInputs: ['aws-s3'],
              varsByInput: { 'aws-s3': { bucket_arn: 'arn:aws:s3:::bucket-one' } },
            },
          },
        },
        'vpcflow__dup-1': {
          enabledDataStreams: ['vpcflow'],
          varsByDataStream: {
            vpcflow: {
              enabledInputs: ['aws-s3'],
              varsByInput: { 'aws-s3': { bucket_arn: 'arn:aws:s3:::bucket-two' } },
            },
          },
        },
      } as never,
      agentPolicyName: 'AWS Agent Policy 1',
    });

    const body = mockSendCreateAgentPolicy.mock.calls[0][0];
    expect(body.package_policies).toHaveLength(2);
    // Agent-based keeps the manifest's single-value bucket_arn (only the ECF view forces multi).
    const arns = body.package_policies.map(
      (pp: any) => pp.inputs['vpcflow-aws-s3'].streams['aws.vpcflow'].vars.bucket_arn
    );
    expect(arns).toEqual(['arn:aws:s3:::bucket-one', 'arn:aws:s3:::bucket-two']);
    // The point of the test: the two documents carry different ARNs.
    expect(arns[0]).not.toEqual(arns[1]);
  });

  describe('unsatisfied-input pruning', () => {
    // Regression: buildPackageInputs defaults a single-data-stream service to ALL of its inputs,
    // so an input the user never configured in step 2 was emitted with empty vars and Fleet
    // rejected the whole policy with e.g.
    //   inputs.guardduty-httpjson.streams.aws.guardduty.vars.detector_id: ["Detector ID is required"]
    it('drops an input whose required vars are unset', async () => {
      const svc = makeGuardDutyService();
      const groups = buildAgentBasedTargets([], ['guardduty'], new Map([['guardduty', svc]]));

      await deployNewAgentPolicy(groups, {
        ...BASE_OPTS,
        storedServiceVars: {
          guardduty: {
            enabledDataStreams: ['guardduty'],
            varsByDataStream: {
              guardduty: {
                enabledInputs: [],
                varsByInput: { 'aws-s3': { bucket_arn: 'arn:aws:s3:::gd' } },
              },
            },
          },
        } as never,
        agentPolicyName: 'AWS Agent Policy 1',
      });

      const inputs = mockSendCreateAgentPolicy.mock.calls[0][0].package_policies[0].inputs;
      expect(inputs['guardduty-httpjson']).toBeUndefined();
      expect(inputs['guardduty-aws-s3']).toBeDefined();
    });

    it('keeps an input whose required vars are all satisfied', async () => {
      const svc = makeGuardDutyService();
      const groups = buildAgentBasedTargets([], ['guardduty'], new Map([['guardduty', svc]]));

      await deployNewAgentPolicy(groups, {
        ...BASE_OPTS,
        storedServiceVars: {
          guardduty: {
            enabledDataStreams: ['guardduty'],
            varsByDataStream: {
              guardduty: {
                enabledInputs: ['httpjson'],
                varsByInput: {
                  httpjson: { detector_id: 'abc123', aws_region: 'us-east-1' },
                },
              },
            },
          },
        } as never,
        agentPolicyName: 'AWS Agent Policy 1',
      });

      const inputs = mockSendCreateAgentPolicy.mock.calls[0][0].package_policies[0].inputs;
      expect(inputs['guardduty-httpjson']).toBeDefined();
      expect(inputs['guardduty-httpjson'].streams['aws.guardduty'].vars.detector_id).toBe('abc123');
    });

    describe('stream-level var_groups', () => {
      const LOG_GROUP_SOURCE = {
        name: 'log_group_source',
        title: 'Log group',
        required: true,
        options: [
          { name: 'log_group_arn', title: 'Log Group ARN', vars: ['log_group_arn'] },
          {
            name: 'log_group_name',
            title: 'Log Group Name',
            vars: ['log_group_name', 'region_name'],
          },
        ],
      };
      const varDefsByInput = {
        'aws-cloudwatch': {
          log_group_arn: makeVarDef('log_group_arn', { show_user: true }),
          log_group_name: makeVarDef('log_group_name'),
          region_name: makeVarDef('region_name'),
        },
      };
      const optionalConfig = ['log_group_arn', 'log_group_name', 'region_name'];
      const varGroupsByInput = { 'aws-cloudwatch': [LOG_GROUP_SOURCE] };
      const mqService = {
        id: 'amazon_mq',
        name: 'Amazon MQ',
        packageName: 'aws_mq',
        dataStreams: ['activemq_audit_logs'],
        inputs: ['aws-cloudwatch'],
        showInUI: true,
        deploymentMethods: [{ method: 'managed_integration', preferred: true }],
        optionalConfig,
        varDefsByInput,
        varGroupsByInput,
        varDefsByDataStream: {
          activemq_audit_logs: {
            inputs: ['aws-cloudwatch'],
            optionalConfig,
            varDefsByInput,
            varGroupsByInput,
          },
        },
      } as unknown as AwsServiceMatrixEntry;

      const deployMq = async (dsVars: Record<string, unknown>) => {
        const groups = buildAgentBasedTargets(
          [],
          ['amazon_mq'],
          new Map([['amazon_mq', mqService]])
        );
        await deployNewAgentPolicy(groups, {
          ...BASE_OPTS,
          storedServiceVars: {
            amazon_mq: {
              enabledDataStreams: ['activemq_audit_logs'],
              varsByDataStream: { activemq_audit_logs: dsVars },
            },
          } as never,
          agentPolicyName: 'AWS Agent Policy 1',
        });
        return mockSendCreateAgentPolicy.mock.calls[0][0].package_policies[0].inputs;
      };

      it('sends the selection with the stream and drops the vars of the other options', async () => {
        const inputs = await deployMq({
          enabledInputs: ['aws-cloudwatch'],
          varsByInput: {
            'aws-cloudwatch': { log_group_arn: 'arn:aws:logs:x', log_group_name: 'stale-name' },
          },
        });
        const stream = inputs['amazon_mq-aws-cloudwatch'].streams['aws_mq.activemq_audit_logs'];
        expect(stream.var_group_selections).toEqual({ log_group_source: 'log_group_arn' });
        expect(stream.vars.log_group_arn).toBe('arn:aws:logs:x');
        expect(stream.vars).not.toHaveProperty('log_group_name');
        expect(stream.vars).not.toHaveProperty('region_name');
      });

      it("keeps a stream whose stored option is satisfied and fills the option's region", async () => {
        const inputs = await deployMq({
          enabledInputs: ['aws-cloudwatch'],
          varsByInput: { 'aws-cloudwatch': { log_group_name: '/aws/mq' } },
          varGroupSelectionsByInput: { 'aws-cloudwatch': { log_group_source: 'log_group_name' } },
        });
        const stream = inputs['amazon_mq-aws-cloudwatch'].streams['aws_mq.activemq_audit_logs'];
        expect(stream.var_group_selections).toEqual({ log_group_source: 'log_group_name' });
        expect(stream.vars.log_group_name).toBe('/aws/mq');
        expect(stream.vars.region_name).toBe('us-east-1');
        expect(stream.vars).not.toHaveProperty('log_group_arn');
      });

      it('applies each stream its own groups rather than the service-wide union', async () => {
        // A second data stream on the same input declares no group: it must not inherit the
        // first stream's requirement, or an empty-but-valid stream would prune the whole input.
        const twoStreams = {
          ...mqService,
          dataStreams: ['activemq_audit_logs', 'plain_logs'],
          varDefsByDataStream: {
            ...(mqService as unknown as { varDefsByDataStream: object }).varDefsByDataStream,
            plain_logs: { inputs: ['aws-cloudwatch'], optionalConfig, varDefsByInput },
          },
        } as unknown as AwsServiceMatrixEntry;
        const groups = buildAgentBasedTargets(
          [],
          ['amazon_mq'],
          new Map([['amazon_mq', twoStreams]])
        );
        await deployNewAgentPolicy(groups, {
          ...BASE_OPTS,
          storedServiceVars: {
            amazon_mq: {
              enabledDataStreams: ['activemq_audit_logs', 'plain_logs'],
              varsByDataStream: {
                activemq_audit_logs: {
                  enabledInputs: ['aws-cloudwatch'],
                  varsByInput: { 'aws-cloudwatch': { log_group_arn: 'arn:aws:logs:x' } },
                },
                plain_logs: { enabledInputs: ['aws-cloudwatch'], varsByInput: {} },
              },
            },
          } as never,
          agentPolicyName: 'AWS Agent Policy 1',
        });
        const streams =
          mockSendCreateAgentPolicy.mock.calls[0][0].package_policies[0].inputs[
            'amazon_mq-aws-cloudwatch'
          ].streams;
        expect(streams['aws_mq.activemq_audit_logs'].var_group_selections).toEqual({
          log_group_source: 'log_group_arn',
        });
        expect(streams['aws_mq.plain_logs']).toBeDefined();
        expect(streams['aws_mq.plain_logs']).not.toHaveProperty('var_group_selections');
      });

      it('refuses to deploy when the selected option is unsatisfied', async () => {
        // The ARN option is selected by default, so a value typed under another option does not
        // count. With its only input pruned the service has nothing to deploy.
        await expect(
          deployMq({
            enabledInputs: ['aws-cloudwatch'],
            varsByInput: { 'aws-cloudwatch': { log_group_name: 'ignored-under-the-arn-option' } },
          })
        ).rejects.toThrow(
          'No fully configured input for Amazon MQ — missing aws-cloudwatch: log_group_arn.'
        );
        expect(mockSendCreateAgentPolicy).not.toHaveBeenCalled();
      });
    });

    it('treats a whitespace-only required var as unsatisfied', async () => {
      const svc = makeGuardDutyService();
      const groups = buildAgentBasedTargets([], ['guardduty'], new Map([['guardduty', svc]]));

      await deployNewAgentPolicy(groups, {
        ...BASE_OPTS,
        storedServiceVars: {
          guardduty: {
            enabledDataStreams: ['guardduty'],
            varsByDataStream: {
              guardduty: {
                enabledInputs: ['httpjson', 'aws-s3'],
                varsByInput: {
                  httpjson: { detector_id: '   ', aws_region: 'us-east-1' },
                  'aws-s3': { bucket_arn: 'arn:aws:s3:::gd' },
                },
              },
            },
          },
        } as never,
        agentPolicyName: 'AWS Agent Policy 1',
      });

      const inputs = mockSendCreateAgentPolicy.mock.calls[0][0].package_policies[0].inputs;
      expect(inputs['guardduty-httpjson']).toBeUndefined();
    });

    // Regression: the prune bar was stricter than step 2's, so a service step 2 showed as fully
    // configured failed with "No fully configured input for AWS Config". Step 2 only prompts for
    // required vars that are show_user, non-bool, and not region fields (getRequiredTextFields);
    // anything else is advanced/defaulted and must not block the deploy.
    it('keeps an input whose required var is not show_user — step 2 never prompts for it', async () => {
      const svc = makeSimpleService('config');
      (svc as any).varDefsByInput['aws-s3'].advanced_thing = makeVarDef('advanced_thing', {
        required: true,
        show_user: false,
      });
      (svc as any).varDefsByDataStream.config.varDefsByInput['aws-s3'].advanced_thing = makeVarDef(
        'advanced_thing',
        { required: true, show_user: false }
      );
      const groups = buildAgentBasedTargets([], ['config'], new Map([['config', svc]]));

      await deployNewAgentPolicy(groups, { ...BASE_OPTS, agentPolicyName: 'AWS Agent Policy 1' });

      const inputs = mockSendCreateAgentPolicy.mock.calls[0][0].package_policies[0].inputs;
      expect(inputs['config-aws-s3']).toBeDefined();
    });

    it('keeps an input whose only required var is a region field', async () => {
      // Region comes from step 2's global picker, not a per-input field, and buildStreamVars
      // backfills it — so a required aws_region must never block the deploy.
      const svc = makeSimpleService('config');
      (svc as any).varDefsByInput['aws-s3'].aws_region = makeRequiredUserVar('aws_region');
      (svc as any).varDefsByDataStream.config.varDefsByInput['aws-s3'].aws_region =
        makeRequiredUserVar('aws_region');
      const groups = buildAgentBasedTargets([], ['config'], new Map([['config', svc]]));

      await deployNewAgentPolicy(groups, { ...BASE_OPTS, agentPolicyName: 'AWS Agent Policy 1' });

      const inputs = mockSendCreateAgentPolicy.mock.calls[0][0].package_policies[0].inputs;
      expect(inputs['config-aws-s3']).toBeDefined();
    });

    it('keeps an input whose only required var is a bool', async () => {
      const svc = makeSimpleService('config');
      const boolVar = makeVarDef('enable_thing', {
        required: true,
        show_user: true,
        type: 'bool',
      });
      (svc as any).varDefsByInput['aws-s3'].enable_thing = boolVar;
      (svc as any).varDefsByDataStream.config.varDefsByInput['aws-s3'].enable_thing = boolVar;
      const groups = buildAgentBasedTargets([], ['config'], new Map([['config', svc]]));

      await deployNewAgentPolicy(groups, { ...BASE_OPTS, agentPolicyName: 'AWS Agent Policy 1' });

      const inputs = mockSendCreateAgentPolicy.mock.calls[0][0].package_policies[0].inputs;
      expect(inputs['config-aws-s3']).toBeDefined();
    });

    it('names the missing fields in the error rather than blaming step 2 generically', async () => {
      const svc = makeGuardDutyService();
      (svc as any).inputs = ['httpjson'];
      (svc as any).varDefsByDataStream.guardduty.inputs = ['httpjson'];
      const groups = buildAgentBasedTargets([], ['guardduty'], new Map([['guardduty', svc]]));

      await expect(
        deployNewAgentPolicy(groups, { ...BASE_OPTS, globalRegion: '', agentPolicyName: 'X' })
      ).rejects.toThrow(/httpjson: .*detector_id/);
    });

    it('throws an actionable error when no input is fully configured', async () => {
      const svc = makeGuardDutyService();
      // Strip the input that has no required vars, leaving only the unsatisfiable one.
      (svc as any).inputs = ['httpjson'];
      (svc as any).varDefsByDataStream.guardduty.inputs = ['httpjson'];
      const groups = buildAgentBasedTargets([], ['guardduty'], new Map([['guardduty', svc]]));

      await expect(
        deployNewAgentPolicy(groups, {
          ...BASE_OPTS,
          globalRegion: '',
          agentPolicyName: 'AWS Agent Policy 1',
        })
      ).rejects.toThrow(/No fully configured input for AWS GuardDuty/);

      expect(mockSendCreateAgentPolicy).not.toHaveBeenCalled();
    });
  });
});

describe('disabled inputs for other policy templates', () => {
  // Regression: Fleet's simplified-to-legacy expansion (simplifiedPackagePolicytoNewPackagePolicy
  // → packageToPackagePolicy) adds ALL policy templates' inputs using manifest defaults, then
  // validates required vars for every enabled input. Sending only `config-cel` for AWS Config
  // left securityhub-httpjson, guardduty-httpjson, etc. enabled with no vars → 400.
  // We must include { enabled: false } for every other template's inputs.
  it('marks inputs from other policy templates disabled when pkgInfo has policy_templates', async () => {
    // makeSimpleService('config') has inputs: ['aws-s3'], so buildPackageInputs emits 'config-aws-s3'.
    const svc = makeSimpleService('config');
    const groups = buildAgentBasedTargets([], ['config'], new Map([['config', svc]]));

    // Simulate a package with two templates: 'config' (ours) and 'securityhub' (other).
    mockSendGetPackageInfo.mockResolvedValue({
      item: {
        version: '3.0.0',
        vars: [],
        policy_templates: [
          {
            name: 'config',
            inputs: [{ type: 'aws-s3' }],
          },
          {
            name: 'securityhub',
            inputs: [{ type: 'httpjson' }],
          },
        ],
      },
    });

    await deployNewAgentPolicy(groups, { ...BASE_OPTS, agentPolicyName: 'AWS Agent Policy 1' });

    const inputs = mockSendCreateAgentPolicy.mock.calls[0][0].package_policies[0].inputs;
    // Our template's input is present and enabled (from buildPackageInputs).
    expect(inputs['config-aws-s3']).toBeDefined();
    expect(inputs['config-aws-s3'].enabled).toBe(true);
    // The other template's input is present but explicitly disabled.
    expect(inputs['securityhub-httpjson']).toEqual({ enabled: false });
  });

  it('does not add disabled entries when pkgInfo has no policy_templates', async () => {
    // Packages with a single template or no template list — disabled-inputs map is empty and
    // the request body is unchanged.
    const svc = makeSimpleService('config');
    const groups = buildAgentBasedTargets([], ['config'], new Map([['config', svc]]));

    // Default mock: { version: '3.0.0', vars: [] } — no policy_templates.
    await deployNewAgentPolicy(groups, { ...BASE_OPTS, agentPolicyName: 'AWS Agent Policy 1' });

    const inputs = mockSendCreateAgentPolicy.mock.calls[0][0].package_policies[0].inputs;
    // Only our service's input is present.
    const keys = Object.keys(inputs);
    expect(keys.every((k) => k.startsWith('config-'))).toBe(true);
  });
});

describe('deployToExistingAgentPolicies', () => {
  it('sends policy_ids with every selected id on each body — no cross product', async () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets(
      [
        makeInstance(),
        makeInstance({ instanceId: 'vpcflow__dup-1', name: 'Second bucket', isDuplicate: true }),
      ],
      ['vpcflow'],
      new Map([['vpcflow', svc]])
    );

    await deployToExistingAgentPolicies(groups, {
      ...BASE_OPTS,
      selectedAgentPolicyIds: ['policy-a', 'policy-b'],
    });

    // 2 groups (1 original + 1 duplicate) → 2 calls; policy_ids keeps it at 2 (not 2 × 2 = 4).
    expect(mockSendCreatePackagePolicy).toHaveBeenCalledTimes(2);
    for (const call of mockSendCreatePackagePolicy.mock.calls) {
      expect(call[0].policy_ids).toEqual(['policy-a', 'policy-b']);
      expect(call[0].namespace).toBeUndefined();
    }
  });

  it('two originals with same package → one package policy call, both instanceIds mapped', async () => {
    const s3Svc = makeSimpleService('s3');
    const vpcSvc = makeSimpleService('vpcflow');
    const groups = buildAgentBasedTargets(
      [
        makeInstance({ instanceId: 's3', serviceId: 's3' }),
        makeInstance({ instanceId: 'vpcflow', serviceId: 'vpcflow' }),
      ],
      ['s3', 'vpcflow'],
      new Map([
        ['s3', s3Svc],
        ['vpcflow', vpcSvc],
      ])
    );

    mockSendCreatePackagePolicy.mockResolvedValue({ item: { id: 'pp-bundled' } });

    const result = await deployToExistingAgentPolicies(groups, {
      ...BASE_OPTS,
      selectedAgentPolicyIds: ['policy-a'],
    });

    // One group → one create call
    expect(mockSendCreatePackagePolicy).toHaveBeenCalledTimes(1);
    // Both instanceIds mapped to the same policy id
    expect(result.packagePolicyIdsByInstance.s3).toBe('pp-bundled');
    expect(result.packagePolicyIdsByInstance.vpcflow).toBe('pp-bundled');
  });

  it('reports per-group failures without failing the whole batch', async () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets(
      [
        makeInstance(),
        makeInstance({ instanceId: 'vpcflow__dup-1', name: 'Second bucket', isDuplicate: true }),
      ],
      ['vpcflow'],
      new Map([['vpcflow', svc]])
    );

    mockSendCreatePackagePolicy
      .mockResolvedValueOnce({ item: { id: 'pp-ok' } })
      .mockRejectedValueOnce(new Error('Package policy is invalid'));

    const result = await deployToExistingAgentPolicies(groups, {
      ...BASE_OPTS,
      selectedAgentPolicyIds: ['policy-a'],
    });

    expect(result.packagePolicyIdsByInstance).toEqual({ vpcflow: 'pp-ok' });
    expect(result.failedInstances).toEqual(['vpcflow__dup-1']);
    expect(result.errorsByInstance['vpcflow__dup-1']).toBe('Package policy is invalid');
  });
});

describe('deployToExistingAgentPolicies namespace', () => {
  it('sends the instance namespace so it overrides the target policy namespace', async () => {
    const svc = makeSimpleService();
    const storedServiceVars = {
      vpcflow: { enabledDataStreams: ['vpcflow'], varsByDataStream: {}, namespace: 'prod' },
    };
    const groups = buildAgentBasedTargets(
      [makeInstance()],
      ['vpcflow'],
      new Map([['vpcflow', svc]]),
      storedServiceVars
    );

    await deployToExistingAgentPolicies(groups, {
      ...BASE_OPTS,
      storedServiceVars,
      selectedAgentPolicyIds: ['policy-a'],
    });

    expect(mockSendCreatePackagePolicy.mock.calls[0][0].namespace).toBe('prod');
  });
});

describe('extractErrorMessage', () => {
  // Regression: the callout rendered "[object Object]". sendRequestForRq rethrows
  // response.error verbatim — an IHttpFetchError whose server detail lives in body.message,
  // not .message — so `String(err)` stringified the object.
  it('prefers body.message, where Fleet puts the server validation detail', () => {
    const err = Object.assign(new Error('Bad Request'), {
      body: { message: 'Package policy is invalid: inputs.foo.vars.bar: ["Required"]' },
    });
    expect(extractErrorMessage(err)).toBe(
      'Package policy is invalid: inputs.foo.vars.bar: ["Required"]'
    );
  });

  it('never returns "[object Object]" for a body-carrying error object', () => {
    const err = { body: { message: 'real detail' }, name: 'Error' };
    expect(extractErrorMessage(err)).not.toContain('[object Object]');
  });

  it('falls back to .message for a plain Error', () => {
    expect(extractErrorMessage(new Error('boom'))).toBe('boom');
  });

  it('falls back to body.error when body.message is absent', () => {
    expect(extractErrorMessage({ body: { error: 'Forbidden' } })).toBe('Forbidden');
  });

  it('ignores an empty body.message and uses .message', () => {
    const err = Object.assign(new Error('Bad Request'), { body: { message: '   ' } });
    expect(extractErrorMessage(err)).toBe('Bad Request');
  });

  it('JSON-dumps an object with no recognised message field rather than stringifying it', () => {
    expect(extractErrorMessage({ statusCode: 500 })).toBe('{"statusCode":500}');
  });

  it('passes a string through unchanged', () => {
    expect(extractErrorMessage('plain failure')).toBe('plain failure');
  });

  it('reports null and undefined as Unknown error', () => {
    expect(extractErrorMessage(null)).toBe('Unknown error');
    expect(extractErrorMessage(undefined)).toBe('Unknown error');
  });

  it('survives a circular object', () => {
    const circular: Record<string, unknown> = { statusCode: 500 };
    circular.self = circular;
    expect(() => extractErrorMessage(circular)).not.toThrow();
  });

  it('surfaces the server detail through the existing-policy path', async () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets([], ['vpcflow'], new Map([['vpcflow', svc]]));

    mockSendCreatePackagePolicy.mockRejectedValueOnce(
      Object.assign(new Error('Bad Request'), {
        body: { message: 'Package policy is invalid: detector_id required' },
      })
    );

    const result = await deployToExistingAgentPolicies(groups, {
      ...BASE_OPTS,
      selectedAgentPolicyIds: ['policy-a'],
    });

    expect(result.errorsByInstance.vpcflow).toBe('Package policy is invalid: detector_id required');
  });
});

describe('secrets', () => {
  it('does not send session_token in the package policy body', async () => {
    const svc = makeSimpleService();
    const groups = buildAgentBasedTargets([], ['vpcflow'], new Map([['vpcflow', svc]]));

    await deployNewAgentPolicy(groups, {
      ...BASE_OPTS,
      authenticateAndDeployStep: {
        staticKeys: { access_key_id: 'AKIA', secret_access_key: 'shhh' },
      } as never,
      agentPolicyName: 'AWS Agent Policy 1',
    });

    const serialized = JSON.stringify(mockSendCreateAgentPolicy.mock.calls[0][0]);
    expect(serialized).not.toContain('session_token');
  });
});

describe('dedicated index template for a custom dataset', () => {
  const makeDatasetService = (): AwsServiceMatrixEntry => {
    const datasetVar = makeVarDef('data_stream.dataset', { default: 'aws.vpcflow' });
    return {
      ...makeSimpleService(),
      varDefsByInput: { 'aws-s3': { bucket_arn: makeVarDef('bucket_arn') } },
      varDefsByDataStream: {
        vpcflow: {
          inputs: ['aws-s3'],
          varDefsByInput: {
            'aws-s3': { bucket_arn: makeVarDef('bucket_arn'), 'data_stream.dataset': datasetVar },
          },
        },
      },
    } as unknown as AwsServiceMatrixEntry;
  };
  const optedOut = {
    vpcflow: {
      enabledDataStreams: ['vpcflow'],
      varsByDataStream: {
        vpcflow: {
          enabledInputs: ['aws-s3'],
          varsByInput: { 'aws-s3': { 'data_stream.dataset': 'aws.prod' } },
        },
      },
      createDatasetTemplates: false,
    },
  };
  const targets = () =>
    buildAgentBasedTargets(
      [makeInstance()],
      ['vpcflow'],
      new Map([['vpcflow', makeDatasetService()]])
    );

  it('passes the opt-out to a new agent policy, where Fleet creates each package policy', async () => {
    await deployNewAgentPolicy(targets(), {
      ...BASE_OPTS,
      storedServiceVars: optedOut,
      agentPolicyName: 'AWS Agent Policy 1',
    });

    const [body] = mockSendCreateAgentPolicy.mock.calls[0];
    expect(body.package_policies[0].create_dataset_templates).toBe(false);
  });

  it('passes the opt-out to existing agent policies', async () => {
    await deployToExistingAgentPolicies(targets(), {
      ...BASE_OPTS,
      storedServiceVars: optedOut,
      selectedAgentPolicyIds: ['policy-a'],
    });

    expect(mockSendCreatePackagePolicy.mock.calls[0][0].create_dataset_templates).toBe(false);
  });

  it('says the template is on when the user did not opt out', async () => {
    await deployNewAgentPolicy(targets(), { ...BASE_OPTS, agentPolicyName: 'AWS Agent Policy 1' });

    const [body] = mockSendCreateAgentPolicy.mock.calls[0];
    expect(body.package_policies[0].create_dataset_templates).toBe(true);
  });
});
