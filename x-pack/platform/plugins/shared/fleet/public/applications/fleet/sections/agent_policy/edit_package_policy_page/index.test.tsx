/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, waitFor } from '@testing-library/react';

import type { TestRenderer } from '../../../../../mock';
import { createFleetTestRendererMock } from '../../../../../mock';

import {
  useUIExtension,
  sendGetOneAgentPolicy,
  sendGetOnePackagePolicy,
  sendUpgradePackagePolicyDryRun,
  sendUpdatePackagePolicy,
  sendUpdatePackage,
  useStartServices,
  sendGetPackageInfoByKey,
  sendCreateAgentPolicy,
  sendBulkGetAgentPolicies,
  useGetAgentPolicies,
  useMultipleAgentPolicies,
  useGetPackagePolicies,
  sendBulkGetAgentPoliciesForRq,
  useLink,
} from '../../../hooks';
import { useGetOnePackagePolicyQuery } from '../../../../integrations/hooks';

import { ExperimentalFeaturesService } from '../../../services';
import { allowedExperimentalValues } from '../../../../../../common/experimental_features';

import { UpgradePackagePolicyPage } from '../upgrade_package_policy_page';
import { useIdentityFederationSaveGate } from '../create_package_policy_page/single_page_layout/hooks/use_identity_federation_save_gate';

import { EditPackagePolicyForm, EditPackagePolicyPage } from '.';

type MockFn = jest.MockedFunction<any>;

let lastStepConfigureProps: any;
let lastStepDefineProps: any;
let lastLayoutProps: any;

jest.mock('../../../../../services/use_yaml', () => ({
  useYaml: () => require('yaml'),
}));

jest.mock('../create_package_policy_page/components/steps/components/use_policies', () => {
  return {
    ...jest.requireActual('../create_package_policy_page/components/steps/components/use_policies'),
    useAllNonManagedAgentPolicies: jest
      .fn()
      .mockReturnValue([{ id: 'agent-policy-1', name: 'Agent policy 1' }]),
  };
});

jest.mock('../../../hooks', () => {
  return {
    ...jest.requireActual('../../../hooks'),
    sendGetAgentStatus: jest.fn(),
    sendBulkGetAgentPoliciesForRq: jest.fn(),
    sendUpdatePackagePolicy: jest.fn(),
    sendUpdatePackage: jest.fn(),
    sendGetOnePackagePolicy: jest.fn(),
    sendGetOneAgentPolicy: jest.fn(),
    sendUpgradePackagePolicyDryRun: jest.fn(),
    useMultipleAgentPolicies: jest.fn(),
    sendGetPackageInfoByKey: jest.fn().mockImplementation((name, version) =>
      Promise.resolve({
        data: {
          item: {
            name,
            title: 'Nginx',
            version,
            release: 'ga',
            description: 'Collect logs and metrics from Nginx HTTP servers with Elastic Agent.',
            policy_templates: [
              {
                name: 'nginx',
                title: 'Nginx logs and metrics',
                description: 'Collect logs and metrics from Nginx instances',
                inputs: [
                  {
                    type: 'logfile',
                    title: 'Collect logs from Nginx instances',
                    description: 'Collecting Nginx access and error logs',
                  },
                ],
                multiple: true,
              },
            ],
            data_streams: [
              {
                type: 'logs',
                dataset: 'nginx.access',
                title: 'Nginx access logs',
                release: 'experimental',
                ingest_pipeline: 'default',
                streams: [
                  {
                    input: 'logfile',
                    vars: [
                      {
                        name: 'paths',
                        type: 'text',
                        title: 'Paths',
                        multi: true,
                        required: true,
                        show_user: true,
                        default: ['/var/log/nginx/access.log*'],
                      },
                    ],
                    template_path: 'stream.yml.hbs',
                    title: 'Nginx access logs',
                    description: 'Collect Nginx access logs',
                    enabled: true,
                  },
                ],
                package: 'nginx',
                path: 'access',
              },
              {
                type: 'logs',
                dataset: 'nginx.error',
                title: 'Nginx error logs',
                release: 'experimental',
                ingest_pipeline: 'default',
                streams: [
                  {
                    input: 'logfile',
                    vars: [
                      {
                        name: 'paths',
                        type: 'text',
                        title: 'Paths',
                        multi: true,
                        required: true,
                        show_user: true,
                        default: ['/var/log/nginx/error.log*'],
                      },
                    ],
                    template_path: 'stream.yml.hbs',
                    title: 'Nginx error logs',
                    description: 'Collect Nginx error logs',
                    enabled: true,
                  },
                ],
                package: 'nginx',
                path: 'error',
              },
            ],
            latestVersion: version,
            keepPoliciesUpToDate: false,
            status: 'not_installed',
          },
        },
        isLoading: false,
      })
    ),
    useUIExtension: jest.fn(),
    useStartServices: jest.fn().mockReturnValue({
      application: { navigateToApp: jest.fn(), navigateToUrl: jest.fn() },
      notifications: {
        toasts: {
          addError: jest.fn(),
          addSuccess: jest.fn(),
          addWarning: jest.fn(),
        },
      },
      docLinks: {
        links: {
          fleet: {},
        },
      },
      http: {
        basePath: {
          get: () => 'http://localhost:5620',
          prepend: (url: string) => 'http://localhost:5620' + url,
        },
      },
      chrome: {
        docTitle: {
          change: jest.fn(),
        },
        setBreadcrumbs: jest.fn(),
      },
    }),
    useLink: jest.fn().mockReturnValue({ getHref: jest.fn().mockReturnValue('/navigate/path') }),
    useGetAgentPolicies: jest.fn(),
    sendCreateAgentPolicy: jest.fn(),
    sendBulkGetAgentPolicies: jest.fn(),
    sendBulkInstallPackages: jest.fn(),
    useGetPackagePolicies: jest.fn(),
    useGetOutputs: jest.fn().mockReturnValue({
      data: {
        items: [
          {
            id: 'logstash-1',
            type: 'logstash',
          },
        ],
      },
      isLoading: false,
    }),
  };
});

jest.mock('../../../../integrations/hooks', () => {
  return {
    ...jest.requireActual('../../../../integrations/hooks'),
    useGetOnePackagePolicyQuery: jest.fn(),
    useConfirmForceInstall: jest.fn(),
  };
});

jest.mock('../create_package_policy_page/components', () => {
  const actual = jest.requireActual('../create_package_policy_page/components');
  return {
    ...actual,
    StepConfigurePackagePolicy: jest.fn((props) => {
      lastStepConfigureProps = props;
      return (actual as any).StepConfigurePackagePolicy(props);
    }),
    // A memo component, so it is rendered as an element rather than called.
    StepDefinePackagePolicy: jest.fn((props) => {
      lastStepDefineProps = props;
      return jest
        .requireActual('react')
        .createElement((actual as any).StepDefinePackagePolicy, props);
    }),
  };
});

jest.mock('../create_package_policy_page/single_page_layout/components', () => {
  const { createElement } = jest.requireActual('react');
  const { CreatePackagePolicySinglePageLayout: ActualLayout } = jest.requireActual(
    '../create_package_policy_page/single_page_layout/components/layout'
  );
  return {
    ...jest.requireActual('../create_package_policy_page/single_page_layout/components'),
    CreatePackagePolicySinglePageLayout: jest.fn((props) => {
      lastLayoutProps = props;
      return createElement(ActualLayout, props);
    }),
  };
});

jest.mock(
  '../create_package_policy_page/single_page_layout/hooks/use_identity_federation_save_gate',
  () => {
    const actual = jest.requireActual(
      '../create_package_policy_page/single_page_layout/hooks/use_identity_federation_save_gate'
    );
    return {
      ...actual,
      useIdentityFederationSaveGate: jest.fn(actual.useIdentityFederationSaveGate),
    };
  }
);

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useRouteMatch: jest.fn().mockReturnValue({
    params: {
      packagePolicyId: 'nginx-1',
      policyId: 'agent-policy-1',
    },
  }),
}));

const mockPackagePolicy = {
  id: 'nginx-1',
  name: 'nginx-1',
  namespace: 'default',
  description: 'Nginx description',
  package: { name: 'nginx', title: 'Nginx', version: '1.3.0' },
  enabled: true,
  policy_id: 'agent-policy-1',
  policy_ids: ['agent-policy-1'],
  inputs: [
    {
      type: 'logfile',
      policy_template: 'nginx',
      enabled: true,
      streams: [
        {
          enabled: true,
          data_stream: { type: 'logs', dataset: 'nginx.access' },
          vars: {
            paths: { value: ['/var/log/nginx/access.log*'], type: 'text' },
          },
        },
        {
          enabled: true,
          data_stream: { type: 'logs', dataset: 'nginx.error' },
          vars: {
            paths: { value: ['/var/log/nginx/error.log*'], type: 'text' },
          },
        },
      ],
      vars: undefined,
    },
  ],
};

const mockPackagePolicyNewVersion = {
  ...mockPackagePolicy,
  package: { name: 'nginx', title: 'Nginx', version: '1.4.0' },
};

const mockPackagePolicyAgentless = {
  ...mockPackagePolicy,
  policy_id: 'agentless',
};

const TestComponent = async () => {
  return {
    default: () => {
      return <div />;
    },
  };
};

const useMultipleAgentPoliciesMock = useMultipleAgentPolicies as jest.MockedFunction<
  typeof useMultipleAgentPolicies
>;

describe('edit package policy page', () => {
  let testRenderer: TestRenderer;
  let renderResult: ReturnType<typeof testRenderer.render>;
  const render = () =>
    (renderResult = testRenderer.render(<EditPackagePolicyPage />, { legacyRoot: true }));

  beforeEach(() => {
    testRenderer = createFleetTestRendererMock();
    lastStepConfigureProps = undefined;
    lastStepDefineProps = undefined;
    lastLayoutProps = undefined;
    (useUIExtension as MockFn).mockReset();
    (useLink as MockFn).mockReturnValue({ getHref: jest.fn().mockReturnValue('/navigate/path') });

    (useGetOnePackagePolicyQuery as MockFn).mockReturnValue({
      data: {
        item: mockPackagePolicy,
      },
    });
    (sendGetOnePackagePolicy as MockFn).mockResolvedValue({
      data: {
        item: mockPackagePolicy,
      },
    });
    (useGetPackagePolicies as MockFn).mockReturnValue({
      data: {
        items: [mockPackagePolicy],
      },
      isLoading: false,
    });
    (sendUpgradePackagePolicyDryRun as MockFn).mockResolvedValue({
      data: [
        {
          diff: [mockPackagePolicy, mockPackagePolicy],
        },
      ],
    });
    (sendUpdatePackagePolicy as MockFn).mockResolvedValue({});
    (useStartServices().application.navigateToUrl as MockFn).mockReset();
    (useStartServices().notifications.toasts.addError as MockFn).mockReset();
    (sendBulkGetAgentPoliciesForRq as MockFn).mockResolvedValue({ data: [] });
    (sendBulkGetAgentPolicies as MockFn).mockResolvedValue({
      data: { items: [{ id: 'agent-policy-1', name: 'Agent policy 1' }] },
    });
    (sendCreateAgentPolicy as MockFn).mockResolvedValue({
      data: { item: { id: 'agent-policy-2' } },
    });
    (useGetAgentPolicies as MockFn).mockReturnValue({
      data: {
        items: [
          { id: 'agent-policy-1', name: 'Agent policy 1' },
          { id: 'fleet-server-policy', name: 'Fleet Server Policy' },
        ],
      },
      error: undefined,
      isLoading: false,
      resendRequest: jest.fn(),
    });
    useMultipleAgentPoliciesMock.mockReturnValue({ canUseMultipleAgentPolicies: false });
  });

  it('should disable submit button on invalid form with empty package var', async () => {
    render();

    await waitFor(() => {
      expect(renderResult.getByText('Collect logs from Nginx instances')).toBeInTheDocument();
      expect(renderResult.getByDisplayValue('nginx-1')).toBeInTheDocument();
      expect(renderResult.getByDisplayValue('Nginx description')).toBeInTheDocument();
    });

    fireEvent.click(renderResult.getByText('Change defaults'));

    fireEvent.change(renderResult.getByDisplayValue('/var/log/nginx/access.log*'), {
      target: { value: '' },
    });

    await waitFor(() => {
      expect(
        renderResult.getByText('Your integration policy has errors. Please fix them before saving.')
      ).toBeInTheDocument();
      expect(renderResult.getByText(/Save integration/).closest('button')!).toBeDisabled();

      renderResult.getAllByRole('link', { name: 'Cancel' }).forEach((btn) => {
        expect(btn).toHaveAttribute('href', '/navigate/path');
      });
    });
  });

  const renderOnboardingManagedPolicy = ({ onboardingEnabled }: { onboardingEnabled: boolean }) => {
    (sendGetOnePackagePolicy as MockFn).mockResolvedValue({
      data: { item: { ...mockPackagePolicy, onboarding_deployment_id: 'deploy-1' } },
    });
    testRenderer.startServices.application.getUrlForApp.mockImplementation(
      (appId, { path = '' } = {}) => `/app/${appId}${path}`
    );
    testRenderer.startServices.featureFlags.useBooleanValue.mockImplementation(
      (flag: string, fallback: boolean) =>
        flag === 'ingestHub.onboardingEnabled' ? onboardingEnabled : fallback
    );
    render();
  };

  it('explains without linking to the onboarding flow while it is turned off', async () => {
    renderOnboardingManagedPolicy({ onboardingEnabled: false });

    await waitFor(() => {
      expect(
        renderResult.getByTestId('editPackagePolicyManagedByOnboardingCallout')
      ).toHaveTextContent('AWS onboarding is turned off');
    });
    expect(
      renderResult.queryByTestId('editPackagePolicyManageInOnboardingButton')
    ).not.toBeInTheDocument();
    expect(renderResult.queryByText('Save integration')).not.toBeInTheDocument();
  });

  it('shows a callout instead of the form for a policy managed by a cloud onboarding instance', async () => {
    renderOnboardingManagedPolicy({ onboardingEnabled: true });

    await waitFor(() => {
      expect(
        renderResult.getByTestId('editPackagePolicyManagedByOnboardingCallout')
      ).toBeInTheDocument();
    });
    expect(renderResult.getByTestId('editPackagePolicyManageInOnboardingButton')).toHaveAttribute(
      'href',
      '/app/onboarding/aws?deploymentId=deploy-1'
    );
    expect(renderResult.queryByText('Collect logs from Nginx instances')).not.toBeInTheDocument();
    expect(renderResult.queryByText('Save integration')).not.toBeInTheDocument();
  });

  it('shows edit copy from Installed integrations', async () => {
    testRenderer.history.push('?from=installed-integrations');
    render();

    await waitFor(() => {
      expect(renderResult.getByRole('heading', { level: 1 })).toHaveTextContent(
        'Edit Nginx integration'
      );
      expect(
        renderResult.getByText(
          'Modify integration settings and deploy changes to the selected agent policies.'
        )
      ).toBeInTheDocument();
    });
  });

  it("returns to the policy's own agent policy when the route has none", async () => {
    (useLink as MockFn).mockReturnValue({
      getHref: jest.fn((page: string, values?: { policyId?: string }) =>
        values?.policyId ? `/${page}/${values.policyId}` : `/${page}`
      ),
    });
    renderResult = testRenderer.render(
      <EditPackagePolicyForm packagePolicyId="nginx-1" returnTarget="agent-policy" />,
      { legacyRoot: true }
    );

    await waitFor(() => {
      renderResult.getAllByRole('link', { name: 'Cancel' }).forEach((link) => {
        expect(link).toHaveAttribute('href', `/policy_details/${mockPackagePolicy.policy_ids[0]}`);
      });
    });
  });

  it('returns to the integration policies when upgrading from there', async () => {
    (useLink as MockFn).mockReturnValue({
      getHref: jest.fn((page: string) => `/${page}`),
    });
    (sendUpgradePackagePolicyDryRun as MockFn).mockResolvedValue({
      data: [{ diff: [mockPackagePolicy, mockPackagePolicyNewVersion] }],
    });
    testRenderer.history.push('?from=integrations-policy-list');
    renderResult = testRenderer.render(<UpgradePackagePolicyPage />, { legacyRoot: true });

    await waitFor(() => {
      expect(renderResult.getByText('Upgrade integration').closest('button')!).not.toBeDisabled();
    });

    renderResult.getAllByRole('link', { name: 'Cancel' }).forEach((link) => {
      expect(link).toHaveAttribute('href', '/integration_details_policies');
    });
  });

  it('shows upgrade copy and returns to Installed integrations when upgrading from there', async () => {
    (useLink as MockFn).mockReturnValue({
      getHref: jest.fn((page: string) => `/${page}`),
    });
    (sendUpgradePackagePolicyDryRun as MockFn).mockResolvedValue({
      data: [{ diff: [mockPackagePolicy, mockPackagePolicyNewVersion] }],
    });
    testRenderer.history.push('?from=installed-integrations');
    renderResult = testRenderer.render(<UpgradePackagePolicyPage />, { legacyRoot: true });

    await waitFor(() => {
      expect(renderResult.getByRole('heading', { level: 1 })).toHaveTextContent(
        'Upgrade Nginx integration'
      );
      expect(
        renderResult.getByText(
          'Upgrade this integration and deploy changes to the selected agent policies.'
        )
      ).toBeInTheDocument();
      expect(renderResult.getByText('Upgrade integration').closest('button')!).not.toBeDisabled();
    });

    renderResult.getAllByRole('link', { name: 'Cancel' }).forEach((link) => {
      expect(link).toHaveAttribute('href', '/integrations_installed?viewPolicies=nginx');
    });
    fireEvent.click(renderResult.getByText('Upgrade integration').closest('button')!);

    await waitFor(() => {
      expect(useStartServices().application.navigateToUrl).toHaveBeenCalledWith(
        '/integrations_installed?viewPolicies=nginx'
      );
    });
  });

  it('should navigate on submit', async () => {
    render();

    await waitFor(() => {
      expect(renderResult.getByText('Collect logs from Nginx instances')).toBeInTheDocument();
    });

    fireEvent.click(renderResult.getAllByTestId('PackagePolicy.InputStreamConfig.Switch')[0]);

    fireEvent.click(renderResult.getByText('Save integration').closest('button')!);

    await waitFor(() => {
      const { id, ...restProps } = mockPackagePolicy;
      expect(sendUpdatePackagePolicy).toHaveBeenCalledWith(
        'nginx-1',
        {
          ...restProps,
          vars: {},
          inputs: [
            {
              ...mockPackagePolicy.inputs[0],
              enabled: false,
              streams: [
                {
                  ...mockPackagePolicy.inputs[0].streams[0],
                  enabled: false,
                },
                {
                  ...mockPackagePolicy.inputs[0].streams[1],
                  enabled: false,
                },
              ],
            },
          ],
        },
        expect.objectContaining({ onIacPersistError: expect.any(Function) })
      );
      expect(useStartServices().application.navigateToUrl).toHaveBeenCalledWith('/navigate/path');
    });
  });

  it('saves a change of the columnar switch alone, through the update package API', async () => {
    (sendUpdatePackage as MockFn).mockResolvedValue({});
    render();

    await waitFor(() => {
      expect(renderResult.getByText('Collect logs from Nginx instances')).toBeInTheDocument();
    });
    act(() => lastStepDefineProps.onLogsdbColumnarChange(true));

    fireEvent.click(renderResult.getByText('Save integration').closest('button')!);

    await waitFor(() => {
      expect(sendUpdatePackage).toHaveBeenCalledWith('nginx', expect.any(String), {
        logsdb_columnar: true,
      });
    });
    expect((sendUpdatePackagePolicy as MockFn).mock.calls[0][1].package).not.toHaveProperty(
      'logsdb_columnar'
    );
  });

  it('should show out of date error on 409 statusCode on submit', async () => {
    (sendUpdatePackagePolicy as MockFn).mockResolvedValue({ error: { statusCode: 409 } });

    render();

    await waitFor(() => {
      expect(renderResult.getByText('Collect logs from Nginx instances')).toBeInTheDocument();
    });
    fireEvent.click(renderResult.getAllByTestId('PackagePolicy.InputStreamConfig.Switch')[0]);

    fireEvent.click(renderResult.getByText('Save integration').closest('button')!);

    await waitFor(() => {
      expect(useStartServices().notifications.toasts.addError).toHaveBeenCalledWith(
        { statusCode: 409 },
        {
          title: "Error updating 'nginx-1'",
          toastMessage: 'Data is out of date. Refresh the page to get the latest policy.',
        }
      );

      expect(useStartServices().application.navigateToUrl).not.toHaveBeenCalled();
    });
  });

  it('should show generic error on other statusCode on submit', async () => {
    (sendUpdatePackagePolicy as MockFn).mockResolvedValue({ error: { statusCode: 500 } });

    render();

    await waitFor(() => {
      expect(renderResult.getByText('Collect logs from Nginx instances')).toBeInTheDocument();
    });

    fireEvent.click(renderResult.getAllByTestId('PackagePolicy.InputStreamConfig.Switch')[0]);

    fireEvent.click(renderResult.getByText('Save integration').closest('button')!);

    await waitFor(() => {
      expect(useStartServices().notifications.toasts.addError).toHaveBeenCalledWith(
        { statusCode: 500 },
        { title: "Error updating 'nginx-1'" }
      );

      expect(useStartServices().application.navigateToUrl).not.toHaveBeenCalled();
    });
  });

  // The package from the default mock, with one var group the policy has no saved selection for.
  const mockPackageWithVarGroups = () => {
    const getPackageInfo = (sendGetPackageInfoByKey as MockFn).getMockImplementation()!;
    (sendGetPackageInfoByKey as MockFn).mockImplementationOnce(async (...args: unknown[]) => {
      const response = await getPackageInfo(...args);
      return {
        ...response,
        data: {
          item: {
            ...response.data.item,
            var_groups: [
              {
                name: 'auth_method',
                title: 'Auth method',
                selector_title: 'Select auth method',
                options: [
                  { name: 'api_key', title: 'API key', vars: ['api_key'] },
                  { name: 'oauth', title: 'OAuth', vars: ['client_id'] },
                ],
              },
            ],
          },
        },
      };
    });
  };

  it('writes the var_group selection inferred from a legacy policy through the built-in define step', async () => {
    mockPackageWithVarGroups();
    // A policy that predates var_groups: the OAuth option's var is populated, nothing is saved.
    const legacyPolicy = {
      ...mockPackagePolicy,
      vars: { client_id: { type: 'text', value: 'my-client' } },
    };
    (useGetOnePackagePolicyQuery as MockFn).mockReturnValue({ data: { item: legacyPolicy } });
    (sendGetOnePackagePolicy as MockFn).mockResolvedValue({ data: { item: legacyPolicy } });

    render();

    // Read from the policy the configure step receives, not from the separately derived prop. The
    // first option (`api_key`) is what the create-flow default and the selector's fallback would
    // write, so `oauth` can only come from inferring on the edit page.
    await waitFor(() => {
      expect(lastStepConfigureProps?.packagePolicy.var_group_selections).toEqual({
        auth_method: 'oauth',
      });
    });
  });

  it('does not write var_group selections while a replace-define-step extension owns the define step', async () => {
    mockPackageWithVarGroups();
    let policySeenByExtension: any;
    const RecordingExtension = (props: any) => {
      policySeenByExtension = props.newPolicy;
      return <div data-test-subj="replacedDefineStep" />;
    };
    (useUIExtension as MockFn).mockImplementation((_packageName: string, view: string) =>
      view === 'package-policy-replace-define-step'
        ? { view, Component: React.lazy(async () => ({ default: RecordingExtension })) }
        : undefined
    );

    render();

    await renderResult.findByTestId('replacedDefineStep');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(policySeenByExtension.var_group_selections).toBeUndefined();
  });

  describe('AWS Identity Federation save gate', () => {
    const mockSaveGate = jest.mocked(useIdentityFederationSaveGate);
    const { useIdentityFederationSaveGate: actualSaveGate } = jest.requireActual(
      '../create_package_policy_page/single_page_layout/hooks/use_identity_federation_save_gate'
    );
    const gateResult = (overrides: Partial<ReturnType<typeof useIdentityFederationSaveGate>>) => ({
      identityFederationProvider: undefined,
      identityFederation: undefined,
      onIdentityFederationReadyChange: jest.fn(),
      onIacTemplateRecorded: jest.fn(),
      isIdentityFederationSaveBlocked: false,
      persistRecordedIacTemplateAfterSave: jest.fn().mockResolvedValue(undefined),
      hasRecordedIacTemplate: false,
      hasNoEnabledInputs: false,
      onCallbackWaitingChange: jest.fn(),
      isInputToggleLocked: false,
      newIdentityLaunch: undefined,
      onNewIdentityLaunchChange: jest.fn(),
      newIdentityDraft: undefined,
      onNewIdentityDraftChange: jest.fn(),
      ...overrides,
    });

    afterEach(() => {
      mockSaveGate.mockImplementation(actualSaveGate);
    });

    const editAnInput = async () => {
      await waitFor(() => {
        expect(renderResult.getByText('Collect logs from Nginx instances')).toBeInTheDocument();
      });
      fireEvent.click(renderResult.getByRole('switch'));
    };

    it('hosts the save gate as the edit page', async () => {
      render();

      await waitFor(() => {
        expect(mockSaveGate).toHaveBeenLastCalledWith(
          expect.objectContaining({ isEditPage: true })
        );
      });
    });

    // The upgrade page renders this form with forceUpgrade, so upgrades follow the edit rules.
    it('hosts the save gate as the edit page on an upgrade', async () => {
      renderResult = testRenderer.render(
        <EditPackagePolicyForm
          packagePolicyId="nginx-1"
          policyId="agent-policy-1"
          returnTarget="agent-policy"
          forceUpgrade
        />,
        { legacyRoot: true }
      );

      await waitFor(() => {
        expect(mockSaveGate).toHaveBeenLastCalledWith(
          expect.objectContaining({ isEditPage: true })
        );
      });
    });

    it('keeps Save disabled while the identity is not ready', async () => {
      mockSaveGate.mockImplementation(() =>
        gateResult({ identityFederationProvider: 'aws', isIdentityFederationSaveBlocked: true })
      );

      render();
      await editAnInput();

      expect(renderResult.getByText('Save integration').closest('button')).toBeDisabled();
    });

    it('lets the user save a launched stack update with no other change', async () => {
      mockSaveGate.mockImplementation(() => gateResult({ hasRecordedIacTemplate: true }));

      render();
      await waitFor(() => {
        expect(renderResult.getByText('Collect logs from Nginx instances')).toBeInTheDocument();
      });

      expect(renderResult.getByText('Save integration').closest('button')).toBeEnabled();
    });

    it('locks the inputs while the setup waits on a launched stack', async () => {
      mockSaveGate.mockImplementation(() => gateResult({ isInputToggleLocked: true }));

      render();

      expect(
        await renderResult.findByText(
          'Inputs are locked while the CloudFormation stack is created or updated'
        )
      ).toBeInTheDocument();
      expect(lastStepConfigureProps?.isInputToggleLocked).toBe(true);
    });

    it('keeps Save disabled with no change and no launched update', async () => {
      render();
      await waitFor(() => {
        expect(renderResult.getByText('Collect logs from Nginx instances')).toBeInTheDocument();
      });

      expect(renderResult.getByText('Save integration').closest('button')).toBeDisabled();
    });

    it('writes the recorded stack-update template after the policy saves', async () => {
      const persist = jest.fn().mockResolvedValue(undefined);
      mockSaveGate.mockImplementation(() =>
        gateResult({ persistRecordedIacTemplateAfterSave: persist })
      );

      render();
      await editAnInput();
      fireEvent.click(renderResult.getByText('Save integration').closest('button')!);

      await waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
      expect(jest.mocked(sendUpdatePackagePolicy).mock.invocationCallOrder[0]).toBeLessThan(
        persist.mock.invocationCallOrder[0]
      );
    });

    it('writes nothing when the save fails', async () => {
      (sendUpdatePackagePolicy as MockFn).mockResolvedValue({ error: { statusCode: 500 } });
      const persist = jest.fn().mockResolvedValue(undefined);
      mockSaveGate.mockImplementation(() =>
        gateResult({ persistRecordedIacTemplateAfterSave: persist })
      );

      render();
      await editAnInput();
      fireEvent.click(renderResult.getByText('Save integration').closest('button')!);

      await waitFor(() => {
        expect(useStartServices().notifications.toasts.addError).toHaveBeenCalled();
      });
      expect(persist).not.toHaveBeenCalled();
    });
  });

  it('passes useWidePageLayout from the replace-define-step extension to the layout', async () => {
    (useUIExtension as MockFn).mockImplementation((_packageName: string, view: string) => {
      if (view === 'package-policy-replace-define-step') {
        return {
          view,
          useWidePageLayout: true,
          Component: React.lazy(TestComponent),
        };
      }
      return undefined;
    });

    render();

    await waitFor(() => {
      expect(lastLayoutProps?.useWidePageLayout).toBe(true);
    });
  });

  it("throws when both 'package-policy-edit' and 'package-policy-replace-define-step' are defined", async () => {
    (useUIExtension as MockFn)
      .mockReturnValueOnce({
        view: 'package-policy-edit',
        Component: TestComponent,
      })
      .mockReturnValueOnce({
        view: 'package-policy-replace-define-step',
        Component: TestComponent,
      })
      .mockReturnValueOnce({
        view: 'package-policy-edit-tabs',
        Component: TestComponent,
      });

    render();

    await waitFor(() => {
      expect(renderResult.getByTestId('errorBoundaryFatalHeader')).toBeVisible();
    });
  });

  it('should show ready for upgrade if package useLatestPackageVersion and no conflicts', async () => {
    (useUIExtension as MockFn)
      .mockReturnValueOnce({
        view: 'package-policy-edit',
        useLatestPackageVersion: true,
        Component: TestComponent,
      })
      .mockReturnValueOnce(undefined)
      .mockReturnValueOnce({
        view: 'package-policy-edit-tabs',
        useLatestPackageVersion: true,
        Component: TestComponent,
      });

    (sendUpgradePackagePolicyDryRun as MockFn).mockResolvedValue({
      data: [
        {
          diff: [mockPackagePolicy, mockPackagePolicyNewVersion],
        },
      ],
    });

    render();

    await waitFor(() => {
      expect(renderResult.getByText(/Upgrade integration/).closest('button')!).not.toBeDisabled();
      expect(
        renderResult.getByText(
          'This integration is ready to be upgraded from version 1.3.0 to 1.4.0. Review the changes below and save to upgrade.'
        )
      ).toBeInTheDocument();
    });
  });

  describe('agent version incompatibility', () => {
    const getPackageInfoByKey = jest.mocked(sendGetPackageInfoByKey);
    let actualGetPackageInfoByKey: ReturnType<typeof getPackageInfoByKey.getMockImplementation>;

    beforeEach(() => {
      actualGetPackageInfoByKey = getPackageInfoByKey.getMockImplementation();
      // Every package version requires agents on 9.4 or later
      getPackageInfoByKey.mockImplementation(async (...args) => {
        const response = await actualGetPackageInfoByKey!(...args);
        return {
          ...response,
          data: {
            ...response.data!,
            item: { ...response.data!.item, conditions: { agent: { version: '^9.4.0' } } },
          },
        };
      });
      (sendBulkGetAgentPolicies as MockFn).mockResolvedValue({
        data: {
          items: [
            {
              id: 'agent-policy-1',
              name: 'Agent policy 1',
              active_agents_per_version: [{ version: '9.3.1', count: 2 }],
            },
          ],
        },
      });
    });

    afterEach(() => {
      getPackageInfoByKey.mockImplementation(actualGetPackageInfoByKey!);
    });

    it('requires an acknowledgement before upgrading', async () => {
      (useUIExtension as MockFn)
        .mockReturnValueOnce({
          view: 'package-policy-edit',
          useLatestPackageVersion: true,
          Component: TestComponent,
        })
        .mockReturnValueOnce(undefined)
        .mockReturnValueOnce({
          view: 'package-policy-edit-tabs',
          useLatestPackageVersion: true,
          Component: TestComponent,
        });
      (sendUpgradePackagePolicyDryRun as MockFn).mockResolvedValue({
        data: [{ diff: [mockPackagePolicy, mockPackagePolicyNewVersion] }],
      });

      render();

      await waitFor(() => {
        expect(renderResult.getByTestId('incompatibleAgentVersionCallout')).toBeInTheDocument();
      });
      const upgradeBtn = renderResult.getByText(/Upgrade integration/).closest('button')!;
      expect(upgradeBtn).toBeDisabled();

      fireEvent.click(renderResult.getByTestId('acknowledgeAgentVersionIncompatibilityCheckbox'));
      await waitFor(() => expect(upgradeBtn).not.toBeDisabled());

      fireEvent.click(upgradeBtn);

      await waitFor(() => {
        expect(sendUpdatePackagePolicy).toHaveBeenCalledWith(
          'nginx-1',
          expect.objectContaining({ acknowledge_agent_version_incompatibility: true }),
          expect.anything()
        );
      });
    });

    it('does not require an acknowledgement when the agents already lack the inputs', async () => {
      // The current package version has the same condition
      (sendGetOnePackagePolicy as MockFn).mockResolvedValue({
        data: { item: { ...mockPackagePolicy, package_agent_version_condition: '^9.4.0' } },
      });
      (useUIExtension as MockFn)
        .mockReturnValueOnce({
          view: 'package-policy-edit',
          useLatestPackageVersion: true,
          Component: TestComponent,
        })
        .mockReturnValueOnce(undefined)
        .mockReturnValueOnce({
          view: 'package-policy-edit-tabs',
          useLatestPackageVersion: true,
          Component: TestComponent,
        });
      (sendUpgradePackagePolicyDryRun as MockFn).mockResolvedValue({
        data: [{ diff: [mockPackagePolicy, mockPackagePolicyNewVersion] }],
      });

      render();

      await waitFor(() => {
        expect(renderResult.getByText(/Upgrade integration/).closest('button')!).not.toBeDisabled();
      });
      expect(renderResult.queryByTestId('incompatibleAgentVersionCallout')).toBeNull();
    });

    it('asks to acknowledge an incompatibility reported by Fleet that the agent counts do not show', async () => {
      // e.g. without the Agents Read privilege, the agent policies have no agent counts
      (sendBulkGetAgentPolicies as MockFn).mockResolvedValue({
        data: { items: [{ id: 'agent-policy-1', name: 'Agent policy 1' }] },
      });
      (sendUpdatePackagePolicy as MockFn).mockResolvedValueOnce({
        error: {
          statusCode: 400,
          message: 'Cannot upgrade nginx to 1.4.0',
          attributes: {
            type: 'agent_version_incompatible',
            agent_version_block: {
              package_name: 'nginx',
              package_version: '1.4.0',
              version_condition: '^9.4.0',
            },
          },
        },
      });
      (useUIExtension as MockFn)
        .mockReturnValueOnce({
          view: 'package-policy-edit',
          useLatestPackageVersion: true,
          Component: TestComponent,
        })
        .mockReturnValueOnce(undefined)
        .mockReturnValueOnce({
          view: 'package-policy-edit-tabs',
          useLatestPackageVersion: true,
          Component: TestComponent,
        });
      (sendUpgradePackagePolicyDryRun as MockFn).mockResolvedValue({
        data: [{ diff: [mockPackagePolicy, mockPackagePolicyNewVersion] }],
      });

      render();

      let upgradeBtn: HTMLElement;
      await waitFor(() => {
        upgradeBtn = renderResult.getByText(/Upgrade integration/).closest('button')!;
        expect(upgradeBtn).not.toBeDisabled();
      });
      expect(renderResult.queryByTestId('incompatibleAgentVersionCallout')).toBeNull();

      fireEvent.click(upgradeBtn!);

      await waitFor(() => {
        expect(renderResult.getByTestId('incompatibleAgentVersionCallout')).toBeInTheDocument();
      });
      expect(upgradeBtn!).toBeDisabled();

      fireEvent.click(renderResult.getByTestId('acknowledgeAgentVersionIncompatibilityCheckbox'));
      await waitFor(() => expect(upgradeBtn).not.toBeDisabled());
      fireEvent.click(upgradeBtn!);

      await waitFor(() => {
        expect(sendUpdatePackagePolicy).toHaveBeenLastCalledWith(
          'nginx-1',
          expect.objectContaining({ acknowledge_agent_version_incompatibility: true }),
          expect.anything()
        );
      });
    });

    it('does not require an acknowledgement without version-specific policies', async () => {
      jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({
        ...allowedExperimentalValues,
        enableVersionSpecificPolicies: false,
      });
      (useUIExtension as MockFn)
        .mockReturnValueOnce({
          view: 'package-policy-edit',
          useLatestPackageVersion: true,
          Component: TestComponent,
        })
        .mockReturnValueOnce(undefined)
        .mockReturnValueOnce({
          view: 'package-policy-edit-tabs',
          useLatestPackageVersion: true,
          Component: TestComponent,
        });
      (sendUpgradePackagePolicyDryRun as MockFn).mockResolvedValue({
        data: [{ diff: [mockPackagePolicy, mockPackagePolicyNewVersion] }],
      });

      try {
        render();

        await waitFor(() => {
          expect(renderResult.getByTestId('incompatibleAgentVersionCallout')).toBeInTheDocument();
          expect(
            renderResult.getByText(/Upgrade integration/).closest('button')!
          ).not.toBeDisabled();
        });
        const callout = renderResult.getByTestId('incompatibleAgentVersionCallout');
        // The agents keep the integration's inputs: there is no data loss to acknowledge
        expect(callout).not.toHaveTextContent('would stop collecting');
        expect(
          renderResult.queryByTestId('acknowledgeAgentVersionIncompatibilityCheckbox')
        ).toBeNull();
        expect(renderResult.getByText('Ready to upgrade')).toBeInTheDocument();
      } finally {
        jest.mocked(ExperimentalFeaturesService.get).mockRestore();
      }
    });

    it('does not require an acknowledgement for other edits', async () => {
      render();

      await waitFor(() => {
        expect(renderResult.getByTestId('incompatibleAgentVersionCallout')).toBeInTheDocument();
      });
      expect(
        renderResult.queryByTestId('acknowledgeAgentVersionIncompatibilityCheckbox')
      ).toBeNull();

      fireEvent.click(renderResult.getByRole('switch'));
      fireEvent.click(renderResult.getByText('Save integration').closest('button')!);

      await waitFor(() => {
        expect(sendUpdatePackagePolicy).toHaveBeenCalledWith(
          'nginx-1',
          expect.not.objectContaining({ acknowledge_agent_version_incompatibility: true }),
          expect.anything()
        );
      });
    });
  });

  it('should show review field conflicts if package useLatestPackageVersion and has conflicts', async () => {
    (useUIExtension as MockFn)
      .mockReturnValueOnce({
        view: 'package-policy-edit',
        useLatestPackageVersion: true,
        Component: TestComponent,
      })
      .mockReturnValueOnce(undefined)
      .mockReturnValueOnce({
        view: 'package-policy-edit-tabs',
        useLatestPackageVersion: true,
        Component: TestComponent,
      });

    (sendUpgradePackagePolicyDryRun as MockFn).mockResolvedValue({
      data: [
        {
          hasErrors: true,
          diff: [mockPackagePolicy, mockPackagePolicyNewVersion],
        },
      ],
    });

    render();

    await waitFor(() => {
      expect(renderResult.getByText('Review field conflicts')).toBeInTheDocument();
    });
  });

  it('should not show confirmation modal if package is on agentless policy', async () => {
    (sendBulkGetAgentPoliciesForRq as MockFn).mockResolvedValue({ data: [{ agents: 1 }] });
    (useGetOnePackagePolicyQuery as MockFn).mockReturnValue({
      data: {
        item: mockPackagePolicyAgentless,
      },
    });
    (sendGetOnePackagePolicy as MockFn).mockResolvedValue({
      data: {
        item: mockPackagePolicyAgentless,
      },
    });
    (sendGetOneAgentPolicy as MockFn).mockResolvedValue({
      data: {
        item: {
          id: 'agentless',
          name: 'Agentless policy',
          namespace: 'default',
          supports_agentless: true,
        },
      },
    });

    render();

    await waitFor(() => {
      expect(renderResult.getByText('Collect logs from Nginx instances')).toBeInTheDocument();
    });

    fireEvent.click(renderResult.getAllByTestId('PackagePolicy.InputStreamConfig.Switch')[0]);

    fireEvent.click(renderResult.getByText('Save integration').closest('button')!);

    await waitFor(() => expect(sendUpdatePackagePolicy).toHaveBeenCalled());
  });

  it('should hide the multiselect agent policies when agent policy is agentless', async () => {
    (useGetAgentPolicies as MockFn).mockReturnValue({
      data: {
        items: [{ id: 'agent-policy-1', name: 'Agent policy 1', supports_agentless: true }],
      },
      isLoading: false,
    });

    render();

    expect(renderResult.queryByTestId('agentPolicyMultiSelect')).not.toBeInTheDocument();
  });

  it('passes existing var_group selections to configure step', async () => {
    const varGroupSelections = { auth_method: 'oauth' };

    (useGetOnePackagePolicyQuery as MockFn).mockReturnValueOnce({
      data: {
        item: { ...mockPackagePolicy, var_group_selections: varGroupSelections },
      },
    });
    (sendGetOnePackagePolicy as MockFn).mockResolvedValueOnce({
      data: {
        item: { ...mockPackagePolicy, var_group_selections: varGroupSelections },
      },
    });

    render();

    await waitFor(() => {
      expect(lastStepConfigureProps?.varGroupSelections).toEqual(varGroupSelections);
    });
  });

  it('computes default var_group selections when missing', async () => {
    (sendGetPackageInfoByKey as MockFn).mockImplementationOnce((name: string, version: string) =>
      Promise.resolve({
        data: {
          item: {
            name,
            title: 'Nginx',
            version,
            release: 'ga',
            description: 'Collect logs and metrics from Nginx HTTP servers with Elastic Agent.',
            policy_templates: [
              {
                name: 'nginx',
                title: 'Nginx logs and metrics',
                description: 'Collect logs and metrics from Nginx instances',
                inputs: [
                  {
                    type: 'logfile',
                    title: 'Collect logs from Nginx instances',
                    description: 'Collecting Nginx access and error logs',
                  },
                ],
                multiple: true,
              },
            ],
            var_groups: [
              {
                name: 'auth_method',
                title: 'Auth method',
                selector_title: 'Select auth method',
                options: [
                  { name: 'api_key', title: 'API key', vars: ['api_key'] },
                  { name: 'oauth', title: 'OAuth', vars: ['client_id'] },
                ],
              },
            ],
            data_streams: [
              {
                type: 'logs',
                dataset: 'nginx.access',
                title: 'Nginx access logs',
                release: 'experimental',
                ingest_pipeline: 'default',
                streams: [
                  {
                    input: 'logfile',
                    vars: [
                      {
                        name: 'paths',
                        type: 'text',
                        title: 'Paths',
                        multi: true,
                        required: true,
                        show_user: true,
                        default: ['/var/log/nginx/access.log*'],
                      },
                    ],
                    template_path: 'stream.yml.hbs',
                    title: 'Nginx access logs',
                    description: 'Collect Nginx access logs',
                    enabled: true,
                  },
                ],
                package: 'nginx',
                path: 'access',
              },
            ],
            latestVersion: version,
            keepPoliciesUpToDate: false,
            status: 'not_installed',
          },
        },
        isLoading: false,
      })
    );

    render();

    await waitFor(() => {
      expect(lastStepConfigureProps?.varGroupSelections).toEqual({ auth_method: 'api_key' });
    });
  });

  describe('modify agent policies', () => {
    beforeEach(() => {
      useMultipleAgentPoliciesMock.mockReturnValue({ canUseMultipleAgentPolicies: true });

      (sendBulkGetAgentPoliciesForRq as jest.MockedFunction<any>).mockResolvedValue({
        data: [],
      });
      jest.clearAllMocks();
    });

    it('should create agent policy with sys monitoring when new agent policy button is clicked', async () => {
      render();

      await waitFor(() => {
        expect(renderResult.getByTestId('agentPolicyMultiItem')).toHaveAttribute(
          'title',
          'Agent policy 1'
        );
      });

      fireEvent.click(renderResult.getByTestId('createNewAgentPolicyButton'));

      fireEvent.click(renderResult.getByText(/Save integration/).closest('button')!);

      fireEvent.click(renderResult.getAllByText(/Save and deploy changes/)[1].closest('button')!);

      await waitFor(() => {
        expect(sendCreateAgentPolicy as jest.MockedFunction<any>).toHaveBeenCalledWith(
          {
            description: '',
            monitoring_enabled: ['logs', 'metrics', 'traces'],
            name: 'Agent policy 2',
            namespace: 'default',
            inactivity_timeout: 1209600,
            is_protected: false,
          },
          { withSysMonitoring: true }
        );
        expect(sendUpdatePackagePolicy).toHaveBeenCalledWith(
          'nginx-1',
          expect.objectContaining({
            policy_ids: ['agent-policy-1', 'agent-policy-2'],
          }),
          expect.objectContaining({ onIacPersistError: expect.any(Function) })
        );
      });
    });

    it('should not remove managed policy when policies are modified', async () => {
      (sendBulkGetAgentPolicies as MockFn).mockImplementation((ids: string[]) => {
        const items = [];
        if (ids.includes('agent-policy-1')) {
          items.push({ id: 'agent-policy-1', name: 'Agent policy 1', is_managed: true });
        }
        if (ids.includes('fleet-server-policy')) {
          items.push({ id: 'fleet-server-policy', name: 'Fleet Server Policy' });
        }
        return Promise.resolve({
          data: {
            items,
          },
        });
      });
      (useGetAgentPolicies as MockFn).mockReturnValue({
        data: {
          items: [
            { id: 'agent-policy-1', name: 'Agent policy 1', is_managed: true },
            { id: 'fleet-server-policy', name: 'Fleet Server Policy' },
          ],
        },
        isLoading: false,
      });

      render();

      await waitFor(() => {
        expect(renderResult.getByTestId('agentPolicyMultiSelect')).toBeInTheDocument();
      });

      fireEvent.click(renderResult.getByTestId('comboBoxToggleListButton'));

      await waitFor(() => expect(renderResult.queryByText('Agent policy 1')).toBeNull());

      fireEvent.click(renderResult.getByText('Fleet Server Policy'));

      await waitFor(() => Promise.resolve(null));

      fireEvent.click(renderResult.getByText(/Save integration/).closest('button')!);

      fireEvent.click(renderResult.getAllByText(/Save and deploy changes/)[1].closest('button')!);

      await waitFor(() =>
        expect(sendUpdatePackagePolicy).toHaveBeenCalledWith(
          'nginx-1',
          expect.objectContaining({
            policy_ids: ['agent-policy-1', 'fleet-server-policy'],
          }),
          expect.objectContaining({ onIacPersistError: expect.any(Function) })
        )
      );
    });
  });

  describe('agentless policies UI kill switch', () => {
    it('skips the package-policy read when the isAgentless hint is set and the switch is on', async () => {
      jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({
        enableAgentlessPoliciesUI: true,
      } as any);
      testRenderer.history.push('?isAgentless=true');
      render();

      await waitFor(() => {
        expect(useGetOnePackagePolicyQuery).toHaveBeenCalledWith('nginx-1', { enabled: false });
      });
    });

    it('ignores the isAgentless hint and keeps the package-policy read when the switch is off', async () => {
      jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({
        enableAgentlessPoliciesUI: false,
      } as any);
      testRenderer.history.push('?isAgentless=true');
      render();

      await waitFor(() => {
        expect(useGetOnePackagePolicyQuery).toHaveBeenCalledWith('nginx-1', { enabled: true });
      });
      // The form then loads through the legacy package-policy read path.
      await waitFor(() => {
        expect(renderResult.getByDisplayValue('nginx-1')).toBeInTheDocument();
      });
    });
  });
});
