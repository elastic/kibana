/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';

import type { NewPackagePolicy, PackageInfo, RegistryVarGroup } from '../../../../../types';
import {
  sendUpdateCloudConnector,
  sendVerifyCloudConnectorIacKey,
} from '../../../../../../../hooks/use_request/cloud_connector';

import { useIdentityFederationSaveGate } from './use_identity_federation_save_gate';

jest.mock('../../../../../../../hooks/use_request/cloud_connector', () => ({
  sendUpdateCloudConnector: jest.fn(),
  sendVerifyCloudConnectorIacKey: jest.fn(),
}));

const mockUpdate = jest.mocked(sendUpdateCloudConnector);
const mockVerify = jest.mocked(sendVerifyCloudConnectorIacKey);

const varGroups: RegistryVarGroup[] = [
  {
    name: 'credential_type',
    title: 'Setup Access',
    selector_title: 'Preferred method',
    options: [
      {
        name: 'identity_federation',
        title: 'Identity Federation',
        provider: 'aws',
        vars: ['role_arn'],
      },
      { name: 'direct_access_key', title: 'Direct Access Keys', vars: [] },
    ],
  },
];
const federationSelected = { credential_type: 'identity_federation' };
const packageInfo = { name: 'aws', var_groups: varGroups } as unknown as PackageInfo;
const guardDutyInputs = [
  { type: 'httpjson', enabled: true, policy_template: 'guardduty', streams: [] },
] as unknown as NewPackagePolicy['inputs'];
const guardDutyIntegrations = [
  { name: 'aws', policyTemplates: [{ name: 'guardduty', enabledInputs: ['httpjson'] }] },
];
const packagePolicy = (cloudConnectorId?: string): NewPackagePolicy =>
  ({
    name: 'aws-1',
    namespace: 'default',
    enabled: true,
    policy_ids: [],
    inputs: guardDutyInputs,
    cloud_connector_id: cloudConnectorId,
  }) as unknown as NewPackagePolicy;

type Params = Parameters<typeof useIdentityFederationSaveGate>[0];
const baseParams: Params = {
  packageInfo,
  packagePolicy: packagePolicy('connector-1'),
  varGroups,
  varGroupSelections: federationSelected,
  isAgentless: true,
  isDefineStepReplaced: false,
  disabledIdentityFederationProviders: [],
};

// The edit page passes the policy as saved; the form starts from it.
const editParams: Params = {
  ...baseParams,
  isEditPage: true,
  savedPackagePolicy: packagePolicy('connector-1'),
};

describe('useIdentityFederationSaveGate', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUpdate.mockResolvedValue({ data: {}, error: null } as any);
    mockVerify.mockResolvedValue({ data: {}, error: null } as any);
  });

  describe('provider', () => {
    it('is aws for an agentless policy with the aws option selected', () => {
      const { result } = renderHook(() => useIdentityFederationSaveGate(baseParams));

      expect(result.current.identityFederationProvider).toBe('aws');
    });

    it('is undefined on create when the release flag disables aws', () => {
      const { result } = renderHook(() =>
        useIdentityFederationSaveGate({
          ...baseParams,
          disabledIdentityFederationProviders: ['aws'],
        })
      );

      expect(result.current.identityFederationProvider).toBeUndefined();
    });

    it('stays aws on the edit page when the release flag disables aws', () => {
      const { result } = renderHook(() =>
        useIdentityFederationSaveGate({
          ...baseParams,
          disabledIdentityFederationProviders: ['aws'],
          isEditPage: true,
        })
      );

      expect(result.current.identityFederationProvider).toBe('aws');
    });

    it.each([
      ['not agentless', { isAgentless: false }],
      ['the define step is replaced', { isDefineStepReplaced: true }],
      [
        'another option is selected',
        { varGroupSelections: { credential_type: 'direct_access_key' } },
      ],
    ])('is undefined when %s, on create and edit', (_, overrides) => {
      for (const isEditPage of [false, true]) {
        const { result } = renderHook(() =>
          useIdentityFederationSaveGate({ ...baseParams, ...overrides, isEditPage })
        );
        expect(result.current.identityFederationProvider).toBeUndefined();
      }
    });
  });

  describe('identityFederation prop', () => {
    it('carries the provider and the callbacks', () => {
      const { result } = renderHook(() =>
        useIdentityFederationSaveGate({ ...baseParams, isEditPage: true })
      );

      expect(result.current.identityFederation).toEqual({
        provider: 'aws',
        onReadyChange: result.current.onIdentityFederationReadyChange,
        onIacTemplateRecorded: result.current.onIacTemplateRecorded,
        onCallbackWaitingChange: result.current.onCallbackWaitingChange,
        isCallbackWaiting: false,
        hasNoEnabledInputs: false,
        isIacUpdateOptional: false,
        newIdentityLaunch: undefined,
        onNewIdentityLaunchChange: expect.any(Function),
        newIdentityDraft: undefined,
        onNewIdentityDraftChange: expect.any(Function),
      });
    });

    // Save is not held on the check while an edit keeps its identity and inputs, so the setup
    // says an update is available rather than required.
    it('marks the stack update optional while an edit keeps its identity and inputs', () => {
      const { result, rerender } = renderHook((params) => useIdentityFederationSaveGate(params), {
        initialProps: editParams,
      });

      expect(result.current.identityFederation?.isIacUpdateOptional).toBe(true);

      rerender({ ...editParams, packagePolicy: packagePolicy('connector-2') });

      expect(result.current.identityFederation?.isIacUpdateOptional).toBe(false);
    });

    it('never marks the stack update optional on create', () => {
      const { result } = renderHook(() => useIdentityFederationSaveGate(baseParams));

      expect(result.current.identityFederation?.isIacUpdateOptional).toBe(false);
    });

    it('is undefined without a provider', () => {
      const { result } = renderHook(() =>
        useIdentityFederationSaveGate({ ...baseParams, isAgentless: false })
      );

      expect(result.current.identityFederation).toBeUndefined();
    });
  });

  describe('Save gate', () => {
    it('blocks until the setup reports ready', () => {
      const { result } = renderHook(() => useIdentityFederationSaveGate(baseParams));
      expect(result.current.isIdentityFederationSaveBlocked).toBe(true);

      act(() => result.current.onIdentityFederationReadyChange(true));

      expect(result.current.isIdentityFederationSaveBlocked).toBe(false);
    });

    it('blocks while a ready identity is not on the policy', () => {
      const { result } = renderHook(() =>
        useIdentityFederationSaveGate({ ...baseParams, packagePolicy: packagePolicy(undefined) })
      );

      act(() => result.current.onIdentityFederationReadyChange(true));

      expect(result.current.isIdentityFederationSaveBlocked).toBe(true);
    });

    it('never blocks without a provider', () => {
      const { result } = renderHook(() =>
        useIdentityFederationSaveGate({ ...baseParams, isAgentless: false })
      );

      expect(result.current.isIdentityFederationSaveBlocked).toBe(false);
    });

    // An edit that keeps the identity and the enabled inputs (a rename, a namespace change) saves
    // even when the identity's template is out of date: nothing it collects changes.
    it('lets an edit save while the identity and inputs are as loaded, whatever the check says', () => {
      const { result } = renderHook(() => useIdentityFederationSaveGate(editParams));

      act(() => result.current.onIdentityFederationReadyChange(false));

      expect(result.current.isIdentityFederationSaveBlocked).toBe(false);
    });

    // The edit form starts as an empty policy and is filled once the saved one loads.
    it('compares with the saved policy, not with the form before it loaded', () => {
      const { result, rerender } = renderHook((params) => useIdentityFederationSaveGate(params), {
        initialProps: {
          ...editParams,
          packagePolicy: { ...packagePolicy(undefined), inputs: [] },
        } as Params,
      });

      rerender(editParams);
      act(() => result.current.onIdentityFederationReadyChange(false));

      expect(result.current.isIdentityFederationSaveBlocked).toBe(false);
    });

    // The upgrade page edits the saved policy (old package version) with the new version's form.
    it('lets an upgrade save when the new version keeps the same inputs, whatever the check says', () => {
      // The edit page passes the whole saved policy, which carries the old package version.
      const savedOnOldVersion: NewPackagePolicy = {
        ...packagePolicy('connector-1'),
        package: { name: 'aws', title: 'AWS', version: '2.0.0' },
      };
      const { result } = renderHook(() =>
        useIdentityFederationSaveGate({
          ...editParams,
          packageInfo: { ...packageInfo, version: '3.0.0' } as PackageInfo,
          packagePolicy: {
            ...packagePolicy('connector-1'),
            package: { name: 'aws', title: 'AWS', version: '3.0.0' },
          },
          savedPackagePolicy: savedOnOldVersion,
        })
      );

      act(() => result.current.onIdentityFederationReadyChange(false));

      expect(result.current.isIdentityFederationSaveBlocked).toBe(false);
      expect(result.current.identityFederation?.isIacUpdateOptional).toBe(true);
    });

    it('blocks an edit on the check once the enabled inputs change', () => {
      const { result, rerender } = renderHook((params) => useIdentityFederationSaveGate(params), {
        initialProps: editParams,
      });
      const withBilling = {
        ...packagePolicy('connector-1'),
        inputs: [
          ...guardDutyInputs,
          { type: 'aws/metrics', enabled: true, policy_template: 'billing', streams: [] },
        ],
      } as unknown as NewPackagePolicy;

      rerender({ ...editParams, packagePolicy: withBilling });
      act(() => result.current.onIdentityFederationReadyChange(false));

      expect(result.current.isIdentityFederationSaveBlocked).toBe(true);
    });

    it('blocks an edit on the check once another identity is selected', () => {
      const { result, rerender } = renderHook((params) => useIdentityFederationSaveGate(params), {
        initialProps: editParams,
      });

      rerender({ ...editParams, packagePolicy: packagePolicy('connector-2') });
      act(() => result.current.onIdentityFederationReadyChange(false));

      expect(result.current.isIdentityFederationSaveBlocked).toBe(true);
    });
  });

  describe('no input enabled', () => {
    const allOff = {
      ...packagePolicy('connector-1'),
      inputs: guardDutyInputs.map((input) => ({ ...input, enabled: false })),
    } as NewPackagePolicy;

    it('blocks Save on create and says why', () => {
      const { result } = renderHook(() =>
        useIdentityFederationSaveGate({ ...baseParams, packagePolicy: allOff })
      );
      act(() => result.current.onIdentityFederationReadyChange(true));

      expect(result.current.isIdentityFederationSaveBlocked).toBe(true);
      expect(result.current.identityFederation?.hasNoEnabledInputs).toBe(true);
    });

    // Turning every input off pauses collection, as elsewhere in Fleet; the identity is re-checked
    // after the save.
    it('lets an edit with every input off save, and says collection is paused', () => {
      const { result } = renderHook(() =>
        useIdentityFederationSaveGate({ ...baseParams, packagePolicy: allOff, isEditPage: true })
      );
      act(() => result.current.onIdentityFederationReadyChange(true));

      expect(result.current.isIdentityFederationSaveBlocked).toBe(false);
      expect(result.current.identityFederation?.hasNoEnabledInputs).toBe(true);
    });

    it('does not block once an input is enabled', () => {
      const { result } = renderHook(() => useIdentityFederationSaveGate(baseParams));
      act(() => result.current.onIdentityFederationReadyChange(true));

      expect(result.current.isIdentityFederationSaveBlocked).toBe(false);
      expect(result.current.identityFederation?.hasNoEnabledInputs).toBe(false);
    });
  });

  describe('input toggle lock', () => {
    it('tells the setup it is waiting, so the credential choice locks with the inputs', () => {
      const { result } = renderHook(() => useIdentityFederationSaveGate(baseParams));
      expect(result.current.identityFederation?.isCallbackWaiting).toBe(false);

      act(() => result.current.identityFederation?.onCallbackWaitingChange?.(true));
      expect(result.current.identityFederation?.isCallbackWaiting).toBe(true);
    });

    it('locks the inputs while the setup waits on the stack, and unlocks after', () => {
      const { result } = renderHook(() => useIdentityFederationSaveGate(baseParams));
      expect(result.current.isInputToggleLocked).toBe(false);

      act(() => result.current.identityFederation?.onCallbackWaitingChange?.(true));
      expect(result.current.isInputToggleLocked).toBe(true);

      act(() => result.current.identityFederation?.onCallbackWaitingChange?.(false));
      expect(result.current.isInputToggleLocked).toBe(false);
    });

    it('unlocks when the identity federation setup goes away', () => {
      const { result, rerender } = renderHook((params) => useIdentityFederationSaveGate(params), {
        initialProps: baseParams,
      });
      act(() => result.current.identityFederation?.onCallbackWaitingChange?.(true));

      rerender({ ...baseParams, isAgentless: false });

      expect(result.current.isInputToggleLocked).toBe(false);
    });
  });

  describe('new identity launch', () => {
    const launch = {
      integrationsKey: JSON.stringify(guardDutyIntegrations),
      iac: { iac_key: 'sha256:launched' },
      connectorName: 'my-identity',
    };

    it('holds the last launch for the setup, across input changes, until the setup clears it', () => {
      const { result, rerender } = renderHook((params) => useIdentityFederationSaveGate(params), {
        initialProps: baseParams,
      });
      expect(result.current.identityFederation?.newIdentityLaunch).toBeUndefined();

      act(() => result.current.identityFederation?.onNewIdentityLaunchChange?.(launch));
      rerender({ ...baseParams, packagePolicy: { ...packagePolicy('connector-1'), inputs: [] } });
      expect(result.current.identityFederation?.newIdentityLaunch).toEqual(launch);

      act(() => result.current.identityFederation?.onNewIdentityLaunchChange?.(undefined));
      expect(result.current.identityFederation?.newIdentityLaunch).toBeUndefined();
    });

    it('drops the launch when the identity federation setup goes away', () => {
      const { result, rerender } = renderHook((params) => useIdentityFederationSaveGate(params), {
        initialProps: baseParams,
      });
      act(() => result.current.identityFederation?.onNewIdentityLaunchChange?.(launch));

      rerender({ ...baseParams, isAgentless: false });
      rerender(baseParams);

      expect(result.current.identityFederation?.newIdentityLaunch).toBeUndefined();
    });
  });

  describe('new identity draft', () => {
    const draft = {
      connectorName: 'typed-identity',
      roleArn: '',
      stackArn: '',
      tabId: 'new-connection',
    };

    it('holds what the user typed on New Identity across input changes', () => {
      const { result, rerender } = renderHook((params) => useIdentityFederationSaveGate(params), {
        initialProps: baseParams,
      });
      expect(result.current.identityFederation?.newIdentityDraft).toBeUndefined();

      act(() => result.current.identityFederation?.onNewIdentityDraftChange?.(draft));
      rerender({ ...baseParams, packagePolicy: { ...packagePolicy('connector-1'), inputs: [] } });

      expect(result.current.identityFederation?.newIdentityDraft).toEqual(draft);
    });

    it('drops the draft when the identity federation setup goes away', () => {
      const { result, rerender } = renderHook((params) => useIdentityFederationSaveGate(params), {
        initialProps: baseParams,
      });
      act(() => result.current.identityFederation?.onNewIdentityDraftChange?.(draft));

      rerender({ ...baseParams, isAgentless: false });
      rerender(baseParams);

      expect(result.current.identityFederation?.newIdentityDraft).toBeUndefined();
    });
  });

  describe('persistRecordedIacTemplateAfterSave', () => {
    const rendered = {
      iac_key: 'sha256:updated',
      iac_blueprint_id: 'aws/workload_identity_federation',
      iac_blueprint_version: '1.4.0',
    };

    it('writes a template launched for a policy saved with every input off', async () => {
      const onError = jest.fn();
      const allOff = {
        ...packagePolicy('connector-1'),
        inputs: guardDutyInputs.map((input) => ({ ...input, enabled: false })),
      } as NewPackagePolicy;
      const { result } = renderHook(() =>
        useIdentityFederationSaveGate({ ...baseParams, packagePolicy: allOff, isEditPage: true })
      );

      act(() =>
        result.current.onIacTemplateRecorded(rendered, {
          cloudConnectorId: 'connector-1',
          integrations: [],
        })
      );
      await act(() => result.current.persistRecordedIacTemplateAfterSave(onError));

      expect(mockUpdate).toHaveBeenCalledWith('connector-1', rendered);
      expect(onError).not.toHaveBeenCalled();
    });

    it('writes a template recorded for the saved identity and inputs', async () => {
      const onError = jest.fn();
      const { result } = renderHook(() => useIdentityFederationSaveGate(baseParams));

      act(() =>
        result.current.onIacTemplateRecorded(rendered, {
          cloudConnectorId: 'connector-1',
          integrations: guardDutyIntegrations,
        })
      );
      await act(() => result.current.persistRecordedIacTemplateAfterSave(onError));

      expect(mockUpdate).toHaveBeenCalledWith('connector-1', rendered);
      expect(onError).not.toHaveBeenCalled();
    });

    it('reports a template held for the current identity and inputs', () => {
      const { result } = renderHook(() => useIdentityFederationSaveGate(baseParams));
      expect(result.current.hasRecordedIacTemplate).toBe(false);

      act(() =>
        result.current.onIacTemplateRecorded(rendered, {
          cloudConnectorId: 'connector-1',
          integrations: guardDutyIntegrations,
        })
      );

      expect(result.current.hasRecordedIacTemplate).toBe(true);
    });

    it('drops a template recorded for another identity', async () => {
      const { result } = renderHook(() => useIdentityFederationSaveGate(baseParams));

      act(() =>
        result.current.onIacTemplateRecorded(rendered, {
          cloudConnectorId: 'connector-2',
          integrations: guardDutyIntegrations,
        })
      );
      await act(() => result.current.persistRecordedIacTemplateAfterSave(jest.fn()));

      expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('writes nothing without a provider', async () => {
      const { result } = renderHook(() =>
        useIdentityFederationSaveGate({ ...baseParams, isAgentless: false })
      );

      await act(() => result.current.persistRecordedIacTemplateAfterSave(jest.fn()));

      expect(mockUpdate).not.toHaveBeenCalled();
      expect(mockVerify).not.toHaveBeenCalled();
    });

    // Inputs turned off, or another identity chosen, leave an identity granting more than its
    // policies need; the daily IaC check records that, so nothing is checked after the save.
    it('does not re-check the identity after an edit save that launched no update', async () => {
      const { result } = renderHook(() => useIdentityFederationSaveGate(editParams));

      act(() => result.current.onIdentityFederationReadyChange(false));
      await act(() => result.current.persistRecordedIacTemplateAfterSave(jest.fn()));

      expect(mockVerify).not.toHaveBeenCalled();
      expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('does not re-check after a create save that launched no update', async () => {
      const { result } = renderHook(() => useIdentityFederationSaveGate(baseParams));

      await act(() => result.current.persistRecordedIacTemplateAfterSave(jest.fn()));

      expect(mockVerify).not.toHaveBeenCalled();
    });
  });
});
