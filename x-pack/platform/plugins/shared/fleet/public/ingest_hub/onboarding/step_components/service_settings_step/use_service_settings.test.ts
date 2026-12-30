/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, act, waitFor } from '@testing-library/react';
import { useState } from 'react';
import useSessionStorage from 'react-use/lib/useSessionStorage';

jest.mock('react-use/lib/useSessionStorage');
jest.mock('../authenticate_and_deploy_step/use_onboarding_so', () => ({
  useOnboardingSO: jest.fn(),
}));
jest.mock('../../../../hooks/use_request/package_policy', () => ({
  ...jest.requireActual('../../../../hooks/use_request/package_policy'),
  sendGetPackagePolicies: jest.fn(),
}));
jest.mock('../../onboarding_flow_context', () => ({
  useOnboardingFlow: jest.fn(),
}));

import { sendGetPackagePolicies } from '../../../../hooks/use_request/package_policy';
import { useOnboardingFlow } from '../../onboarding_flow_context';
import { useOnboardingSO } from '../authenticate_and_deploy_step/use_onboarding_so';
import { getIncompleteInstances, useServiceSettings } from './use_service_settings';
import type { AwsServiceMatrixEntry } from '../../aws_service_matrix';
import { AWS_SERVICES_MAP } from '../../aws_service_matrix';
import type { RegistryVarsEntry } from '../../../../../common/types/models/epm';

const mockUseOnboardingFlow = useOnboardingFlow as jest.MockedFunction<typeof useOnboardingFlow>;
const mockUseSessionStorage = useSessionStorage as jest.MockedFunction<typeof useSessionStorage>;
const mockSendGetPackagePolicies = sendGetPackagePolicies as jest.Mock;
const mockUpdateDeployment = jest.fn();

beforeEach(() => {
  mockUpdateDeployment.mockReset();
  mockUpdateDeployment.mockResolvedValue(true);
  (useOnboardingSO as jest.Mock).mockReturnValue({ updateDeployment: mockUpdateDeployment });
  mockSendGetPackagePolicies.mockReset();
  mockSendGetPackagePolicies.mockResolvedValue({ data: { items: [] } });
  mockUseSessionStorage.mockImplementation((_key, initial) => useState(initial));
  mockUseOnboardingFlow.mockReturnValue({
    servicesStep: { selectedServiceIds: ['guardduty'] },
    removeDeployInstance: jest.fn(),
    awsServicesMap: AWS_SERVICES_MAP,
  } as unknown as ReturnType<typeof useOnboardingFlow>);
});

// --- helpers for synthetic matrix entries ---

function makeEntry(
  id: string,
  overrides: Partial<AwsServiceMatrixEntry> = {}
): AwsServiceMatrixEntry {
  return {
    id,
    name: id,
    signalTypes: ['logs'],
    dataStreams: [],
    deploymentMethods: [],
    showInUI: true,
    defaultEnabled: true,
    defaultEnabledInputs: [],
    packageName: 'aws',
    ...overrides,
  } as AwsServiceMatrixEntry;
}

function makeTextVarDef(name: string): RegistryVarsEntry {
  return { name, type: 'text', required: true, show_user: true } as RegistryVarsEntry;
}

// --- incompleteInstances ---

describe('useServiceSettings — incompleteInstances', () => {
  const svcWithRequired = makeEntry('svc_a', {
    signalTypes: ['logs'],
    dataStreams: ['svc_a'],
    inputs: ['aws-s3'],
    defaultEnabledInputs: ['aws-s3'],
    requiredConfig: ['bucket_arn'],
    varDefsByInput: { 'aws-s3': { bucket_arn: makeTextVarDef('bucket_arn') } },
    varDefsByDataStream: {
      svc_a: {
        inputs: ['aws-s3'],
        defaultEnabledInputs: ['aws-s3'],
        varDefsByInput: { 'aws-s3': { bucket_arn: makeTextVarDef('bucket_arn') } },
        requiredConfig: ['bucket_arn'],
      },
    },
  });

  beforeEach(() => {
    mockUseSessionStorage.mockImplementation((_key: string, initial: unknown) => useState(initial));
    mockUseOnboardingFlow.mockReturnValue({
      servicesStep: { selectedServiceIds: ['svc_a'] },
      removeDeployInstance: jest.fn(),
      awsServicesMap: new Map([['svc_a', svcWithRequired]]),
    } as unknown as ReturnType<typeof useOnboardingFlow>);
  });

  it('marks instance incomplete when required text var is empty', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    expect(result.current.incompleteInstances.map((i) => i.instanceId)).toContain('svc_a');
  });

  it('isReady is false when required var is empty even with region set', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    act(() => result.current.setGlobalRegion('us-east-1'));
    expect(result.current.isReady).toBe(false);
  });

  it('instance leaves incompleteInstances after required var is filled', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    act(() => result.current.setGlobalRegion('us-east-1'));
    act(() => result.current.setIntegrationName('my-aws'));
    act(() =>
      result.current.setServiceFieldsAndInputs(
        'svc_a',
        {
          svc_a: {
            enabledInputs: ['aws-s3'],
            varsByInput: { 'aws-s3': { bucket_arn: 'arn:aws:s3:::my-bucket' } },
          },
        },
        ['svc_a']
      )
    );
    expect(result.current.incompleteInstances).toHaveLength(0);
    expect(result.current.isReady).toBe(true);
  });

  it('keeps the stream-level var_group option chosen in the flyout when the fields are saved', () => {
    const varDefsByInput = {
      'aws-cloudwatch': {
        log_group_arn: makeTextVarDef('log_group_arn'),
        log_group_name: makeTextVarDef('log_group_name'),
        region_name: makeTextVarDef('region_name'),
      },
    };
    const optionalConfig = ['log_group_arn', 'log_group_name', 'region_name'];
    const varGroupsByInput = {
      'aws-cloudwatch': [
        {
          name: 'log_group_source',
          title: 'Log group',
          selector_title: 'Identify the log group by',
          required: true,
          options: [
            { name: 'log_group_arn', title: 'Log Group ARN', vars: ['log_group_arn'] },
            {
              name: 'log_group_name',
              title: 'Log Group Name',
              vars: ['log_group_name', 'region_name'],
            },
          ],
        },
      ],
    };
    const svcWithGroup = makeEntry('svc_a', {
      signalTypes: ['logs'],
      dataStreams: ['svc_a'],
      inputs: ['aws-cloudwatch'],
      defaultEnabledInputs: ['aws-cloudwatch'],
      optionalConfig,
      varDefsByInput,
      varGroupsByInput,
      varDefsByDataStream: {
        svc_a: {
          inputs: ['aws-cloudwatch'],
          defaultEnabledInputs: ['aws-cloudwatch'],
          optionalConfig,
          varDefsByInput,
          varGroupsByInput,
        },
      },
    });
    mockUseOnboardingFlow.mockReturnValue({
      servicesStep: { selectedServiceIds: ['svc_a'] },
      removeDeployInstance: jest.fn(),
      awsServicesMap: new Map([['svc_a', svcWithGroup]]),
    } as unknown as ReturnType<typeof useOnboardingFlow>);

    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    act(() => result.current.setGlobalRegion('us-east-1'));
    act(() => result.current.setIntegrationName('my-aws'));
    // The default option (ARN) is unfilled.
    expect(result.current.incompleteInstances.map((i) => i.instanceId)).toContain('svc_a');

    // Saving the "Log Group Name" option with its field filled must not fall back to the ARN.
    act(() =>
      result.current.setServiceFieldsAndInputs(
        'svc_a',
        {
          svc_a: {
            enabledInputs: ['aws-cloudwatch'],
            varsByInput: { 'aws-cloudwatch': { log_group_name: '/aws/x' } },
            varGroupSelectionsByInput: { 'aws-cloudwatch': { log_group_source: 'log_group_name' } },
          },
        },
        ['svc_a']
      )
    );
    expect(result.current.incompleteInstances).toHaveLength(0);
  });

  it('duplicate instance also appears in incompleteInstances when its required var is empty', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    act(() => result.current.addDuplicate('svc_a', 'svc_a [Duplicate]', {}, []));
    expect(result.current.incompleteInstances.length).toBeGreaterThanOrEqual(2);
    expect(result.current.incompleteInstanceIds.has('svc_a__dup-1')).toBe(true);
  });
});

// --- namespace ---

describe('useServiceSettings — namespace', () => {
  const svcWithRequired = makeEntry('svc_a', {
    signalTypes: ['logs'],
    dataStreams: ['svc_a'],
    inputs: ['aws-s3'],
    defaultEnabledInputs: ['aws-s3'],
    requiredConfig: ['bucket_arn'],
    varDefsByInput: { 'aws-s3': { bucket_arn: makeTextVarDef('bucket_arn') } },
    varDefsByDataStream: {
      svc_a: {
        inputs: ['aws-s3'],
        defaultEnabledInputs: ['aws-s3'],
        varDefsByInput: { 'aws-s3': { bucket_arn: makeTextVarDef('bucket_arn') } },
        requiredConfig: ['bucket_arn'],
      },
    },
  });
  const filledVars = {
    svc_a: {
      enabledInputs: ['aws-s3'],
      varsByInput: { 'aws-s3': { bucket_arn: 'arn:aws:s3:::my-bucket' } },
    },
  };

  beforeEach(() => {
    mockUseSessionStorage.mockImplementation((_key: string, initial: unknown) => useState(initial));
    mockUseOnboardingFlow.mockReturnValue({
      servicesStep: { selectedServiceIds: ['svc_a'] },
      removeDeployInstance: jest.fn(),
      awsServicesMap: new Map([['svc_a', svcWithRequired]]),
    } as unknown as ReturnType<typeof useOnboardingFlow>);
  });

  it('persists the namespace of a duplicate alongside its instance vars', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    act(() => result.current.addDuplicate('svc_a', 'svc_a [Duplicate]', filledVars, ['svc_a']));
    act(() =>
      result.current.setServiceFieldsAndInputs('svc_a__dup-1', filledVars, ['svc_a'], 'prod')
    );
    expect(result.current.getServiceVars('svc_a__dup-1').namespace).toBe('prod');
  });

  it('copies the source namespace onto a duplicate when none is given', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    act(() => result.current.addDuplicate('svc_a', 'svc_a [Duplicate]', {}, [], 'prod'));
    act(() => result.current.addDuplicate('svc_a__dup-1', 'svc_a [Duplicate 2]', {}, []));
    expect(result.current.getServiceVars('svc_a__dup-2').namespace).toBe('prod');
  });

  it('uses the namespace given for a duplicate over the source one', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    act(() => result.current.addDuplicate('svc_a', 'svc_a [Duplicate]', {}, [], 'prod'));
    act(() =>
      result.current.addDuplicate('svc_a__dup-1', 'svc_a [Duplicate 2]', {}, [], 'staging')
    );
    expect(result.current.getServiceVars('svc_a__dup-2').namespace).toBe('staging');
  });

  it('renames an instance in the same update when a new name is given', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    act(() => result.current.addDuplicate('svc_a', 'aws-1-staging [Duplicate]', {}, [], 'staging'));
    act(() =>
      result.current.setServiceFieldsAndInputs(
        'svc_a__dup-1',
        filledVars,
        ['svc_a'],
        'qa',
        'aws-1-qa [Duplicate]'
      )
    );
    expect(result.current.instances.find((i) => i.instanceId === 'svc_a__dup-1')?.name).toBe(
      'aws-1-qa [Duplicate]'
    );
    expect(result.current.getServiceVars('svc_a__dup-1').namespace).toBe('qa');
  });

  it('never keeps a namespace on an original, which follows the global one', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    act(() => result.current.setServiceFieldsAndInputs('svc_a', filledVars, ['svc_a'], 'prod'));
    expect(result.current.getServiceVars('svc_a').namespace).toBeUndefined();
  });

  it('marks a duplicate incomplete when its namespace is invalid', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    act(() => result.current.setGlobalRegion('us-east-1'));
    act(() => result.current.addDuplicate('svc_a', 'svc_a [Duplicate]', filledVars, ['svc_a']));
    act(() =>
      result.current.setServiceFieldsAndInputs('svc_a__dup-1', filledVars, ['svc_a'], 'Prod')
    );
    expect(result.current.incompleteInstanceIds.has('svc_a__dup-1')).toBe(true);
    expect(result.current.isReady).toBe(false);
  });

  it('keeps an instance complete when its namespace is empty', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    act(() => result.current.setGlobalRegion('us-east-1'));
    act(() => result.current.setIntegrationName('my-aws'));
    act(() => result.current.setServiceFieldsAndInputs('svc_a', filledVars, ['svc_a'], ''));
    expect(result.current.incompleteInstances).toHaveLength(0);
    expect(result.current.isReady).toBe(true);
  });

  describe('global namespace', () => {
    it('starts empty and stores the namespace that is set', () => {
      const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
      expect(result.current.namespace).toBe('');
      act(() => result.current.setNamespace('prod'));
      expect(result.current.namespace).toBe('prod');
      expect(result.current.namespaceError).toBeUndefined();
    });

    it('is not ready with an invalid global namespace', () => {
      const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
      act(() => result.current.setGlobalRegion('us-east-1'));
      act(() => result.current.setIntegrationName('my-aws'));
      act(() => result.current.setServiceFieldsAndInputs('svc_a', filledVars, ['svc_a']));
      expect(result.current.isReady).toBe(true);

      act(() => result.current.setNamespace('Prod'));

      expect(result.current.namespaceError).toBeDefined();
      expect(result.current.isReady).toBe(false);
    });
  });
});

// --- signal filter ---

describe('useServiceSettings — signal filter', () => {
  const svcLogs = makeEntry('svc_logs', { signalTypes: ['logs'], dataStreams: [] });
  const svcMetrics = makeEntry('svc_metrics', { signalTypes: ['metrics'], dataStreams: [] });

  beforeEach(() => {
    mockUseSessionStorage.mockImplementation((_key: string, initial: unknown) => useState(initial));
    mockUseOnboardingFlow.mockReturnValue({
      servicesStep: { selectedServiceIds: ['svc_logs', 'svc_metrics'] },
      removeDeployInstance: jest.fn(),
      awsServicesMap: new Map([
        ['svc_logs', svcLogs],
        ['svc_metrics', svcMetrics],
      ]),
    } as unknown as ReturnType<typeof useOnboardingFlow>);
  });

  it('shows all instances when filter is all', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    expect(result.current.filteredInstances).toHaveLength(2);
  });

  it('narrows to metrics instance when signal filter is metrics', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    act(() => result.current.setSignalFilter('metrics'));
    expect(result.current.filteredInstances).toHaveLength(1);
    expect(result.current.filteredInstances[0].instanceId).toBe('svc_metrics');
  });

  it('narrows to logs instance when signal filter is logs', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    act(() => result.current.setSignalFilter('logs'));
    expect(result.current.filteredInstances).toHaveLength(1);
    expect(result.current.filteredInstances[0].instanceId).toBe('svc_logs');
  });
});

// --- instanceId generation (existing) ---

describe('useServiceSettings — addDuplicate instanceId generation', () => {
  it('assigns __dup-1 for the first duplicate', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    act(() => {
      result.current.addDuplicate('guardduty', 'AWS GuardDuty [Duplicate]', {}, []);
    });

    const ids = result.current.instances.map((i) => i.instanceId);
    expect(ids).toContain('guardduty__dup-1');
  });

  it('assigns __dup-2 for the second duplicate', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    act(() => {
      result.current.addDuplicate('guardduty', 'AWS GuardDuty [Duplicate]', {}, []);
    });
    act(() => {
      result.current.addDuplicate('guardduty', 'AWS GuardDuty [Duplicate 2]', {}, []);
    });

    const ids = result.current.instances.map((i) => i.instanceId);
    expect(ids).toContain('guardduty__dup-1');
    expect(ids).toContain('guardduty__dup-2');
  });

  it('skips already-used id after remove+re-duplicate', () => {
    // Reproduces the collision scenario from the reviewer comment:
    // dup __dup-1 and __dup-2 exist; remove __dup-1; duplicate again.
    // Without the while-loop fix the new id would be __dup-2 (collision).
    // With the fix it must be __dup-3.
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    act(() => {
      result.current.addDuplicate('guardduty', 'AWS GuardDuty [Duplicate]', {}, []);
    });
    act(() => {
      result.current.addDuplicate('guardduty', 'AWS GuardDuty [Duplicate 2]', {}, []);
    });
    act(() => {
      result.current.removeInstance('guardduty__dup-1');
    });
    act(() => {
      result.current.addDuplicate('guardduty', 'AWS GuardDuty [Duplicate 3]', {}, []);
    });

    const ids = result.current.instances.map((i) => i.instanceId);
    expect(ids).not.toContain('guardduty__dup-1'); // removed
    expect(ids).toContain('guardduty__dup-2'); // still present
    expect(ids).toContain('guardduty__dup-3'); // new — not a collision
    expect(new Set(ids).size).toBe(ids.length); // all unique
  });
});

// ─── lazy serviceVars prune effect ───────────────────────────────────────────

describe('useServiceSettings — lazy serviceVars prune', () => {
  it('removes serviceVars entries whose instanceId is not in the current instance list', async () => {
    // Simulate a session where guardduty and a stale entry 'old_service' exist in serviceVars.
    // After mount the effect should prune 'old_service' because it has no matching instance.
    let storedState: unknown = {
      globalRegion: 'us-east-1',
      instances: [
        { instanceId: 'guardduty', serviceId: 'guardduty', name: 'GuardDuty', isDuplicate: false },
      ],
      serviceVars: {
        guardduty: { enabledDataStreams: ['guardduty'], varsByDataStream: {} },
        old_service: { enabledDataStreams: ['old_service'], varsByDataStream: {} },
      },
    };
    const setPersisted = jest.fn((updater: unknown) => {
      if (typeof updater === 'function') {
        storedState = (updater as Function)(storedState);
      } else {
        storedState = updater;
      }
    });
    mockUseSessionStorage.mockReturnValue([storedState, setPersisted]);
    mockUseOnboardingFlow.mockReturnValue({
      servicesStep: { selectedServiceIds: ['guardduty'] },
      removeDeployInstance: jest.fn(),
      awsServicesMap: AWS_SERVICES_MAP,
    } as unknown as ReturnType<typeof useOnboardingFlow>);

    renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    // setPersisted must have been called to prune the stale key.
    expect(setPersisted).toHaveBeenCalled();
    const written = (storedState as any).serviceVars;
    expect(written).toHaveProperty('guardduty');
    expect(written).not.toHaveProperty('old_service');
  });

  it('does not call setPersisted when there are no stale keys', () => {
    const storedState = {
      globalRegion: 'us-east-1',
      instances: [
        { instanceId: 'guardduty', serviceId: 'guardduty', name: 'GuardDuty', isDuplicate: false },
      ],
      serviceVars: {
        guardduty: { enabledDataStreams: ['guardduty'], varsByDataStream: {} },
      },
    };
    const setPersisted = jest.fn();
    mockUseSessionStorage.mockReturnValue([storedState, setPersisted]);
    mockUseOnboardingFlow.mockReturnValue({
      servicesStep: { selectedServiceIds: ['guardduty'] },
      removeDeployInstance: jest.fn(),
      awsServicesMap: AWS_SERVICES_MAP,
    } as unknown as ReturnType<typeof useOnboardingFlow>);

    renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    expect(setPersisted).not.toHaveBeenCalled();
  });

  it('preserves all valid entries and removes only stale ones', () => {
    const storedState = {
      globalRegion: '',
      instances: [
        { instanceId: 'svc_a', serviceId: 'svc_a', name: 'A', isDuplicate: false },
        { instanceId: 'svc_b', serviceId: 'svc_b', name: 'B', isDuplicate: false },
      ],
      serviceVars: {
        svc_a: { enabledDataStreams: [], varsByDataStream: {} },
        svc_b: { enabledDataStreams: [], varsByDataStream: {} },
        svc_stale: { enabledDataStreams: [], varsByDataStream: {} },
      },
    };
    const setPersisted = jest.fn();
    mockUseSessionStorage.mockReturnValue([storedState, setPersisted]);
    mockUseOnboardingFlow.mockReturnValue({
      servicesStep: { selectedServiceIds: ['svc_a', 'svc_b'] },
      removeDeployInstance: jest.fn(),
      awsServicesMap: AWS_SERVICES_MAP,
    } as unknown as ReturnType<typeof useOnboardingFlow>);

    renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    expect(setPersisted).toHaveBeenCalled();
    const call = setPersisted.mock.calls[0][0];
    expect(call.serviceVars).toHaveProperty('svc_a');
    expect(call.serviceVars).toHaveProperty('svc_b');
    expect(call.serviceVars).not.toHaveProperty('svc_stale');
  });
});

// ─── eager persistence of reconciled instances ───────────────────────────────

describe('useServiceSettings — eager instances persistence', () => {
  const svcA = makeEntry('svc_a');
  const svcB = makeEntry('svc_b');
  const servicesMap = new Map([
    ['svc_a', svcA],
    ['svc_b', svcB],
  ]);
  const baseA = { instanceId: 'svc_a', serviceId: 'svc_a', name: 'svc_a', isDuplicate: false };
  const baseB = { instanceId: 'svc_b', serviceId: 'svc_b', name: 'svc_b', isDuplicate: false };
  const dupA = {
    instanceId: 'svc_a__dup-1',
    serviceId: 'svc_a',
    name: 'Prod A',
    isDuplicate: true,
  };
  const emptyVars = { enabledDataStreams: [], varsByDataStream: {} };
  // A name is set so the integration-name prefill (an async fetch) stays out of these tests.
  const settings = (overrides: Record<string, unknown> = {}) => ({
    globalRegion: '',
    integrationName: 'aws-1',
    serviceVars: {},
    ...overrides,
  });

  // `null` stands for a services map that has not loaded yet (`undefined` would take the default).
  const mockFlow = (
    selectedServiceIds: string[],
    awsServicesMap: typeof servicesMap | null = servicesMap
  ) =>
    mockUseOnboardingFlow.mockReturnValue({
      servicesStep: { selectedServiceIds },
      removeDeployInstance: jest.fn(),
      awsServicesMap: awsServicesMap ?? undefined,
    } as unknown as ReturnType<typeof useOnboardingFlow>);

  /** Backs the session storage with state and records every write. */
  const mockStorage = (initial: unknown) => {
    const writes: any[] = [];
    mockUseSessionStorage.mockImplementation(() => {
      const [state, setState] = useState(initial);
      return [
        state,
        (next: unknown) => {
          writes.push(next);
          setState(next);
        },
      ] as any;
    });
    return writes;
  };

  it('writes the reconciled instances without handleNext being called', () => {
    mockFlow(['svc_a', 'svc_b']);
    const writes = mockStorage(settings());

    renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    expect(writes).toHaveLength(1);
    expect(writes[0].instances).toEqual([baseA, baseB]);
  });

  it('writes again when the selection changes, keeping persisted duplicates', () => {
    mockFlow(['svc_a']);
    const writes = mockStorage(settings({ instances: [baseA, dupA], serviceVars: {} }));
    const { rerender } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    expect(writes).toHaveLength(0);

    mockFlow(['svc_a', 'svc_b']);
    rerender();

    expect(writes).toHaveLength(1);
    expect(writes[0].instances).toEqual([baseA, dupA, baseB]);
  });

  it('settles after one write: re-rendering does not write again', () => {
    mockFlow(['svc_a']);
    const writes = mockStorage(settings());
    const { rerender } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    expect(writes).toHaveLength(1);

    rerender();
    rerender();

    expect(writes).toHaveLength(1);
  });

  it('does not write when the stored instances already match', () => {
    mockFlow(['svc_a']);
    const writes = mockStorage(
      settings({ instances: [baseA, dupA], serviceVars: { svc_a: emptyVars } })
    );

    renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    expect(writes).toHaveLength(0);
  });

  it('does not prune serviceVars while the services map is loading', () => {
    // A resumed session: serviceVars are restored but instances are not. With no map yet the
    // reconciled list is empty, so without the guard every stored key would look stale and the
    // configuration would be erased before the matrix can rebuild the instances.
    const vars = { enabledDataStreams: ['logs'], varsByDataStream: {} };
    mockFlow(['svc_a'], null);
    const writes = mockStorage(settings({ serviceVars: { svc_a: vars } }));
    const { result, rerender } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    expect(result.current.instances).toEqual([]);
    expect(writes).toHaveLength(0);

    mockFlow(['svc_a']);
    rerender();

    expect(writes).toHaveLength(1);
    expect(writes[0].instances).toEqual([baseA]);
    expect(writes[0].serviceVars).toEqual({ svc_a: vars });
  });

  it('keeps persisted instances, duplicates included, while the services map is loading', () => {
    mockFlow(['svc_a'], null);
    mockStorage(settings({ instances: [baseA, dupA] }));

    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    expect(result.current.instances).toEqual([baseA, dupA]);
  });

  it('drops a deselected service from instances and serviceVars in a single write', () => {
    mockFlow(['svc_a', 'svc_b']);
    const writes = mockStorage(
      settings({
        instances: [baseA, baseB],
        serviceVars: { svc_a: emptyVars, svc_b: emptyVars },
      })
    );
    const { rerender } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    expect(writes).toHaveLength(0);

    mockFlow(['svc_a']);
    rerender();

    expect(writes).toHaveLength(1);
    expect(writes[0].instances).toEqual([baseA]);
    expect(Object.keys(writes[0].serviceVars)).toEqual(['svc_a']);
  });
});

describe('getIncompleteInstances — required set follows the matrix view', () => {
  const def = (name: string) => ({ name, type: 'text', required: true, show_user: true }) as any;
  const base = {
    id: 'cloudtrail',
    name: 'CloudTrail',
    dataStreams: ['cloudtrail'],
    inputs: ['aws-s3'],
    varDefsByInput: { 'aws-s3': { bucket_arn: def('bucket_arn'), queue_url: def('queue_url') } },
  } as unknown as AwsServiceMatrixEntry;
  const ecfView = { ...base, requiredConfig: ['bucket_arn'], settingsScope: 'ecf' as const };
  const agentView = { ...base, requiredConfig: ['bucket_arn', 'queue_url'] };
  const instances = [
    { instanceId: 'cloudtrail', serviceId: 'cloudtrail', name: 'CloudTrail', isDuplicate: false },
  ];
  const serviceVars = {
    cloudtrail: {
      enabledDataStreams: ['cloudtrail'],
      varsByDataStream: {
        cloudtrail: {
          enabledInputs: ['aws-s3'],
          varsByInput: { 'aws-s3': { bucket_arn: 'arn:aws:s3:::b' } },
        },
      },
    },
  };

  it('is complete with only the ARN under the ECF view', () => {
    expect(
      getIncompleteInstances(instances, serviceVars, new Map([['cloudtrail', ecfView]]))
    ).toEqual([]);
  });

  it('is incomplete under the agent-based view until the extra required var is filled', () => {
    const map = new Map([['cloudtrail', agentView]]);
    expect(getIncompleteInstances(instances, serviceVars, map)).toHaveLength(1);

    const filled = {
      cloudtrail: {
        ...serviceVars.cloudtrail,
        varsByDataStream: {
          cloudtrail: {
            enabledInputs: ['aws-s3'],
            varsByInput: { 'aws-s3': { bucket_arn: 'arn:aws:s3:::b', queue_url: 'https://q' } },
          },
        },
      },
    };
    expect(getIncompleteInstances(instances, filled, map)).toEqual([]);
  });

  it.each([
    ['aws-s3', 'bucket_arn', 'queue_url'],
    ['aws-cloudwatch', 'log_group_arn', 'log_group_name'],
  ])(
    'requires one %s source var for an ECF-capable service under agent-based',
    (input, primary, alternative) => {
      // The manifest marks every source var optional, so requiredConfig alone cannot catch this.
      const optional = (name: string) => ({ name, type: 'text', required: false, show_user: true });
      const service = {
        ...base,
        inputs: [input],
        requiredConfig: [],
        optionalConfig: [primary, alternative],
        varDefsByInput: {
          [input]: { [primary]: optional(primary), [alternative]: optional(alternative) },
        },
        ecfSettings: {
          requiredConfig: [primary],
          dataStreams: [],
          inputs: [input],
          defaultEnabledInputs: [],
        },
      } as unknown as AwsServiceMatrixEntry;
      const map = new Map([['cloudtrail', service]]);
      const withVars = (vars: Record<string, string | string[]>) => ({
        cloudtrail: {
          enabledDataStreams: ['cloudtrail'],
          varsByDataStream: {
            cloudtrail: { enabledInputs: [input], varsByInput: { [input]: vars } },
          },
        },
      });

      expect(getIncompleteInstances(instances, withVars({ [primary]: '' }), map)).toHaveLength(1);
      expect(getIncompleteInstances(instances, withVars({ [primary]: [] }), map)).toHaveLength(1);
      expect(getIncompleteInstances(instances, withVars({ [primary]: ['x'] }), map)).toEqual([]);
      expect(getIncompleteInstances(instances, withVars({ [alternative]: 'y' }), map)).toEqual([]);
      // The ECF view keeps relying on the ARN-only requiredConfig.
      expect(
        getIncompleteInstances(
          instances,
          withVars({ [primary]: '' }),
          new Map([['cloudtrail', { ...service, settingsScope: 'ecf' as const }]])
        )
      ).toEqual([]);
    }
  );

  it('does not require a source for a never-configured data stream the manifest disables by default', () => {
    // Bedrock: metrics streams on by default, the CloudWatch log stream off. Before the flyout is
    // ever saved, the log stream must not count as active.
    const optionalVar = (name: string) => ({
      name,
      type: 'text',
      required: false,
      show_user: true,
    });
    const logVars = {
      'aws-cloudwatch': {
        log_group_arn: optionalVar('log_group_arn'),
        log_group_name: optionalVar('log_group_name'),
      },
    };
    const bedrock = {
      ...base,
      dataStreams: ['guardrails', 'invocation'],
      inputs: ['aws-cloudwatch'],
      varDefsByInput: logVars,
      varDefsByDataStream: {
        guardrails: { inputs: ['aws-cloudwatch'], defaultEnabledInputs: ['aws-cloudwatch'] },
        invocation: {
          inputs: ['aws-cloudwatch'],
          defaultEnabledInputs: [],
          varDefsByInput: logVars,
        },
      },
    } as unknown as AwsServiceMatrixEntry;

    expect(getIncompleteInstances(instances, {}, new Map([['cloudtrail', bedrock]]))).toEqual([]);
  });

  it('under ECF, ignores a stored input ECF cannot route and requires a supported one', () => {
    // WAF: agent-based allows CloudWatch, ECF routes S3 only (ecfInputs). A CloudWatch-only
    // selection left over from agent-based must not count as a complete ECF config.
    const optionalVar = (name: string) => ({
      name,
      type: 'text',
      required: false,
      show_user: true,
    });
    const wafEcfView = {
      ...base,
      dataStreams: ['waf'],
      inputs: ['aws-s3'],
      ecfInputs: ['aws-s3'],
      settingsScope: 'ecf' as const,
      requiredConfig: ['bucket_arn'],
      varDefsByInput: {
        'aws-s3': { bucket_arn: { ...optionalVar('bucket_arn'), required: true } },
        'aws-cloudwatch': { log_group_arn: optionalVar('log_group_arn') },
      },
      varDefsByDataStream: {
        waf: {
          inputs: ['aws-s3', 'aws-cloudwatch'],
          defaultEnabledInputs: ['aws-s3'],
          varDefsByInput: {
            'aws-s3': { bucket_arn: { ...optionalVar('bucket_arn'), required: true } },
            'aws-cloudwatch': { log_group_arn: optionalVar('log_group_arn') },
          },
        },
      },
    } as unknown as AwsServiceMatrixEntry;
    const map = new Map([['cloudtrail', wafEcfView]]);
    const withInputs = (
      enabledInputs: string[],
      varsByInput: Record<string, Record<string, string>>
    ) => ({
      cloudtrail: {
        enabledDataStreams: ['waf'],
        varsByDataStream: { waf: { enabledInputs, varsByInput } },
      },
    });

    // CloudWatch only, with a log group: nothing ECF can route.
    expect(
      getIncompleteInstances(
        instances,
        withInputs(['aws-cloudwatch'], { 'aws-cloudwatch': { log_group_arn: 'arn:lg' } }),
        map
      )
    ).toHaveLength(1);
    // Both selected: the S3 side decides, and its bucket ARN is missing.
    expect(
      getIncompleteInstances(
        instances,
        withInputs(['aws-s3', 'aws-cloudwatch'], { 'aws-cloudwatch': { log_group_arn: 'arn:lg' } }),
        map
      )
    ).toHaveLength(1);
    // Both selected with a bucket ARN: complete (the CloudWatch value is just preserved).
    expect(
      getIncompleteInstances(
        instances,
        withInputs(['aws-s3', 'aws-cloudwatch'], {
          'aws-s3': { bucket_arn: 'arn:b' },
          'aws-cloudwatch': { log_group_arn: 'arn:lg' },
        }),
        map
      )
    ).toEqual([]);
  });
});

describe('useServiceSettings — handleNext', () => {
  it('records the deployment method the settings were confirmed under, then continues', () => {
    const setServiceSettingsMethod = jest.fn();
    const onContinue = jest.fn();
    mockUseOnboardingFlow.mockReturnValue({
      servicesStep: { selectedServiceIds: ['guardduty'] },
      removeDeployInstance: jest.fn(),
      awsServicesMap: AWS_SERVICES_MAP,
      deploymentMethod: 'agent_based',
      setServiceSettingsMethod,
    } as unknown as ReturnType<typeof useOnboardingFlow>);

    const { result } = renderHook(() => useServiceSettings({ onContinue }));
    act(() => result.current.handleNext());

    expect(setServiceSettingsMethod).toHaveBeenCalledWith('agent_based');
    expect(onContinue).toHaveBeenCalledTimes(1);
  });
});

describe('useServiceSettings — integration name and description', () => {
  const policyService = makeEntry('svc_p', {
    deploymentMethods: [{ method: 'managed_integration', preferred: true }] as any,
  });
  const ecfOnlyService = makeEntry('svc_e', {
    deploymentMethods: [{ method: 'ecf', preferred: true }] as any,
  });

  const mockServices = (services: AwsServiceMatrixEntry[], deploymentMethod?: string) => {
    mockUseOnboardingFlow.mockReturnValue({
      deploymentMethod,
      servicesStep: { selectedServiceIds: services.map((s) => s.id) },
      removeDeployInstance: jest.fn(),
      awsServicesMap: new Map(services.map((s) => [s.id, s])),
    } as unknown as ReturnType<typeof useOnboardingFlow>);
  };

  it('prefills the next free Fleet-style name for the aws package', async () => {
    mockServices([policyService]);
    mockSendGetPackagePolicies.mockResolvedValue({
      data: { items: [{ name: 'aws-1' }, { name: 'aws-4' }] },
    });

    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    await waitFor(() => expect(result.current.integrationName).toBe('aws-5'));
    expect(mockSendGetPackagePolicies).toHaveBeenCalledWith(
      expect.objectContaining({ kuery: expect.stringContaining('package.name:aws') })
    );
  });

  it('prefills a lone non-aws package with its package in the name', async () => {
    mockServices([
      makeEntry('svc_b', {
        packageName: 'aws_bedrock',
        deploymentMethods: policyService.deploymentMethods,
      }),
    ]);
    mockSendGetPackagePolicies.mockResolvedValue({ data: { items: [{ name: 'aws-1' }] } });

    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    await waitFor(() => expect(result.current.integrationName).toBe('aws-2-aws_bedrock'));
    expect(result.current.bareNamePackage).toBe('aws_bedrock');
  });

  it('follows the selection while the name is untouched', async () => {
    const bedrock = makeEntry('svc_b', {
      packageName: 'aws_bedrock',
      deploymentMethods: policyService.deploymentMethods,
    });
    mockServices([bedrock]);
    const { result, rerender } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    await waitFor(() => expect(result.current.integrationName).toBe('aws-1-aws_bedrock'));

    mockServices([bedrock, policyService]);
    rerender();

    await waitFor(() => expect(result.current.integrationName).toBe('aws-1'));
    expect(result.current.bareNamePackage).toBe('aws');
  });

  it('keeps a name the user edited when the selection changes', async () => {
    const bedrock = makeEntry('svc_b', {
      packageName: 'aws_bedrock',
      deploymentMethods: policyService.deploymentMethods,
    });
    mockServices([bedrock]);
    const { result, rerender } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    await waitFor(() => expect(result.current.integrationName).toBe('aws-1-aws_bedrock'));
    act(() => result.current.setIntegrationName('my-bedrock'));

    mockServices([bedrock, policyService]);
    rerender();

    expect(result.current.integrationName).toBe('my-bedrock');
  });

  it('falls back to the first name when the policies cannot be listed', async () => {
    mockServices([policyService]);
    mockSendGetPackagePolicies.mockRejectedValue(new Error('network error'));

    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    await waitFor(() => expect(result.current.integrationName).toBe('aws-1'));
  });

  it('also looks at the policies of the selected packages for the next free name', async () => {
    mockServices([
      makeEntry('svc_b', {
        packageName: 'aws_bedrock',
        deploymentMethods: policyService.deploymentMethods,
      }),
    ]);
    mockSendGetPackagePolicies.mockResolvedValue({
      data: { items: [{ name: 'aws-1-aws_bedrock' }] },
    });

    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    await waitFor(() => expect(result.current.integrationName).toBe('aws-2-aws_bedrock'));
    const { kuery } = mockSendGetPackagePolicies.mock.calls[0][0];
    expect(kuery).toContain('package.name:aws_bedrock');
    expect(kuery).toContain('package.name:aws');
  });

  it('names the policies of ECF-only services after their package in agent-based mode', async () => {
    const ecfLogs = makeEntry('svc_l', {
      packageName: 'aws_logs',
      deploymentMethods: ecfOnlyService.deploymentMethods,
    });
    mockServices([ecfLogs], 'agent_based');

    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    await waitFor(() => expect(result.current.integrationName).toBe('aws-1-aws_logs'));
    expect(result.current.bareNamePackage).toBe('aws_logs');
  });

  it('leaves ECF-only services out of policy naming under managed integration', async () => {
    const ecfLogs = makeEntry('svc_l', {
      packageName: 'aws_logs',
      deploymentMethods: ecfOnlyService.deploymentMethods,
    });
    mockServices([ecfLogs], 'managed_integration');

    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    await waitFor(() => expect(result.current.integrationName).toBe('aws-1'));
    expect(result.current.bareNamePackage).toBe('aws');
  });

  it('counts OTel policies too when an ECS onboarding picks the next free name', async () => {
    mockServices([policyService]);
    // The OTel package names its policies `aws-<n>` as well, so they share the pool.
    mockSendGetPackagePolicies.mockResolvedValue({ data: { items: [{ name: 'aws-1' }] } });

    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    await waitFor(() => expect(result.current.integrationName).toBe('aws-2'));
    expect(mockSendGetPackagePolicies.mock.calls[0][0].kuery).toContain(
      'package.name:aws_cloudwatch_input_otel'
    );
  });

  it('needs no package suffix for the OTel package, the only one an OTel deploy uses', async () => {
    mockServices([
      makeEntry('svc_o', {
        packageName: 'aws_cloudwatch_input_otel',
        deploymentMethods: policyService.deploymentMethods,
      }),
    ]);

    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    await waitFor(() => expect(result.current.integrationName).toBe('aws-1'));
    expect(result.current.bareNamePackage).toBe('aws_cloudwatch_input_otel');
  });

  it('prefills ECF-only selections too, since the name describes the onboarding', async () => {
    mockServices([ecfOnlyService]);

    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    await waitFor(() => expect(result.current.integrationName).toBe('aws-1'));
  });

  it('keeps a name the user typed instead of prefilling over it', async () => {
    mockServices([policyService]);
    let resolveList: (value: unknown) => void = () => {};
    mockSendGetPackagePolicies.mockReturnValue(
      new Promise((resolve) => {
        resolveList = resolve;
      })
    );

    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    act(() => result.current.setIntegrationName('my-aws'));
    await act(async () => resolveList({ data: { items: [] } }));

    expect(result.current.integrationName).toBe('my-aws');
  });

  it('is not ready without an integration name, and ready once one is set', async () => {
    mockServices([policyService]);
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    await waitFor(() => expect(result.current.integrationName).toBe('aws-1'));
    act(() => result.current.setGlobalRegion('us-east-1'));
    expect(result.current.isReady).toBe(true);

    act(() => result.current.setIntegrationName('  '));
    expect(result.current.integrationNameError).toBeDefined();
    expect(result.current.isReady).toBe(false);
  });

  it('is not ready with a description over the limit', async () => {
    mockServices([policyService]);
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    await waitFor(() => expect(result.current.integrationName).toBe('aws-1'));
    act(() => result.current.setGlobalRegion('us-east-1'));

    act(() => result.current.setDescription('a'.repeat(2049)));

    expect(result.current.descriptionError).toBeDefined();
    expect(result.current.isReady).toBe(false);
  });

  it('is not ready with an invalid condition in agent-based mode', async () => {
    mockServices([policyService], 'agent_based');
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    await waitFor(() => expect(result.current.integrationName).toBe('aws-1'));
    act(() => result.current.setGlobalRegion('us-east-1'));

    act(() => result.current.setPolicySetting('condition', '${host.platform} =='));
    expect(result.current.conditionErrors).toBeDefined();
    expect(result.current.isReady).toBe(false);

    act(() => result.current.setPolicySetting('condition', '${host.platform} == "linux"'));
    expect(result.current.conditionErrors).toBeUndefined();
    expect(result.current.isReady).toBe(true);
  });

  it('ignores a condition kept from agent-based mode under managed integration', async () => {
    mockServices([policyService], 'managed_integration');
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    await waitFor(() => expect(result.current.integrationName).toBe('aws-1'));
    act(() => result.current.setGlobalRegion('us-east-1'));

    act(() => result.current.setPolicySetting('condition', '${host.platform} =='));

    expect(result.current.conditionErrors).toBeUndefined();
    expect(result.current.isReady).toBe(true);
  });

  it('requires a name for ECF-only selections too', () => {
    mockServices([ecfOnlyService]);
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    act(() => result.current.setGlobalRegion('us-east-1'));
    act(() => result.current.setIntegrationName(' '));

    expect(result.current.integrationNameError).toBeDefined();
    expect(result.current.isReady).toBe(false);
  });

  describe('saving to the onboarding record on Next', () => {
    const withDeployment = (onboardingDeploymentId?: string) => {
      mockUseOnboardingFlow.mockReturnValue({
        servicesStep: { selectedServiceIds: [policyService.id] },
        removeDeployInstance: jest.fn(),
        awsServicesMap: new Map([[policyService.id, policyService]]),
        setServiceSettingsMethod: jest.fn(),
        detectAndReviewStep: { onboardingDeploymentId },
      } as unknown as ReturnType<typeof useOnboardingFlow>);
    };

    it('saves the name and description when a deployment exists', async () => {
      withDeployment('dep-1');
      const onContinue = jest.fn();
      const { result } = renderHook(() => useServiceSettings({ onContinue }));
      await waitFor(() => expect(result.current.integrationName).toBe('aws-1'));
      act(() => result.current.setIntegrationName(' my-aws '));
      act(() => result.current.setDescription('Production'));

      act(() => result.current.handleNext());

      expect(mockUpdateDeployment).toHaveBeenCalledWith('dep-1', {
        integrationName: 'my-aws',
        description: 'Production',
      });
      expect(onContinue).toHaveBeenCalled();
    });

    it('does not save the instances, which describe the last deploy and are saved only with one', async () => {
      withDeployment('dep-1');
      const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
      await waitFor(() => expect(result.current.integrationName).toBe('aws-1'));
      // A duplicate added in this step is not deployed yet: it must not come back on resume.
      act(() => result.current.addDuplicate(policyService.id, 'svc_p [Duplicate]', {}, []));
      expect(result.current.instances).toHaveLength(2);

      act(() => result.current.handleNext());

      expect(mockUpdateDeployment).toHaveBeenCalledWith('dep-1', {
        integrationName: 'aws-1',
        description: null,
      });
    });

    it('leaves the switch to the deploy, so it stays paired with the namespace', async () => {
      withDeployment('dep-1');
      const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
      await waitFor(() => expect(result.current.integrationName).toBe('aws-1'));
      act(() => result.current.setNamespace('prod'));
      act(() => result.current.setDedicatedNamespaceTemplates(true));

      act(() => result.current.handleNext());

      expect(mockUpdateDeployment.mock.calls[0][1]).not.toHaveProperty(
        'dedicatedNamespaceTemplates'
      );
    });

    describe('turning the switch off', () => {
      it('is saved at once on an existing deployment, so reopening it does not turn the switch back on', async () => {
        withDeployment('dep-1');
        const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
        await waitFor(() => expect(result.current.integrationName).toBe('aws-1'));
        act(() => result.current.setNamespace('prod'));
        act(() => result.current.setDedicatedNamespaceTemplates(true));
        expect(mockUpdateDeployment).not.toHaveBeenCalled();

        act(() => result.current.setDedicatedNamespaceTemplates(false));

        expect(mockUpdateDeployment).toHaveBeenCalledTimes(1);
        expect(mockUpdateDeployment).toHaveBeenCalledWith('dep-1', {
          dedicatedNamespaceTemplates: false,
        });
      });

      it('writes nothing before the first deploy has created the record', async () => {
        withDeployment(undefined);
        const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
        await waitFor(() => expect(result.current.integrationName).toBe('aws-1'));
        act(() => result.current.setNamespace('prod'));

        act(() => result.current.setDedicatedNamespaceTemplates(true));
        act(() => result.current.setDedicatedNamespaceTemplates(false));

        expect(mockUpdateDeployment).not.toHaveBeenCalled();
      });
    });

    it('leaves the namespace to the deploy, so a change is still detected as drift', async () => {
      withDeployment('dep-1');
      const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
      await waitFor(() => expect(result.current.integrationName).toBe('aws-1'));
      act(() => result.current.setNamespace('prod'));

      act(() => result.current.handleNext());

      expect(mockUpdateDeployment.mock.calls[0][1]).not.toHaveProperty('namespace');
    });

    it('writes nothing before the first deploy has created the record', async () => {
      withDeployment(undefined);
      const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
      await waitFor(() => expect(result.current.integrationName).toBe('aws-1'));

      act(() => result.current.handleNext());

      expect(mockUpdateDeployment).not.toHaveBeenCalled();
    });
  });
});

// --- proxy URL ---

describe('useServiceSettings — proxy URL', () => {
  const withProxy = makeEntry('svc_p', {
    dataStreams: [],
    declaresProxyUrl: true,
    deploymentMethods: [{ method: 'managed_integration', preferred: true }],
  });
  const withoutProxy = makeEntry('svc_n', {
    dataStreams: [],
    declaresProxyUrl: false,
    deploymentMethods: [{ method: 'managed_integration', preferred: true }],
  });
  const ecfOnly = makeEntry('svc_e', {
    dataStreams: [],
    declaresProxyUrl: true,
    deploymentMethods: [{ method: 'ecf', preferred: true }],
  });

  const render = (
    deploymentMethod: 'agent_based' | 'managed_integration' | 'ecf',
    entries: AwsServiceMatrixEntry[]
  ) => {
    mockUseOnboardingFlow.mockReturnValue({
      servicesStep: { selectedServiceIds: entries.map((e) => e.id) },
      removeDeployInstance: jest.fn(),
      awsServicesMap: new Map(entries.map((e) => [e.id, e])),
      deploymentMethod,
      setServiceSettingsMethod: jest.fn(),
    } as unknown as ReturnType<typeof useOnboardingFlow>);
    return renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
  };

  const makeReady = (result: ReturnType<typeof render>['result']) => {
    act(() => result.current.setGlobalRegion('us-east-1'));
    act(() => result.current.setIntegrationName('my-aws'));
  };

  it.each(['agent_based', 'managed_integration'] as const)(
    'is offered for %s when a selected package declares it',
    (method) => {
      expect(render(method, [withProxy]).result.current.isProxyUrlSupported).toBe(true);
    }
  );

  it('is not offered for ECF', () => {
    expect(render('ecf', [withProxy]).result.current.isProxyUrlSupported).toBe(false);
  });

  it('is not offered when no selected package declares it', () => {
    expect(render('agent_based', [withoutProxy]).result.current.isProxyUrlSupported).toBe(false);
  });

  it('is offered when only one of several selected packages declares it', () => {
    expect(
      render('managed_integration', [withoutProxy, withProxy]).result.current.isProxyUrlSupported
    ).toBe(true);
  });

  it('ignores an ECF-only service under managed integration', () => {
    expect(render('managed_integration', [ecfOnly]).result.current.isProxyUrlSupported).toBe(false);
  });

  it('reports an invalid URL and is not ready', () => {
    const { result } = render('agent_based', [withProxy]);
    makeReady(result);
    expect(result.current.isReady).toBe(true);

    act(() => result.current.setPolicySetting('proxy_url', 'ftp://proxy'));

    expect(result.current.proxyUrlError).toBeDefined();
    expect(result.current.isReady).toBe(false);
  });

  it('is ready again once the URL is valid or cleared', () => {
    const { result } = render('agent_based', [withProxy]);
    makeReady(result);
    act(() => result.current.setPolicySetting('proxy_url', 'not a url'));
    expect(result.current.isReady).toBe(false);

    act(() => result.current.setPolicySetting('proxy_url', 'http://proxy:3128'));
    expect(result.current.proxyUrlError).toBeUndefined();
    expect(result.current.isReady).toBe(true);

    act(() => result.current.setPolicySetting('proxy_url', ''));
    expect(result.current.isReady).toBe(true);
  });

  it('does not block Continue with a leftover invalid value where the field is hidden', () => {
    const { result } = render('ecf', [withProxy]);
    makeReady(result);
    act(() => result.current.setPolicySetting('proxy_url', 'ftp://proxy'));

    expect(result.current.proxyUrlError).toBeUndefined();
    expect(result.current.isReady).toBe(true);
  });
});

describe('useServiceSettings — dedicated index template choice', () => {
  const makeService = (id: string) =>
    makeEntry(id, {
      dataStreams: [id],
      inputs: ['aws-s3'],
      defaultEnabledInputs: ['aws-s3'],
      varDefsByInput: {},
      varDefsByDataStream: {
        [id]: { inputs: ['aws-s3'], defaultEnabledInputs: ['aws-s3'], varDefsByInput: {} },
      },
    });
  const fields = { svc_a: { enabledInputs: ['aws-s3'], varsByInput: {} } };

  beforeEach(() => {
    mockUseSessionStorage.mockImplementation((_key: string, initial: unknown) => useState(initial));
    mockUseOnboardingFlow.mockReturnValue({
      servicesStep: { selectedServiceIds: ['svc_a', 'svc_b'] },
      removeDeployInstance: jest.fn(),
      awsServicesMap: new Map([
        ['svc_a', makeService('svc_a')],
        ['svc_b', makeService('svc_b')],
      ]),
    } as unknown as ReturnType<typeof useOnboardingFlow>);
  });

  it('writes the choice to every service of the policy in one update', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    act(() =>
      result.current.setServiceFieldsAndInputs('svc_a', fields, ['svc_a'], undefined, undefined, {
        instanceIds: ['svc_a', 'svc_b'],
        enabled: false,
      })
    );

    expect(result.current.getServiceVars('svc_a').createDatasetTemplates).toBe(false);
    expect(result.current.getServiceVars('svc_b').createDatasetTemplates).toBe(false);
  });

  it('keeps the choice when the fields are saved again without changing it', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
    act(() =>
      result.current.setServiceFieldsAndInputs('svc_a', fields, ['svc_a'], undefined, undefined, {
        instanceIds: ['svc_a'],
        enabled: false,
      })
    );

    act(() => result.current.setServiceFieldsAndInputs('svc_a', fields, ['svc_a']));

    expect(result.current.getServiceVars('svc_a').createDatasetTemplates).toBe(false);
  });

  it('leaves a service outside the policy alone', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    act(() =>
      result.current.setServiceFieldsAndInputs('svc_a', fields, ['svc_a'], undefined, undefined, {
        instanceIds: ['svc_a'],
        enabled: false,
      })
    );

    expect(result.current.getServiceVars('svc_b').createDatasetTemplates).toBeUndefined();
  });

  it('gives a duplicate its own choice', () => {
    const { result } = renderHook(() => useServiceSettings({ onContinue: jest.fn() }));

    act(() => result.current.addDuplicate('svc_a', 'svc_a [Duplicate]', {}, [], undefined, false));

    expect(result.current.getServiceVars('svc_a__dup-1').createDatasetTemplates).toBe(false);
    expect(result.current.getServiceVars('svc_a').createDatasetTemplates).toBeUndefined();
  });
});

// --- reroute permissions ---

describe('useServiceSettings — reroute permissions', () => {
  const regular = makeEntry('svc_r', {
    dataStreams: [],
    deploymentMethods: [{ method: 'managed_integration', preferred: true }],
  });
  const ecfOnly = makeEntry('svc_e', {
    dataStreams: [],
    deploymentMethods: [{ method: 'ecf', preferred: true }],
  });

  const render = (
    deploymentMethod: 'agent_based' | 'managed_integration' | 'ecf',
    entries: AwsServiceMatrixEntry[]
  ) => {
    mockUseOnboardingFlow.mockReturnValue({
      servicesStep: { selectedServiceIds: entries.map((e) => e.id) },
      removeDeployInstance: jest.fn(),
      awsServicesMap: new Map(entries.map((e) => [e.id, e])),
      deploymentMethod,
      setServiceSettingsMethod: jest.fn(),
    } as unknown as ReturnType<typeof useOnboardingFlow>);
    return renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
  };

  it.each(['agent_based', 'managed_integration'] as const)('is offered for %s', (method) => {
    expect(render(method, [regular]).result.current.isReroutePermissionsSupported).toBe(true);
  });

  it('is not offered for ECF', () => {
    expect(render('ecf', [regular]).result.current.isReroutePermissionsSupported).toBe(false);
  });

  it('is not offered under managed integration when every service is ECF-only', () => {
    expect(
      render('managed_integration', [ecfOnly]).result.current.isReroutePermissionsSupported
    ).toBe(false);
  });

  it('is offered under managed integration when one service of several gets a policy', () => {
    expect(
      render('managed_integration', [ecfOnly, regular]).result.current.isReroutePermissionsSupported
    ).toBe(true);
  });

  it('is offered under agent-based for an ECF-only service, which agent-based deploys too', () => {
    expect(render('agent_based', [ecfOnly]).result.current.isReroutePermissionsSupported).toBe(
      true
    );
  });

  it('does not block Continue with a leftover invalid value where the field is hidden', () => {
    const { result } = render('managed_integration', [ecfOnly]);
    act(() => result.current.setGlobalRegion('us-east-1'));
    act(() => result.current.setIntegrationName('my-aws'));
    act(() => result.current.setPolicySetting('additional_datastreams_permissions', ['foo-bar']));

    expect(result.current.reroutePermissionsError).toBeUndefined();
    expect(result.current.isReady).toBe(true);
  });

  it('reads a wrong-typed saved value as no permissions instead of throwing', () => {
    const { result } = render('agent_based', [regular]);
    act(() => result.current.setGlobalRegion('us-east-1'));
    act(() => result.current.setIntegrationName('my-aws'));
    // The saved object allows a plain string for any key, so an API write can leave one here.
    act(() =>
      result.current.setPolicySetting(
        'additional_datastreams_permissions',
        'logs-a-default' as unknown as string[]
      )
    );

    expect(result.current.reroutePermissions).toEqual([]);
    expect(result.current.reroutePermissionsError).toBeUndefined();
    expect(result.current.isReady).toBe(true);
  });

  it('blocks Continue with an invalid value where the field is shown', () => {
    const { result } = render('agent_based', [regular]);
    act(() => result.current.setGlobalRegion('us-east-1'));
    act(() => result.current.setIntegrationName('my-aws'));
    act(() => result.current.setPolicySetting('additional_datastreams_permissions', ['foo-bar']));

    expect(result.current.reroutePermissionsError).toBeDefined();
    expect(result.current.isReady).toBe(false);
  });
});

// --- custom fields ---

describe('useServiceSettings — custom fields', () => {
  const regular = makeEntry('svc_r', {
    dataStreams: [],
    deploymentMethods: [{ method: 'managed_integration', preferred: true }],
  });
  const ecfOnly = makeEntry('svc_e', {
    dataStreams: [],
    deploymentMethods: [{ method: 'ecf', preferred: true }],
  });

  const render = (
    deploymentMethod: 'agent_based' | 'managed_integration' | 'ecf',
    entries: AwsServiceMatrixEntry[]
  ) => {
    mockUseOnboardingFlow.mockReturnValue({
      servicesStep: { selectedServiceIds: entries.map((e) => e.id) },
      removeDeployInstance: jest.fn(),
      awsServicesMap: new Map(entries.map((e) => [e.id, e])),
      deploymentMethod,
      setServiceSettingsMethod: jest.fn(),
    } as unknown as ReturnType<typeof useOnboardingFlow>);
    return renderHook(() => useServiceSettings({ onContinue: jest.fn() }));
  };

  const fill = (result: ReturnType<typeof render>['result']) => {
    act(() => result.current.setGlobalRegion('us-east-1'));
    act(() => result.current.setIntegrationName('my-aws'));
  };

  it('is offered under managed integration only', () => {
    expect(render('managed_integration', [regular]).result.current.isCustomFieldsSupported).toBe(
      true
    );
    expect(render('agent_based', [regular]).result.current.isCustomFieldsSupported).toBe(false);
    expect(render('ecf', [regular]).result.current.isCustomFieldsSupported).toBe(false);
  });

  it('is not offered under managed integration when every service is ECF-only', () => {
    expect(render('managed_integration', [ecfOnly]).result.current.isCustomFieldsSupported).toBe(
      false
    );
  });

  it('flags ECF services next to services that get a policy, which ignore the fields', () => {
    expect(
      render('managed_integration', [regular, ecfOnly]).result.current
        .hasServicesIgnoringCustomFields
    ).toBe(true);
    expect(
      render('managed_integration', [regular]).result.current.hasServicesIgnoringCustomFields
    ).toBe(false);
  });

  it('does not block Continue with a leftover invalid value where the field is hidden', () => {
    const { result } = render('agent_based', [regular]);
    fill(result);
    act(() =>
      result.current.setPolicySetting(
        'global_data_tags',
        JSON.stringify([{ name: 'my team', value: '' }])
      )
    );

    expect(result.current.customFieldsErrors).toBeUndefined();
    expect(result.current.isReady).toBe(true);
  });

  it('blocks Continue with an invalid field where the field is shown, and unblocks once fixed', () => {
    const { result } = render('managed_integration', [regular]);
    fill(result);
    act(() =>
      result.current.setPolicySetting(
        'global_data_tags',
        JSON.stringify([{ name: 'my team', value: 'a' }])
      )
    );
    expect(result.current.customFieldsErrors).toBeDefined();
    expect(result.current.isReady).toBe(false);

    act(() =>
      result.current.setPolicySetting(
        'global_data_tags',
        JSON.stringify([{ name: 'team', value: 'a' }])
      )
    );
    expect(result.current.customFieldsErrors).toBeUndefined();
    expect(result.current.isReady).toBe(true);
  });

  it('reads a wrong-typed saved value as no fields instead of throwing', () => {
    const { result } = render('managed_integration', [regular]);
    fill(result);
    act(() => result.current.setPolicySetting('global_data_tags', 'not json'));

    expect(result.current.customFields).toEqual([]);
    expect(result.current.isReady).toBe(true);
  });
});
