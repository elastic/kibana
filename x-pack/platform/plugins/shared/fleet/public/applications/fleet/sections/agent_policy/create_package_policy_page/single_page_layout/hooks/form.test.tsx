/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useState } from 'react';
import type { RenderHookResult } from '@testing-library/react';
import { act, waitFor } from '@testing-library/react';

import type { TestRenderer } from '../../../../../../../mock';
import { createFleetTestRendererMock } from '../../../../../../../mock';
import type { AgentPolicy, NewAgentPolicy, PackageInfo } from '../../../../../types';
import { SetupTechnology } from '../../../../../types';
import { sendCreateAgentlessPolicy } from '../../../../../../../hooks/use_request/agentless_policy';
import {
  sendUpdateCloudConnector,
  sendVerifyCloudConnectorIacKey,
} from '../../../../../../../hooks/use_request/cloud_connector';

import {
  sendBulkInstallPackages,
  sendCreateAgentPolicy,
  sendCreatePackagePolicyForRq,
  sendGetPackagePolicies,
  useConfig,
} from '../../../../../hooks';
import { SelectedPolicyTab } from '../../components';
import { useConfirmForceInstall } from '../../../../../../integrations/hooks';

import {
  createAgentPolicyIfNeeded,
  useOnSubmit,
  updateAgentlessCloudConnectorConfig,
} from './form';
import { useAwsOnboardingTelemetry } from './aws_onboarding_telemetry';

type MockFn = jest.MockedFunction<any>;

jest.mock('../../../../../../integrations/hooks', () => ({
  ...jest.requireActual('../../../../../../integrations/hooks'),
  useConfirmForceInstall: jest.fn(),
}));

jest.mock('./aws_onboarding_telemetry', () => ({
  useAwsOnboardingTelemetry: jest.fn(() => ({
    reportCredentialsAdded: jest.fn(),
    reportDeployClicked: jest.fn(),
    reportEnrollmentSucceeded: jest.fn(),
  })),
}));

jest.mock('../../../../../../../hooks/use_request/cloud_connector', () => ({
  sendUpdateCloudConnector: jest.fn(),
  sendVerifyCloudConnectorIacKey: jest.fn(),
}));

jest.mock('../../../../../services/ensure_kibana_assets_installed', () => ({
  ensurePackageKibanaAssetsInstalled: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../../../../../../hooks/use_request/agentless_policy', () => ({
  sendCreateAgentlessPolicy: jest.fn().mockRejectedValue(new Error('mocked agentless api')),
}));

jest.mock('../../../../../hooks', () => {
  return {
    ...jest.requireActual('../../../../../hooks'),
    sendGetPackagePolicies: jest.fn().mockReturnValue({
      data: {
        items: [{ name: 'nginx-1' }, { name: 'other-policy' }],
      },
      isLoading: false,
    }),
    useFleetStatus: jest.fn().mockReturnValue({ isReady: true } as any),
    sendGetStatus: jest
      .fn()
      .mockResolvedValue({ data: { isReady: true, missing_requirements: [] } }),
    useConfig: jest.fn(),
    sendBulkInstallPackages: jest.fn().mockResolvedValue({}),
    sendCreateAgentPolicy: jest.fn(),
    sendCreatePackagePolicyForRq: jest
      .fn()
      .mockRejectedValue(new Error('mocked package policy api')),
  };
});

describe('useOnSubmit', () => {
  const packageInfo: PackageInfo = {
    name: 'apache',
    version: '1.0.0',
    description: '',
    format_version: '',
    release: 'ga',
    owner: { github: '' },
    title: 'Apache',
    latestVersion: '',
    assets: {} as any,
    status: 'not_installed',
    vars: [
      {
        show_user: true,
        name: 'Show user var',
        type: 'string',
        default: 'showUserVarVal',
      },
      {
        required: true,
        name: 'Required var',
        type: 'bool',
      },
      {
        name: 'Advanced var',
        type: 'bool',
        default: true,
      },
    ],
  };

  let testRenderer: TestRenderer;
  let renderResult: RenderHookResult<
    ReturnType<typeof useOnSubmit>,
    Parameters<typeof useOnSubmit>
  >;
  const render = async ({ isUpdate } = { isUpdate: false }) => {
    renderResult = testRenderer.renderHook(() =>
      useOnSubmit({
        agentCount: 0,
        packageInfo,
        withSysMonitoring: false,
        selectedPolicyTab: SelectedPolicyTab.NEW,
        newAgentPolicy: { name: 'test', namespace: '' },
        hasFleetAddAgentsPrivileges: true,
        setNewAgentPolicy: jest.fn(),
        setSelectedPolicyTab: jest.fn(),
      })
    );

    await waitFor(() => new Promise((resolve) => resolve(null)));

    return renderResult;
  };

  beforeEach(() => {
    testRenderer = createFleetTestRendererMock();
    (useConfig as MockFn).mockReturnValue({
      agentless: undefined,
    } as any);
  });

  describe('default API response', () => {
    beforeEach(async () => {
      await render();
    });

    it('should set new values when package policy changes', () => {
      act(() => {
        renderResult.result.current.updatePackagePolicy({
          id: 'new-id',
          namespace: 'newspace',
          name: 'apache-2',
        });
      });

      expect(renderResult.result.current.packagePolicy).toEqual({
        id: 'new-id',
        policy_ids: [],
        namespace: 'newspace',
        description: '',
        enabled: true,
        inputs: [],
        name: 'apache-2',
        package: {
          name: 'apache',
          title: 'Apache',
          version: '1.0.0',
        },
        vars: {
          'Advanced var': {
            type: 'bool',
            value: true,
          },
          'Required var': {
            type: 'bool',
            value: undefined,
          },
          'Show user var': {
            type: 'string',
            value: 'showUserVarVal',
          },
        },
      });
    });

    it('should set index 1 name to package policy on init if no package policies exist for this package', () => {
      // waitFor(() => {
      //   expect(renderResult.getByDisplayValue('apache-1')).toBeInTheDocument();
      //   expect(renderResult.getByDisplayValue('desc')).toBeInTheDocument();
      // });

      expect(renderResult.result.current.packagePolicy).toEqual({
        description: '',
        enabled: true,
        inputs: [],
        name: 'apache-1',
        namespace: '',
        policy_ids: [],
        package: {
          name: 'apache',
          title: 'Apache',
          version: '1.0.0',
        },
        vars: {
          'Advanced var': {
            type: 'bool',
            value: true,
          },
          'Required var': {
            type: 'bool',
            value: undefined,
          },
          'Show user var': {
            type: 'string',
            value: 'showUserVarVal',
          },
        },
      });
    });
  });

  describe('submitAttempted', () => {
    // Regression test for validation errors being shown on initial load. The UI
    // gates forced validation errors behind `submitAttempted`, so the flag must
    // stay `false` on load even when the form already has errors, and only flip
    // to `true` once a save is attempted.
    it('should not set submitAttempted on load with validation errors, only after submit', async () => {
      // agentCount > 0 makes onSubmit short-circuit on the confirm step, so it
      // never reaches the real save path regardless of the (timing-dependent)
      // form state set during init.
      renderResult = testRenderer.renderHook(() =>
        useOnSubmit({
          agentCount: 1,
          packageInfo,
          withSysMonitoring: false,
          selectedPolicyTab: SelectedPolicyTab.NEW,
          newAgentPolicy: { name: 'test', namespace: '' },
          hasFleetAddAgentsPrivileges: true,
          setNewAgentPolicy: jest.fn(),
          setSelectedPolicyTab: jest.fn(),
        })
      );
      await waitFor(() => new Promise((resolve) => resolve(null)));

      // Give the form validation errors (e.g. an empty required var) as if they
      // existed as soon as the form loaded.
      act(() => {
        renderResult.result.current.setValidationResults({
          name: null,
          description: null,
          namespace: null,
          additional_datastreams_permissions: null,
          condition: null,
          inputs: null,
          vars: { 'Required var': ['Required var is required'] },
        });
      });

      // Errors are present, but until a save is attempted the flag stays false.
      expect(renderResult.result.current.hasErrors).toBe(true);
      expect(renderResult.result.current.submitAttempted).toBe(false);

      await act(async () => {
        await renderResult.result.current.onSubmit();
      });

      // Only after attempting to save does submitAttempted flip to true.
      expect(renderResult.result.current.submitAttempted).toBe(true);
    });
  });

  it('keeps the form loading while the package policy saves after creating the agent policy', async () => {
    jest.mocked(sendCreateAgentPolicy).mockResolvedValueOnce({
      data: { item: { id: 'new-policy', name: 'test' } as AgentPolicy },
      error: null,
    });
    // The package policy save never completes, so the form stays mid-save
    jest.mocked(sendCreatePackagePolicyForRq).mockReturnValueOnce(new Promise(() => {}));
    await render();
    act(() => {
      renderResult.result.current.setValidationResults({
        name: null,
        description: null,
        namespace: null,
        additional_datastreams_permissions: null,
        condition: null,
        inputs: null,
      });
    });

    act(() => {
      renderResult.result.current.onSubmit();
    });

    await waitFor(() => expect(sendCreatePackagePolicyForRq).toHaveBeenCalled());
    expect(renderResult.result.current.packagePolicy.policy_ids).toEqual(['new-policy']);
    expect(renderResult.result.current.formState).toBe('LOADING');
  });

  describe('unverified package', () => {
    const confirmForceInstall = jest.fn();
    const verificationError = {
      message: 'Package apache-1.0.0 failed verification',
      attributes: { type: 'verification_failed' },
    };

    const renderAndSubmit = async (props: Partial<Parameters<typeof useOnSubmit>[0]> = {}) => {
      renderResult = testRenderer.renderHook(() =>
        useOnSubmit({
          agentCount: 0,
          packageInfo,
          withSysMonitoring: false,
          selectedPolicyTab: SelectedPolicyTab.NEW,
          newAgentPolicy: { name: 'test', namespace: 'default' },
          hasFleetAddAgentsPrivileges: true,
          setNewAgentPolicy: jest.fn(),
          setSelectedPolicyTab: jest.fn(),
          ...props,
        })
      );
      await waitFor(() => expect(renderResult.result.current.isInitialized).toBe(true));
      act(() => {
        renderResult.result.current.setValidationResults({
          name: null,
          description: null,
          namespace: null,
          additional_datastreams_permissions: null,
          condition: null,
          inputs: null,
        });
      });

      await act(async () => {
        await renderResult.result.current.onSubmit();
      });
    };

    beforeEach(() => {
      jest.mocked(useConfirmForceInstall).mockReturnValue(confirmForceInstall);
      // mockReset, not mockClear: queued ...Once implementations must not carry over between tests
      jest.mocked(sendCreateAgentPolicy).mockReset();
      jest.mocked(sendCreatePackagePolicyForRq).mockReset();
      jest.mocked(sendCreateAgentPolicy).mockResolvedValue({
        data: { item: { id: 'new-policy', name: 'test' } as AgentPolicy },
        error: null,
      });
      jest
        .mocked(sendCreatePackagePolicyForRq)
        .mockRejectedValueOnce(verificationError)
        .mockImplementationOnce(async (body) => ({
          item: { id: 'package-policy-1', ...body, package: packageInfo } as any,
        }));
    });

    afterEach(() => {
      confirmForceInstall.mockReset();
      jest.mocked(sendCreateAgentPolicy).mockReset();
      // Restore the module mock's default for the tests after this block
      jest
        .mocked(sendCreatePackagePolicyForRq)
        .mockReset()
        .mockRejectedValue(new Error('mocked package policy api'));
    });

    it('retries with force on the agent policy created by the first attempt once confirmed', async () => {
      confirmForceInstall.mockResolvedValue(true);

      await renderAndSubmit();

      await waitFor(() => expect(sendCreatePackagePolicyForRq).toHaveBeenCalledTimes(2));
      expect(confirmForceInstall).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'apache', version: '1.0.0' })
      );
      // The agent policy is not created again on retry
      expect(sendCreateAgentPolicy).toHaveBeenCalledTimes(1);
      expect(jest.mocked(sendCreatePackagePolicyForRq).mock.calls[1][0]).toEqual(
        expect.objectContaining({ policy_ids: ['new-policy'], force: true })
      );
      // Saved on a new agent policy, so the page prompts to enroll agents
      await waitFor(() =>
        expect(renderResult.result.current.formState).toBe('SUBMITTED_NO_AGENTS')
      );
    });

    it('does not retry when the force install is cancelled', async () => {
      confirmForceInstall.mockResolvedValue(false);

      await renderAndSubmit();

      expect(confirmForceInstall).toHaveBeenCalled();
      expect(sendCreatePackagePolicyForRq).toHaveBeenCalledTimes(1);
      expect(renderResult.result.current.formState).toBe('VALID');
      expect(renderResult.result.current.savedPackagePolicy).toBeUndefined();
    });

    it('keeps skipping the post-save modals on retry for embedded callers', async () => {
      confirmForceInstall.mockResolvedValue(true);
      const onSaved = jest.fn();

      await renderAndSubmit({ skipPostSaveModals: true, onSaved });

      await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
      // Saved through the force-install retry, not the first attempt
      expect(confirmForceInstall).toHaveBeenCalled();
      expect(sendCreatePackagePolicyForRq).toHaveBeenCalledTimes(2);
      expect(sendCreateAgentPolicy).toHaveBeenCalledTimes(1);
      expect(onSaved).toHaveBeenCalledWith(
        expect.objectContaining({
          createdAgentPolicy: expect.objectContaining({ id: 'new-policy' }),
        })
      );
      expect(renderResult.result.current.formState).not.toMatch(/^SUBMITTED/);
    });
  });

  it('should set incremented name if other package policies exist', async () => {
    (sendGetPackagePolicies as jest.MockedFunction<any>).mockReturnValue({
      data: {
        items: [
          { name: 'apache-1' },
          { name: 'apache-2' },
          { name: 'apache-9' },
          { name: 'apache-10' },
        ],
      },
      isLoading: false,
    });

    await render();

    expect(renderResult.result.current.packagePolicy).toEqual({
      description: '',
      enabled: true,
      inputs: [],
      name: 'apache-11',
      namespace: '',
      policy_ids: [],
      package: {
        name: 'apache',
        title: 'Apache',
        version: '1.0.0',
      },
      vars: {
        'Advanced var': {
          type: 'bool',
          value: true,
        },
        'Required var': {
          type: 'bool',
          value: undefined,
        },
        'Show user var': {
          type: 'string',
          value: 'showUserVarVal',
        },
      },
    });
  });

  describe('copy source (defaultPolicyData) field carry-over', () => {
    it.each(["${host.os.type} == 'linux'", null])(
      'carries the integration condition %p onto the copied base policy',
      async (condition) => {
        renderResult = testRenderer.renderHook(() =>
          useOnSubmit({
            agentCount: 0,
            packageInfo,
            withSysMonitoring: false,
            selectedPolicyTab: SelectedPolicyTab.NEW,
            newAgentPolicy: { name: 'test', namespace: '' },
            hasFleetAddAgentsPrivileges: true,
            setNewAgentPolicy: jest.fn(),
            setSelectedPolicyTab: jest.fn(),
            defaultPolicyData: { name: 'copied-policy', condition },
          })
        );

        await waitFor(() => {
          expect(renderResult.result.current.packagePolicy.name).toBe('copied-policy');
          expect(renderResult.result.current.packagePolicy.condition).toBe(condition);
        });
      }
    );

    // Copying a policy seeds the create form from `defaultPolicyData` via a `pick` allowlist.
    // Agentless copies hydrate that source through `agentlessPolicyToPackagePolicy`, which carries
    // `global_data_tags` and `var_group_selections`; the allowlist must forward them or they are
    // silently dropped before `toNewAgentlessPolicy` ever runs.
    it('carries global_data_tags and var_group_selections onto the copied base policy', async () => {
      renderResult = testRenderer.renderHook(() =>
        useOnSubmit({
          agentCount: 0,
          packageInfo,
          withSysMonitoring: false,
          selectedPolicyTab: SelectedPolicyTab.NEW,
          newAgentPolicy: { name: 'test', namespace: '' },
          hasFleetAddAgentsPrivileges: true,
          setNewAgentPolicy: jest.fn(),
          setSelectedPolicyTab: jest.fn(),
          defaultPolicyData: {
            name: 'copied-policy',
            supports_agentless: true,
            additional_datastreams_permissions: ['logs-test-*'],
            global_data_tags: [{ name: 'team', value: 'fleet' }],
            var_group_selections: { credential_type: 'cloud_connectors' },
          },
        })
      );

      await waitFor(() => {
        const { packagePolicy } = renderResult.result.current;
        expect(packagePolicy.name).toBe('copied-policy');
        expect(packagePolicy.global_data_tags).toEqual([{ name: 'team', value: 'fleet' }]);
        expect(packagePolicy.var_group_selections).toEqual({
          credential_type: 'cloud_connectors',
        });
        // Regression guard: the pre-existing allowlisted field still carries over.
        expect(packagePolicy.additional_datastreams_permissions).toEqual(['logs-test-*']);
      });
    });

    // `elasticsearch` is server-owned: the create API rejects it, so a copy must not send it back.
    it('does not carry elasticsearch over from the copy source', async () => {
      renderResult = testRenderer.renderHook(() =>
        useOnSubmit({
          agentCount: 0,
          packageInfo,
          withSysMonitoring: false,
          selectedPolicyTab: SelectedPolicyTab.NEW,
          newAgentPolicy: { name: 'test', namespace: '' },
          hasFleetAddAgentsPrivileges: true,
          setNewAgentPolicy: jest.fn(),
          setSelectedPolicyTab: jest.fn(),
          defaultPolicyData: {
            name: 'copied-policy',
            elasticsearch: { privileges: { cluster: ['monitor'] }, index_mode: 'time_series' },
          },
        })
      );

      await waitFor(() => {
        expect(renderResult.result.current.packagePolicy.name).toBe('copied-policy');
      });
      expect(renderResult.result.current.packagePolicy.elasticsearch).toBeUndefined();
    });
  });

  describe('input deployment mode filtering', () => {
    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('should disable inputs that are not allowed for agentless deployment mode', async () => {
      // Mock packageInfo with inputs that have deployment_modes
      const packageInfoWithInputs: PackageInfo = {
        ...packageInfo,
        policy_templates: [
          {
            name: 'test_template',
            title: 'Test Template',
            description: 'Test template',
            deployment_modes: {
              default: { enabled: true },
              agentless: { enabled: true },
            },
            inputs: [
              {
                type: 'logs',
                title: 'Logs',
                description: 'Log collection',
                deployment_modes: ['default', 'agentless'],
              },
              {
                type: 'metrics',
                title: 'Metrics',
                description: 'Metrics collection',
                deployment_modes: ['default'],
              },
              {
                type: 'http_endpoint',
                title: 'HTTP Endpoint',
                description: 'HTTP endpoint',
                deployment_modes: ['agentless'],
              },
            ],
          },
        ],
      };

      // Mock useConfig to return agentless configuration
      (useConfig as MockFn).mockReturnValue({
        agentless: { enabled: true },
      } as any);

      // Render the hook with a package policy that has inputs including metrics
      renderResult = testRenderer.renderHook(() =>
        useOnSubmit({
          agentCount: 0,
          packageInfo: packageInfoWithInputs,
          withSysMonitoring: false,
          selectedPolicyTab: SelectedPolicyTab.NEW,
          newAgentPolicy: { name: 'test', namespace: '', supports_agentless: true },
          hasFleetAddAgentsPrivileges: true,
          setNewAgentPolicy: jest.fn(),
          setSelectedPolicyTab: jest.fn(),
        })
      );

      await waitFor(() => new Promise((resolve) => resolve(null)));
      act(() => {
        // Simulate switching to agentless setup technology
        renderResult.result.current.handleSetupTechnologyChange('agentless' as any);
      });

      await waitFor(() => {
        const { packagePolicy } = renderResult.result.current;
        const logsInput = packagePolicy.inputs.find((input: any) => input.type === 'logs');
        const metricsInput = packagePolicy.inputs.find((input: any) => input.type === 'metrics');
        const httpInput = packagePolicy.inputs.find((input: any) => input.type === 'http_endpoint');

        // Expect logs and http_endpoint to be enabled, and metrics to be disabled
        expect(logsInput?.enabled).toBe(true);
        expect(httpInput?.enabled).toBe(true);
        expect(metricsInput?.enabled).toBe(false);
      });
    });

    it('should disable inputs when policy_template deployment mode is not declared when in agentless deployment mode', async () => {
      // Mock packageInfo with a policy template that doesn't declare agentless deployment mode
      // But also has a policy template that does so the package is deemed supports_agentless
      // We will try to install the non-agentless policy template

      const packageInfoWithInputs: PackageInfo = {
        ...packageInfo,
        policy_templates: [
          {
            name: 'test_template',
            title: 'Test Template',
            description: 'Test template',
            inputs: [
              {
                type: 'logs',
                title: 'Logs',
                description: 'Log collection',
                deployment_modes: ['default', 'agentless'],
              },
              {
                type: 'metrics',
                title: 'Metrics',
                description: 'Metrics collection',
                deployment_modes: ['default'],
              },
              {
                type: 'http_endpoint',
                title: 'HTTP Endpoint',
                description: 'HTTP endpoint',
                deployment_modes: ['agentless'],
              },
            ],
          },
          {
            name: 'test_template_2',
            title: 'Test Template 2',
            description: 'Test template',
            deployment_modes: {
              agentless: { enabled: true },
              default: { enabled: true },
            },
            inputs: [
              {
                type: 'logs',
                title: 'Logs',
                description: 'Log collection',
                deployment_modes: ['default', 'agentless'],
              },
              {
                type: 'metrics',
                title: 'Metrics',
                description: 'Metrics collection',
                deployment_modes: ['default'],
              },
              {
                type: 'http_endpoint',
                title: 'HTTP Endpoint',
                description: 'HTTP endpoint',
                deployment_modes: ['agentless'],
              },
            ],
          },
        ],
      };

      // Mock useConfig to return agentless configuration
      (useConfig as MockFn).mockReturnValue({
        agentless: { enabled: true },
      } as any);

      // Render the hook with a package policy that has inputs including metrics
      renderResult = testRenderer.renderHook(() =>
        useOnSubmit({
          agentCount: 0,
          packageInfo: packageInfoWithInputs,
          integrationToEnable: 'test_template_1',
          withSysMonitoring: false,
          selectedPolicyTab: SelectedPolicyTab.NEW,
          newAgentPolicy: { name: 'test', namespace: '', supports_agentless: true },
          hasFleetAddAgentsPrivileges: true,
          setNewAgentPolicy: jest.fn(),
          setSelectedPolicyTab: jest.fn(),
        })
      );

      act(() => {
        // Simulate switching to agentless setup technology
        renderResult.result.current.handleSetupTechnologyChange('agentless' as any);
      });

      await waitFor(() => {
        const { packagePolicy } = renderResult.result.current;
        const logsInput = packagePolicy.inputs.find((input: any) => input.type === 'logs');
        const metricsInput = packagePolicy.inputs.find((input: any) => input.type === 'metrics');
        const httpInput = packagePolicy.inputs.find((input: any) => input.type === 'http_endpoint');

        expect(logsInput?.enabled).toBe(false);
        expect(httpInput?.enabled).toBe(false);
        expect(metricsInput?.enabled).toBe(false);
      });
    });

    it('should disable inputs hidden by var_group selection (same pattern as deployment mode)', async () => {
      const packageInfoWithVarGroups = {
        ...packageInfo,
        var_groups: [
          {
            name: 'credential_type',
            title: 'Credential',
            selector_title: 'Select credential',
            required: true,
            options: [
              { name: 'cloud_connectors', title: 'Cloud Connector', vars: [] },
              { name: 'direct_access_key', title: 'Direct', vars: [] },
            ],
          },
        ],
        policy_templates: [
          {
            name: 'guardduty',
            title: 'GuardDuty',
            description: 'GuardDuty',
            inputs: [
              {
                type: 'guardduty',
                title: 'GuardDuty',
                description: 'GuardDuty input',
                hide_in_var_group_options: { credential_type: ['cloud_connectors'] },
              },
            ],
          },
        ],
      } as unknown as PackageInfo;

      renderResult = testRenderer.renderHook(() =>
        useOnSubmit({
          agentCount: 0,
          packageInfo: packageInfoWithVarGroups,
          withSysMonitoring: false,
          selectedPolicyTab: SelectedPolicyTab.NEW,
          newAgentPolicy: { name: 'test', namespace: '' },
          hasFleetAddAgentsPrivileges: true,
          setNewAgentPolicy: jest.fn(),
          setSelectedPolicyTab: jest.fn(),
        })
      );

      await waitFor(() => new Promise((resolve) => resolve(null)));

      act(() => {
        renderResult.result.current.updatePackagePolicy({
          var_group_selections: { credential_type: 'cloud_connectors' },
        });
      });

      await waitFor(() => {
        const { packagePolicy } = renderResult.result.current;
        const guarddutyInput = packagePolicy.inputs?.find(
          (input: any) => input.type === 'guardduty'
        );
        expect(guarddutyInput?.enabled).toBe(false);
      });
    });

    it('should enable all inputs for default deployment mode', async () => {
      // Mock packageInfo with inputs
      const packageInfoWithInputs: PackageInfo = {
        ...packageInfo,
        policy_templates: [
          {
            name: 'test_template',
            title: 'Test Template',
            description: 'Test template',
            deployment_modes: {
              default: { enabled: true },
              agentless: { enabled: true },
            },
            inputs: [
              {
                type: 'logs',
                title: 'Logs',
                description: 'Log collection',
                deployment_modes: ['default', 'agentless'],
              },
              {
                type: 'metrics',
                title: 'Metrics',
                description: 'Metrics collection',
                deployment_modes: ['default'],
              },
            ],
          },
        ],
      };

      // Mock useConfig to return regular configuration
      (useConfig as MockFn).mockReturnValue({
        agentless: undefined,
      } as any);

      // Render the hook with regular agent policy
      renderResult = testRenderer.renderHook(() =>
        useOnSubmit({
          agentCount: 0,
          packageInfo: packageInfoWithInputs,
          withSysMonitoring: false,
          selectedPolicyTab: SelectedPolicyTab.NEW,
          newAgentPolicy: { name: 'test', namespace: '' },
          hasFleetAddAgentsPrivileges: true,
          setNewAgentPolicy: jest.fn(),
          setSelectedPolicyTab: jest.fn(),
        })
      );

      await waitFor(() => new Promise((resolve) => resolve(null)));
      await waitFor(() => {
        const { packagePolicy } = renderResult.result.current;
        const logsInput = packagePolicy.inputs.find((input: any) => input.type === 'logs');
        const metricsInput = packagePolicy.inputs.find((input: any) => input.type === 'metrics');

        // Both inputs should remain enabled for default mode
        expect(logsInput?.enabled).toBe(true);
        expect(metricsInput?.enabled).toBe(true);
      });
    });

    it('should auto-enable a single disabled input when switching to agentless deployment mode', async () => {
      // Single-input agentless package whose stream has enabled:false in the spec.
      // The simplified UX shows no toggle, so the input must be auto-enabled so that
      // configuration fields are visible and the integration can actually be deployed.
      const packageInfoWithDisabledInputs: PackageInfo = {
        ...packageInfo,
        data_streams: [
          {
            type: 'logs',
            dataset: 'test.access',
            path: 'access',
            release: 'ga',
            package: 'apache',
            ingest_pipeline: 'default',
            title: 'Apache access logs',
            streams: [
              {
                input: 'logfile',
                enabled: false,
                vars: [],
              },
            ],
          },
        ] as any,
        policy_templates: [
          {
            name: 'apache',
            title: 'Apache',
            description: 'Apache integration',
            deployment_modes: {
              default: { enabled: true },
              agentless: { enabled: true },
            },
            inputs: [
              {
                type: 'logfile',
                title: 'Log files',
                description: 'Collect Apache log files',
                deployment_modes: ['default', 'agentless'],
              },
            ],
          },
        ],
      };

      (useConfig as MockFn).mockReturnValue({
        agentless: { enabled: true },
      } as any);

      renderResult = testRenderer.renderHook(() =>
        useOnSubmit({
          agentCount: 0,
          packageInfo: packageInfoWithDisabledInputs,
          withSysMonitoring: false,
          selectedPolicyTab: SelectedPolicyTab.NEW,
          newAgentPolicy: { name: 'test', namespace: '', supports_agentless: true },
          hasFleetAddAgentsPrivileges: true,
          setNewAgentPolicy: jest.fn(),
          setSelectedPolicyTab: jest.fn(),
        })
      );

      await waitFor(() => new Promise((resolve) => resolve(null)));

      // Verify input starts disabled (stream has enabled:false in spec)
      await waitFor(() => {
        const { packagePolicy } = renderResult.result.current;
        const logfileInput = packagePolicy.inputs.find((input: any) => input.type === 'logfile');
        expect(logfileInput?.enabled).toBe(false);
      });

      act(() => {
        renderResult.result.current.handleSetupTechnologyChange('agentless' as any);
      });

      await waitFor(() => {
        const { packagePolicy } = renderResult.result.current;
        const logfileInput = packagePolicy.inputs.find((input: any) => input.type === 'logfile');
        // Single agentless input should be auto-enabled so config fields are visible
        expect(logfileInput?.enabled).toBe(true);
        expect(logfileInput?.streams.every((s: any) => s.enabled)).toBe(true);
      });
    });

    it('should not auto-enable disabled inputs for multi-input agentless packages', async () => {
      // Multi-input package: the user should be able to choose which inputs to enable,
      // so we must not blindly enable everything when switching to agentless.
      const packageInfoMultiInput: PackageInfo = {
        ...packageInfo,
        data_streams: [
          {
            type: 'logs',
            dataset: 'test.access',
            path: 'access',
            release: 'ga',
            package: 'apache',
            ingest_pipeline: 'default',
            title: 'Apache access logs',
            streams: [{ input: 'logfile', enabled: false, vars: [] }],
          },
          {
            type: 'metrics',
            dataset: 'test.metrics',
            path: 'metrics',
            release: 'ga',
            package: 'apache',
            ingest_pipeline: 'default',
            title: 'Apache metrics',
            streams: [{ input: 'apache/metrics', enabled: false, vars: [] }],
          },
        ] as any,
        policy_templates: [
          {
            name: 'apache',
            title: 'Apache',
            description: 'Apache integration',
            deployment_modes: {
              default: { enabled: true },
              agentless: { enabled: true },
            },
            inputs: [
              {
                type: 'logfile',
                title: 'Log files',
                description: 'Collect Apache log files',
                deployment_modes: ['default', 'agentless'],
              },
              {
                type: 'apache/metrics',
                title: 'Metrics',
                description: 'Collect Apache metrics',
                deployment_modes: ['default', 'agentless'],
              },
            ],
          },
        ],
      };

      (useConfig as MockFn).mockReturnValue({
        agentless: { enabled: true },
      } as any);

      renderResult = testRenderer.renderHook(() =>
        useOnSubmit({
          agentCount: 0,
          packageInfo: packageInfoMultiInput,
          withSysMonitoring: false,
          selectedPolicyTab: SelectedPolicyTab.NEW,
          newAgentPolicy: { name: 'test', namespace: '', supports_agentless: true },
          hasFleetAddAgentsPrivileges: true,
          setNewAgentPolicy: jest.fn(),
          setSelectedPolicyTab: jest.fn(),
        })
      );

      await waitFor(() => new Promise((resolve) => resolve(null)));

      act(() => {
        renderResult.result.current.handleSetupTechnologyChange('agentless' as any);
      });

      await waitFor(() => {
        const { packagePolicy } = renderResult.result.current;
        const logfileInput = packagePolicy.inputs.find((input: any) => input.type === 'logfile');
        const metricsInput = packagePolicy.inputs.find(
          (input: any) => input.type === 'apache/metrics'
        );
        // Multi-input packages are not auto-enabled; user must enable them explicitly
        expect(logfileInput?.enabled).toBe(false);
        expect(metricsInput?.enabled).toBe(false);
      });
    });
  });

  describe('updateAgentlessCloudConnectorConfig', () => {
    // The setters receive functional updates, so apply them on top of the given state
    const applyUpdate = (setter: jest.Mock, prev: any) => {
      const update = setter.mock.calls[0][0];
      return typeof update === 'function' ? update(prev) : update;
    };

    it('should keep changes queued earlier in the same render, e.g. supports_agentless', () => {
      const setNewAgentPolicy = jest.fn();
      const setPackagePolicy = jest.fn();

      // `packagePolicy` is the state of this render, without the agentless flag that was queued
      // by the setup technology hook in the same render
      const packagePolicy = {
        inputs: [
          {
            type: 'aws',
            enabled: true,
            streams: [{ vars: { 'aws.supports_cloud_connectors': { value: true } } }],
          },
        ],
        supports_cloud_connector: true,
      } as any;
      const newAgentPolicy = { supports_agentless: true } as any;

      updateAgentlessCloudConnectorConfig(
        packagePolicy,
        newAgentPolicy,
        setNewAgentPolicy,
        setPackagePolicy
      );

      expect(applyUpdate(setPackagePolicy, { ...packagePolicy, supports_agentless: true })).toEqual(
        expect.objectContaining({ supports_agentless: true, supports_cloud_connector: true })
      );
      expect(
        applyUpdate(setNewAgentPolicy, { ...newAgentPolicy, name: 'Agentless policy for aws-1' })
      ).toEqual(
        expect.objectContaining({ name: 'Agentless policy for aws-1', supports_agentless: true })
      );
    });

    it('should update agentless cloud connector config when enabled and target CSP is aws', () => {
      const setNewAgentPolicy = jest.fn();
      const setPackagePolicy = jest.fn();

      const packagePolicy = {
        inputs: [
          {
            type: 'aws',
            enabled: true,
            streams: [
              {
                vars: {
                  'aws.supports_cloud_connectors': { value: true },
                },
              },
            ],
          },
        ],
        supports_cloud_connector: true,
      } as any;

      const newAgentPolicy = {
        supports_agentless: true,
        agentless: {
          cloud_connectors: {
            enabled: false,
            target_csp: 'azure',
          },
        },
      } as any;

      // Should update cloud_connectors to enabled: true, target_csp: 'aws'
      // and set supports_cloud_connector to true in packagePolicy
      updateAgentlessCloudConnectorConfig(
        packagePolicy,
        newAgentPolicy,
        setNewAgentPolicy,
        setPackagePolicy
      );

      expect(applyUpdate(setNewAgentPolicy, newAgentPolicy)).toEqual({
        ...newAgentPolicy,
        agentless: {
          ...newAgentPolicy.agentless,
          cloud_connectors: {
            enabled: true,
            target_csp: 'aws',
          },
        },
      });
      expect(applyUpdate(setPackagePolicy, packagePolicy)).toEqual({
        ...packagePolicy,
        supports_cloud_connector: true,
      });
    });

    it('should set cloud_connectors enabled to false and supports_cloud_connector to false for aws when cloud connector input var is false', () => {
      const setNewAgentPolicy = jest.fn();
      const setPackagePolicy = jest.fn();

      const packagePolicy = {
        inputs: [
          {
            type: 'aws',
            enabled: true,
            streams: [
              {
                vars: {
                  'aws.supports_cloud_connectors': { value: false },
                },
              },
            ],
          },
        ],
        supports_cloud_connector: false,
      } as any;

      const newAgentPolicy = {
        supports_agentless: true,
        agentless: {
          cloud_connectors: {
            enabled: true,
            target_csp: 'aws',
          },
        },
      } as any;

      updateAgentlessCloudConnectorConfig(
        packagePolicy,
        newAgentPolicy,
        setNewAgentPolicy,
        setPackagePolicy
      );

      expect(applyUpdate(setNewAgentPolicy, newAgentPolicy)).toEqual({
        ...newAgentPolicy,
        agentless: {
          ...newAgentPolicy.agentless,
          cloud_connectors: {
            enabled: false,
            target_csp: 'aws',
          },
        },
      });
      expect(applyUpdate(setPackagePolicy, packagePolicy)).toEqual({
        ...packagePolicy,
        supports_cloud_connector: false,
      });
    });

    it('should update agentless cloud connector config when enabled and target CSP is azure', () => {
      const setNewAgentPolicy = jest.fn();
      const setPackagePolicy = jest.fn();

      const packagePolicy = {
        inputs: [
          {
            type: 'azure',
            enabled: true,
            streams: [
              {
                vars: {
                  'azure.supports_cloud_connectors': { value: true },
                },
              },
            ],
          },
        ],
        supports_cloud_connector: true,
      } as any;

      const newAgentPolicy = {
        supports_agentless: true,
        agentless: {
          cloud_connectors: {
            enabled: false,
            target_csp: 'azure',
          },
        },
      } as any;

      // Should update cloud_connectors to enabled: true, target_csp: 'aws'
      // and set supports_cloud_connector to true in packagePolicy
      updateAgentlessCloudConnectorConfig(
        packagePolicy,
        newAgentPolicy,
        setNewAgentPolicy,
        setPackagePolicy
      );

      expect(applyUpdate(setNewAgentPolicy, newAgentPolicy)).toEqual({
        ...newAgentPolicy,
        agentless: {
          ...newAgentPolicy.agentless,
          cloud_connectors: {
            enabled: true,
            target_csp: 'azure',
          },
        },
      });
      expect(applyUpdate(setPackagePolicy, packagePolicy)).toEqual({
        ...packagePolicy,
        supports_cloud_connector: true,
      });
    });

    it('should set cloud_connectors enabled to false and supports_cloud_connector to false for azure when cloud connector input var is false', () => {
      const setNewAgentPolicy = jest.fn();
      const setPackagePolicy = jest.fn();

      const packagePolicy = {
        inputs: [
          {
            type: 'azure',
            enabled: true,
            streams: [
              {
                vars: {
                  'azure.supports_cloud_connectors': { value: false },
                },
              },
            ],
          },
        ],
        supports_cloud_connector: false,
      } as any;

      const newAgentPolicy = {
        supports_agentless: true,
        agentless: {
          cloud_connectors: {
            enabled: true,
            target_csp: 'azure',
          },
        },
      } as any;

      updateAgentlessCloudConnectorConfig(
        packagePolicy,
        newAgentPolicy,
        setNewAgentPolicy,
        setPackagePolicy
      );

      expect(applyUpdate(setNewAgentPolicy, newAgentPolicy)).toEqual({
        ...newAgentPolicy,
        agentless: {
          ...newAgentPolicy.agentless,
          cloud_connectors: {
            enabled: false,
            target_csp: 'azure',
          },
        },
      });
      expect(applyUpdate(setPackagePolicy, packagePolicy)).toEqual({
        ...packagePolicy,
        supports_cloud_connector: false,
      });
    });

    it('should update cloud_connectors with target_csp gcp and set supports_cloud_connector to false for gcp', () => {
      const setNewAgentPolicy = jest.fn();
      const setPackagePolicy = jest.fn();

      const packagePolicy = {
        inputs: [
          {
            type: 'gcp',
            enabled: true,
            streams: [
              {
                vars: {
                  'gcp.supports_cloud_connectors': { value: true },
                },
              },
            ],
          },
        ],
        supports_cloud_connector: true,
      } as any;

      const newAgentPolicy = {
        supports_agentless: true,
        agentless: {
          cloud_connectors: {
            enabled: false,
            target_csp: 'aws',
          },
        },
      } as any;

      updateAgentlessCloudConnectorConfig(
        packagePolicy,
        newAgentPolicy,
        setNewAgentPolicy,
        setPackagePolicy
      );

      expect(applyUpdate(setNewAgentPolicy, newAgentPolicy)).toEqual({
        ...newAgentPolicy,
        agentless: {
          ...newAgentPolicy.agentless,
          cloud_connectors: {
            enabled: true,
            target_csp: 'gcp',
          },
        },
      });
      expect(applyUpdate(setPackagePolicy, packagePolicy)).toEqual({
        ...packagePolicy,
        supports_cloud_connector: true,
      });
    });

    it('should set cloud_connectors enabled to false and supports_cloud_connector to false for gcp when cloud connector input var is false', () => {
      const setNewAgentPolicy = jest.fn();
      const setPackagePolicy = jest.fn();

      const packagePolicy = {
        inputs: [
          {
            type: 'gcp',
            enabled: true,
            streams: [
              {
                vars: {
                  'gcp.supports_cloud_connectors': { value: false },
                },
              },
            ],
          },
        ],
        supports_cloud_connector: false,
      } as any;

      const newAgentPolicy = {
        supports_agentless: true,
        agentless: {
          cloud_connectors: {
            enabled: true,
            target_csp: 'aws',
          },
        },
      } as any;

      updateAgentlessCloudConnectorConfig(
        packagePolicy,
        newAgentPolicy,
        setNewAgentPolicy,
        setPackagePolicy
      );

      expect(applyUpdate(setNewAgentPolicy, newAgentPolicy)).toEqual({
        ...newAgentPolicy,
        agentless: {
          ...newAgentPolicy.agentless,
          cloud_connectors: {
            enabled: false,
            target_csp: 'gcp',
          },
        },
      });
      expect(applyUpdate(setPackagePolicy, packagePolicy)).toEqual({
        ...packagePolicy,
        supports_cloud_connector: false,
      });
    });

    it('should not update agentless cloud connector config if nothing changed', () => {
      const setNewAgentPolicy = jest.fn();
      const setPackagePolicy = jest.fn();

      const packagePolicy = {
        inputs: [
          {
            type: 'aws',
            enabled: true,
            streams: [
              {
                vars: {
                  'aws.supports_cloud_connectors': { value: true },
                },
              },
            ],
          },
        ],
        supports_cloud_connector: true,
      } as any;

      const newAgentPolicy = {
        supports_agentless: true,
        agentless: {
          cloud_connectors: {
            enabled: true,
            target_csp: 'aws',
          },
        },
      } as any;

      updateAgentlessCloudConnectorConfig(
        packagePolicy,
        newAgentPolicy,
        setNewAgentPolicy,
        setPackagePolicy
      );

      expect(setNewAgentPolicy).not.toHaveBeenCalled();
      expect(setPackagePolicy).not.toHaveBeenCalled();
    });

    it('should not update if input is missing or not enabled', () => {
      const setNewAgentPolicy = jest.fn();
      const setPackagePolicy = jest.fn();

      const packagePolicy = {
        inputs: [
          {
            type: 'aws',
            enabled: false,
            streams: [
              {
                vars: {
                  'aws.supports_cloud_connectors': { value: true },
                },
              },
            ],
          },
        ],
        supports_cloud_connector: undefined,
      } as any;

      const newAgentPolicy = {
        supports_agentless: true,
        agentless: {},
      } as any;

      updateAgentlessCloudConnectorConfig(
        packagePolicy,
        newAgentPolicy,
        setNewAgentPolicy,
        setPackagePolicy
      );

      expect(setNewAgentPolicy).not.toHaveBeenCalled();
      expect(setPackagePolicy).not.toHaveBeenCalled();
    });
  });

  describe('AWS onboarding telemetry on agentless submit', () => {
    const mockReportCredentialsAdded = jest.fn();
    const mockReportDeployClicked = jest.fn();

    const awsPackageInfo: PackageInfo = {
      name: 'aws_cloudwatch_input_otel',
      version: '0.5.0',
      description: '',
      format_version: '',
      release: 'ga',
      owner: { github: '' },
      title: 'AWS CloudWatch (OpenTelemetry)',
      latestVersion: '0.5.0',
      assets: {} as any,
      status: 'not_installed',
      policy_templates: [
        {
          name: 'aws',
          title: 'AWS',
          description: '',
          deployment_modes: {
            default: { enabled: true },
            agentless: { enabled: true },
          },
          inputs: [
            {
              type: 'cloudwatch',
              title: 'CloudWatch',
              description: '',
              deployment_modes: ['agentless'],
            },
          ],
        },
      ],
    };

    beforeEach(() => {
      jest.clearAllMocks();
      (useConfig as MockFn).mockReturnValue({ agentless: { enabled: true } } as any);
      (useAwsOnboardingTelemetry as jest.Mock).mockReturnValue({
        reportCredentialsAdded: mockReportCredentialsAdded,
        reportDeployClicked: mockReportDeployClicked,
        reportEnrollmentSucceeded: jest.fn(),
      });
    });

    it.each([
      { isDefineStepReplaced: true, writesSelections: false },
      { isDefineStepReplaced: false, writesSelections: true },
    ])(
      'writes var group selections only when the define step is not replaced ($isDefineStepReplaced)',
      async ({ isDefineStepReplaced, writesSelections }) => {
        const awsFederationPackage: PackageInfo = {
          ...awsPackageInfo,
          var_groups: [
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
                  hide_in_deployment_modes: ['default'],
                },
                { name: 'direct_access_key', title: 'Direct Access Keys', vars: [] },
              ],
            },
          ],
        };
        renderResult = testRenderer.renderHook(() => {
          const [newAgentPolicy, setNewAgentPolicy] = useState<NewAgentPolicy>({
            name: 'test',
            namespace: 'default',
          });
          return useOnSubmit({
            agentCount: 0,
            packageInfo: awsFederationPackage,
            withSysMonitoring: false,
            selectedPolicyTab: SelectedPolicyTab.NEW,
            newAgentPolicy,
            hasFleetAddAgentsPrivileges: true,
            setNewAgentPolicy,
            setSelectedPolicyTab: jest.fn(),
            isDefineStepReplaced,
          });
        });
        await waitFor(() => expect(renderResult.result.current.isInitialized).toBe(true));
        act(() => {
          renderResult.result.current.handleSetupTechnologyChange(SetupTechnology.AGENTLESS);
        });
        await waitFor(() => expect(renderResult.result.current.isAgentlessSelected).toBe(true));

        if (writesSelections) {
          await waitFor(() =>
            expect(renderResult.result.current.packagePolicy.var_group_selections).toBeDefined()
          );
        } else {
          expect(renderResult.result.current.packagePolicy.var_group_selections).toBeUndefined();
          expect(renderResult.result.current.identityFederationProvider).toBeUndefined();
          expect(renderResult.result.current.isIdentityFederationSaveBlocked).toBe(false);
        }
      }
    );

    it.each([
      [{}, false],
      [{ skipConfirmModal: true }, false],
      [{ force: true }, false],
      [{}, true],
    ])(
      'submits through the identity guard only once the AWS identity is ready (%j, ready=%s)',
      async (submitOptions, isReady) => {
        const awsFederationPackage: PackageInfo = {
          ...awsPackageInfo,
          var_groups: [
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
                  hide_in_deployment_modes: ['default'],
                },
                { name: 'direct_access_key', title: 'Direct Access Keys', vars: [] },
              ],
            },
          ],
        };
        renderResult = testRenderer.renderHook(() => {
          const [newAgentPolicy, setNewAgentPolicy] = useState<NewAgentPolicy>({
            name: 'test',
            namespace: 'default',
          });
          return useOnSubmit({
            agentCount: 0,
            packageInfo: awsFederationPackage,
            withSysMonitoring: false,
            selectedPolicyTab: SelectedPolicyTab.NEW,
            newAgentPolicy,
            hasFleetAddAgentsPrivileges: true,
            setNewAgentPolicy,
            setSelectedPolicyTab: jest.fn(),
          });
        });
        await waitFor(() => expect(renderResult.result.current.isInitialized).toBe(true));
        act(() => {
          renderResult.result.current.handleSetupTechnologyChange(SetupTechnology.AGENTLESS);
          renderResult.result.current.updatePackagePolicy({
            var_group_selections: { credential_type: 'identity_federation' },
            cloud_connector_id: 'copied-connector',
          });
        });
        await waitFor(() => expect(renderResult.result.current.isAgentlessSelected).toBe(true));
        act(() => {
          renderResult.result.current.onIdentityFederationReadyChange?.(isReady);
        });
        expect(renderResult.result.current.isIdentityFederationSaveBlocked).toBe(!isReady);

        await act(async () => {
          await renderResult.result.current.onSubmit(submitOptions);
        });

        // Not ready: the guard returns before any submit side effect. Ready: the submit runs
        // and reaches validation (the identity's attachment is covered by its own tests).
        expect(renderResult.result.current.submitAttempted).toBe(isReady);
        if (!isReady) {
          expect(sendCreateAgentlessPolicy).not.toHaveBeenCalled();
          expect(mockReportDeployClicked).not.toHaveBeenCalled();
        }
      }
    );

    it('keeps Save blocked while a ready identity is not yet on the policy', async () => {
      const federationPackage: PackageInfo = {
        ...awsPackageInfo,
        var_groups: [
          {
            name: 'credential_type',
            title: 'Setup Access',
            selector_title: 'Preferred method',
            options: [
              {
                name: 'identity_federation',
                title: 'Identity Federation',
                provider: 'aws',
                vars: [],
                hide_in_deployment_modes: ['default'],
              },
            ],
          },
        ],
      };
      renderResult = testRenderer.renderHook(() => {
        const [newAgentPolicy, setNewAgentPolicy] = useState<NewAgentPolicy>({
          name: 'test',
          namespace: 'default',
        });
        return useOnSubmit({
          agentCount: 0,
          packageInfo: federationPackage,
          withSysMonitoring: false,
          selectedPolicyTab: SelectedPolicyTab.NEW,
          newAgentPolicy,
          hasFleetAddAgentsPrivileges: true,
          setNewAgentPolicy,
          setSelectedPolicyTab: jest.fn(),
        });
      });
      await waitFor(() => expect(renderResult.result.current.isInitialized).toBe(true));
      act(() => {
        renderResult.result.current.handleSetupTechnologyChange(SetupTechnology.AGENTLESS);
        renderResult.result.current.updatePackagePolicy({
          var_group_selections: { credential_type: 'identity_federation' },
        });
      });
      await waitFor(() => expect(renderResult.result.current.isAgentlessSelected).toBe(true));
      // The setup can report ready before the page has copied the identity onto the policy.
      act(() => {
        renderResult.result.current.onIdentityFederationReadyChange?.(true);
      });

      expect(renderResult.result.current.isIdentityFederationSaveBlocked).toBe(true);

      act(() => {
        renderResult.result.current.updatePackagePolicy({ cloud_connector_id: 'connector-1' });
      });

      expect(renderResult.result.current.isIdentityFederationSaveBlocked).toBe(false);
    });

    describe('template details recorded by an Existing Identity stack update', () => {
      const recordedTemplate = {
        iac_key: 'sha256:updated-template',
        iac_blueprint_id: 'aws/workload_identity_federation',
        iac_blueprint_version: '1.4.0',
      };
      const cloudwatchIntegrations = [
        {
          name: 'aws_cloudwatch_input_otel',
          policyTemplates: [{ name: 'aws', enabledInputs: ['cloudwatch'] }],
        },
      ];

      const renderReadyIdentity = async () => {
        const federationPackage: PackageInfo = {
          ...awsPackageInfo,
          var_groups: [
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
                  hide_in_deployment_modes: ['default'],
                },
              ],
            },
          ],
        };
        renderResult = testRenderer.renderHook(() => {
          const [newAgentPolicy, setNewAgentPolicy] = useState<NewAgentPolicy>({
            name: 'test',
            namespace: 'default',
          });
          return useOnSubmit({
            agentCount: 0,
            packageInfo: federationPackage,
            withSysMonitoring: false,
            selectedPolicyTab: SelectedPolicyTab.NEW,
            newAgentPolicy,
            hasFleetAddAgentsPrivileges: true,
            setNewAgentPolicy,
            setSelectedPolicyTab: jest.fn(),
          });
        });
        await waitFor(() => expect(renderResult.result.current.isInitialized).toBe(true));
        act(() => {
          renderResult.result.current.handleSetupTechnologyChange(SetupTechnology.AGENTLESS);
        });
        await waitFor(() => expect(renderResult.result.current.isAgentlessSelected).toBe(true));
        act(() => {
          renderResult.result.current.updatePackagePolicy({
            var_group_selections: { credential_type: 'identity_federation' },
            cloud_connector_id: 'connector-1',
            inputs: [{ type: 'cloudwatch', policy_template: 'aws', enabled: true, streams: [] }],
          });
          renderResult.result.current.onIdentityFederationReadyChange?.(true);
        });
        // The render completes after the identity and inputs are on the policy, as on the page.
        act(() => {
          renderResult.result.current.onIacTemplateRecorded?.(recordedTemplate, {
            cloudConnectorId: 'connector-1',
            integrations: cloudwatchIntegrations,
          });
        });
      };

      beforeEach(() => {
        jest.mocked(sendUpdateCloudConnector).mockResolvedValue({ data: {}, error: null } as any);
        jest
          .mocked(sendVerifyCloudConnectorIacKey)
          .mockResolvedValue({ data: {}, error: null } as any);
      });

      it('stores them on the identity once the policy saves', async () => {
        jest.mocked(sendCreateAgentlessPolicy).mockResolvedValueOnce({
          item: {
            id: 'policy-1',
            name: 'aws_cloudwatch_input_otel-1',
            namespace: 'default',
            package: { name: 'aws_cloudwatch_input_otel', title: 'AWS', version: '0.5.0' },
            cloud_connector: { cloud_connector_id: 'connector-1' },
          },
        } as any);
        await renderReadyIdentity();

        await act(async () => {
          await renderResult.result.current.onSubmit({ skipConfirmModal: true });
        });

        expect(sendUpdateCloudConnector).toHaveBeenCalledWith('connector-1', recordedTemplate);
      });

      it('stores the details for the saved identity even when a later render for another one arrives', async () => {
        jest.mocked(sendCreateAgentlessPolicy).mockResolvedValueOnce({
          item: {
            id: 'policy-1',
            name: 'aws_cloudwatch_input_otel-1',
            namespace: 'default',
            package: { name: 'aws_cloudwatch_input_otel', title: 'AWS', version: '0.5.0' },
            cloud_connector: { cloud_connector_id: 'connector-1' },
          },
        } as any);
        await renderReadyIdentity();
        // An earlier launch, for another identity and input set, completes after this one.
        act(() => {
          renderResult.result.current.onIacTemplateRecorded?.(
            { ...recordedTemplate, iac_key: 'sha256:other-identity-template' },
            {
              cloudConnectorId: 'connector-2',
              integrations: [
                {
                  name: 'aws_cloudwatch_input_otel',
                  policyTemplates: [{ name: 'aws', enabledInputs: [] }],
                },
              ],
            }
          );
        });

        await act(async () => {
          await renderResult.result.current.onSubmit({ skipConfirmModal: true });
        });

        expect(sendUpdateCloudConnector).toHaveBeenCalledTimes(1);
        expect(sendUpdateCloudConnector).toHaveBeenCalledWith('connector-1', recordedTemplate);
      });

      it('stores the details for the saved inputs even when a later render for other inputs of the same identity arrives', async () => {
        jest.mocked(sendCreateAgentlessPolicy).mockResolvedValueOnce({
          item: {
            id: 'policy-1',
            name: 'aws_cloudwatch_input_otel-1',
            namespace: 'default',
            package: { name: 'aws_cloudwatch_input_otel', title: 'AWS', version: '0.5.0' },
            cloud_connector: { cloud_connector_id: 'connector-1' },
          },
        } as any);
        await renderReadyIdentity();
        act(() => {
          renderResult.result.current.onIacTemplateRecorded?.(
            { ...recordedTemplate, iac_key: 'sha256:other-inputs-template' },
            {
              cloudConnectorId: 'connector-1',
              integrations: [
                {
                  name: 'aws_cloudwatch_input_otel',
                  policyTemplates: [{ name: 'aws', enabledInputs: [] }],
                },
              ],
            }
          );
        });

        await act(async () => {
          await renderResult.result.current.onSubmit({ skipConfirmModal: true });
        });

        expect(sendUpdateCloudConnector).toHaveBeenCalledTimes(1);
        expect(sendUpdateCloudConnector).toHaveBeenCalledWith('connector-1', recordedTemplate);
      });

      it('drops an abandoned update when the user switches identity and comes back', async () => {
        jest.mocked(sendCreateAgentlessPolicy).mockResolvedValueOnce({
          item: {
            id: 'policy-1',
            name: 'aws_cloudwatch_input_otel-1',
            namespace: 'default',
            package: { name: 'aws_cloudwatch_input_otel', title: 'AWS', version: '0.5.0' },
            cloud_connector: { cloud_connector_id: 'connector-1' },
          },
        } as any);
        await renderReadyIdentity();
        // The user moves to another identity, then back; the first launch was never applied, and
        // the identity now verifies on its own, so its old template must not be written.
        act(() => {
          renderResult.result.current.updatePackagePolicy({ cloud_connector_id: 'connector-2' });
        });
        act(() => {
          renderResult.result.current.updatePackagePolicy({ cloud_connector_id: 'connector-1' });
        });

        await act(async () => {
          await renderResult.result.current.onSubmit({ skipConfirmModal: true });
        });

        expect(sendCreateAgentlessPolicy).toHaveBeenCalled();
        expect(sendUpdateCloudConnector).not.toHaveBeenCalled();
      });

      it('leaves the identity untouched when the policy does not save', async () => {
        await renderReadyIdentity();

        await act(async () => {
          await renderResult.result.current.onSubmit({ skipConfirmModal: true });
        });

        expect(sendCreateAgentlessPolicy).toHaveBeenCalled();
        expect(sendUpdateCloudConnector).not.toHaveBeenCalled();
      });
    });

    it('calls reportCredentialsAdded and reportDeployClicked with enabled input types on agentless submit', async () => {
      renderResult = testRenderer.renderHook(() =>
        useOnSubmit({
          agentCount: 0,
          packageInfo: awsPackageInfo,
          withSysMonitoring: false,
          selectedPolicyTab: SelectedPolicyTab.NEW,
          newAgentPolicy: { name: 'test', namespace: '', supports_agentless: true },
          hasFleetAddAgentsPrivileges: true,
          setNewAgentPolicy: jest.fn(),
          setSelectedPolicyTab: jest.fn(),
        })
      );

      await waitFor(() => new Promise((resolve) => resolve(null)));

      act(() => {
        renderResult.result.current.handleSetupTechnologyChange('agentless' as any);
      });

      await act(async () => {
        await renderResult.result.current.onSubmit();
      });

      expect(mockReportCredentialsAdded).toHaveBeenCalledTimes(1);
      expect(mockReportDeployClicked).toHaveBeenCalledWith('agentless', expect.any(Array));
    });

    it('does not call telemetry when submitting in non-agentless mode', async () => {
      renderResult = testRenderer.renderHook(() =>
        useOnSubmit({
          agentCount: 0,
          packageInfo: awsPackageInfo,
          withSysMonitoring: false,
          selectedPolicyTab: SelectedPolicyTab.NEW,
          newAgentPolicy: { name: 'test', namespace: '' },
          hasFleetAddAgentsPrivileges: true,
          setNewAgentPolicy: jest.fn(),
          setSelectedPolicyTab: jest.fn(),
        })
      );

      await waitFor(() => new Promise((resolve) => resolve(null)));

      await act(async () => {
        await renderResult.result.current.onSubmit();
      });

      expect(mockReportCredentialsAdded).not.toHaveBeenCalled();
      expect(mockReportDeployClicked).not.toHaveBeenCalled();
    });
  });
});

describe('createAgentPolicyIfNeeded', () => {
  const awsPackageInfo = { name: 'aws', version: '8.17.0', type: 'integration' } as PackageInfo;

  beforeEach(() => {
    jest.mocked(sendBulkInstallPackages).mockClear();
  });

  it('pre-installs nothing for an agentless policy, which the managed integrations API creates', async () => {
    const created = await createAgentPolicyIfNeeded({
      selectedPolicyTab: SelectedPolicyTab.NEW,
      withSysMonitoring: true,
      newAgentPolicy: {
        name: 'Agentless policy for aws-1',
        namespace: 'default',
        supports_agentless: true,
        monitoring_enabled: ['logs', 'metrics'],
      } as NewAgentPolicy,
      packagePolicy: { name: 'aws-1' } as never,
      packageInfo: awsPackageInfo,
    });

    expect(created).toBeUndefined();
    expect(sendBulkInstallPackages).not.toHaveBeenCalled();
  });

  describe('system monitoring', () => {
    const newAgentPolicy = { name: 'Agent policy 1', namespace: 'default' } as NewAgentPolicy;

    beforeEach(() => {
      const response: Awaited<ReturnType<typeof sendCreateAgentPolicy>> = {
        data: { item: { id: 'new-policy' } as AgentPolicy },
        error: null,
      };
      jest.mocked(sendCreateAgentPolicy).mockResolvedValue(response);
    });

    it('pre-installs the system package', async () => {
      await createAgentPolicyIfNeeded({
        selectedPolicyTab: SelectedPolicyTab.NEW,
        withSysMonitoring: true,
        newAgentPolicy,
        packagePolicy: { name: 'aws-1' } as never,
        packageInfo: awsPackageInfo,
      });

      expect(sendBulkInstallPackages).toHaveBeenCalledWith([
        { name: 'aws', version: '8.17.0' },
        'system',
      ]);
      expect(sendCreateAgentPolicy).toHaveBeenCalledWith(newAgentPolicy, {
        withSysMonitoring: true,
      });
    });

    it('does not pre-install the system package with an OTLP data output', async () => {
      await createAgentPolicyIfNeeded({
        selectedPolicyTab: SelectedPolicyTab.NEW,
        withSysMonitoring: true,
        newAgentPolicy,
        packagePolicy: { name: 'aws-1' } as never,
        packageInfo: awsPackageInfo,
        isOtlpDataOutput: true,
      });

      expect(sendBulkInstallPackages).toHaveBeenCalledWith([{ name: 'aws', version: '8.17.0' }]);
      // agent policy creation installs the OTel host metrics package instead
      expect(sendCreateAgentPolicy).toHaveBeenCalledWith(newAgentPolicy, {
        withSysMonitoring: true,
      });
    });

    it('does not add system monitoring when the integration is the system package', async () => {
      await createAgentPolicyIfNeeded({
        selectedPolicyTab: SelectedPolicyTab.NEW,
        withSysMonitoring: true,
        newAgentPolicy,
        packagePolicy: { name: 'system-1', package: { name: 'system' } } as never,
      });

      expect(sendCreateAgentPolicy).toHaveBeenCalledWith(newAgentPolicy, {
        withSysMonitoring: false,
      });
    });

    it('does not add system monitoring when the integration is the OTel host metrics package with an OTLP data output', async () => {
      await createAgentPolicyIfNeeded({
        selectedPolicyTab: SelectedPolicyTab.NEW,
        withSysMonitoring: true,
        newAgentPolicy,
        packagePolicy: {
          name: 'hostmetrics_input_otel-1',
          package: { name: 'hostmetrics_input_otel' },
        } as never,
        isOtlpDataOutput: true,
      });

      expect(sendCreateAgentPolicy).toHaveBeenCalledWith(newAgentPolicy, {
        withSysMonitoring: false,
      });
    });

    it('adds system monitoring when the integration is the OTel host metrics package with an Elasticsearch data output', async () => {
      await createAgentPolicyIfNeeded({
        selectedPolicyTab: SelectedPolicyTab.NEW,
        withSysMonitoring: true,
        newAgentPolicy,
        packagePolicy: {
          name: 'hostmetrics_input_otel-1',
          package: { name: 'hostmetrics_input_otel' },
        } as never,
      });

      expect(sendCreateAgentPolicy).toHaveBeenCalledWith(newAgentPolicy, {
        withSysMonitoring: true,
      });
    });
  });
});
