/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Route } from '@kbn/shared-ux-router';
import React from 'react';
import { fireEvent, act, waitFor } from '@testing-library/react';

import { sendCreateAgentlessPolicy } from '../../../../../../hooks/use_request/agentless_policy';
import { IAC_TEMPLATE_WRITE_FAILED_TOAST } from '../../../../../../components/cloud_connector/constants';

import type { MockedFleetStartServices, TestRenderer } from '../../../../../../mock';
import { createFleetTestRendererMock } from '../../../../../../mock';
import { ExperimentalFeaturesService } from '../../../../../../services';
import {
  INTEGRATIONS_ROUTING_PATHS,
  pagePathGetters,
  PLUGIN_ID,
  INTEGRATIONS_PLUGIN_ID,
} from '../../../../constants';
import type { CreatePackagePolicyRouteState } from '../../../../types';
import {
  sendCreatePackagePolicyForRq,
  useBulkGetAgentPoliciesQuery,
  sendCreateAgentPolicy,
  sendGetAgentStatus,
  useIntraAppState,
  useStartServices,
  useGetPackageInfoByKeyQuery,
  useConfig,
  useFleetStatus,
} from '../../../../hooks';

jest.mock('../../../../../../services/use_yaml', () => ({
  useYaml: () => require('yaml'),
}));

jest.mock('../components/steps/components/use_policies', () => {
  return {
    ...jest.requireActual('../components/steps/components/use_policies'),
    useAllNonManagedAgentPolicies: jest.fn().mockReturnValue([
      {
        id: 'agent-policy-1',
        name: 'Agent policy 1',
        namespace: 'default',
        unprivileged_agents: 1,
      },
    ]),
  };
});

jest.mock(
  '../../../../../../components/cloud_connector/aws_connect_setup/aws_identity_federation_setup',
  () => ({
    AwsIdentityFederationSetup: ({
      onReadyChange,
      onConnectorIdChange,
    }: {
      onReadyChange: (ready: boolean) => void;
      onConnectorIdChange: (id: string | undefined, name?: string) => void;
    }) => (
      <button
        type="button"
        onClick={() => {
          onConnectorIdChange('connector-1', 'First');
          onReadyChange(true);
        }}
      >
        Report identity ready
      </button>
    ),
  })
);

jest.mock('../../../../../../components/cloud_connector/hooks/use_get_cloud_connectors', () => ({
  useGetCloudConnectors: () => ({
    data: [
      {
        id: 'connector-1',
        name: 'First',
        cloudProvider: 'aws',
        accountType: 'single-account',
        vars: {
          role_arn: {
            type: 'text',
            value: 'arn:aws:iam::123456789012:role/ElasticFederatedIdentity',
          },
        },
        packagePolicyCount: 0,
        created_at: '2026-11-26T10:00:00.000Z',
        updated_at: '2026-11-26T10:00:00.000Z',
      },
    ],
    isLoading: false,
  }),
}));

jest.mock('../../../../../../hooks/use_request/agentless_policy');

jest.mock('../../../../hooks', () => {
  return {
    ...jest.requireActual('../../../../hooks'),
    useConfig: jest.fn().mockReturnValue({
      agents: { enabled: true },
    }),
    useFleetStatus: jest.fn().mockReturnValue({ isReady: true } as any),
    sendGetStatus: jest
      .fn()
      .mockResolvedValue({ data: { isReady: true, missing_requirements: [] } }),
    sendGetAgentStatus: jest.fn().mockResolvedValue({ data: { results: { active: 0 } } }),
    useGetAgentPolicies: jest.fn().mockReturnValue({
      data: {
        items: [
          {
            id: 'agent-policy-1',
            name: 'Agent policy 1',
            namespace: 'default',
            unprivileged_agents: 1,
          },
        ],
      },
      error: undefined,
      isLoading: false,
      resendRequest: jest.fn(),
    } as any),
    sendGetOneAgentPolicy: jest.fn().mockResolvedValue({
      data: {
        item: {
          id: 'agent-policy-1',
          name: 'Agent policy 1',
          namespace: 'default',
          unprivileged_agents: 1,
        },
      },
    }),
    sendBulkGetAgentPolicies: jest.fn().mockImplementation((ids) =>
      Promise.resolve({
        data: { items: ids.map((id: string) => ({ id, package_policies: [] })) },
      })
    ),
    useGetPackageInfoByKeyQuery: jest.fn(),
    useBulkGetAgentPoliciesQuery: jest.fn((...args) =>
      jest.requireActual('../../../../hooks').useBulkGetAgentPoliciesQuery(...args)
    ),
    sendGetSettings: jest.fn().mockResolvedValue({
      data: { item: {} },
    }),
    sendCreatePackagePolicyForRq: jest.fn().mockResolvedValue({
      item: {
        id: 'policy-1',
        inputs: [],
        policy_ids: ['agent-policy-1'],
        package: { name: 'nginx', version: '1.3.0', title: 'Nginx' },
      },
    }),
    sendCreateAgentPolicy: jest.fn().mockResolvedValue({
      data: { item: { id: 'agent-policy-2', name: 'Agent policy 2', namespace: 'default' } },
    }),
    useIntraAppState: jest.fn().mockReturnValue({}),
    useStartServices: jest.fn().mockReturnValue({
      application: { navigateToApp: jest.fn() },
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
      cloud: {
        isServerlessEnabled: false,
      },
    }),
  };
});

jest.mock('./components/package_documentation_modal', () => ({
  PackageDocumentationModal: ({ onClose }: { onClose: () => void }) => (
    <div data-test-subj="packageDocumentationModal" role="dialog">
      <button onClick={onClose}>Close modal</button>
    </div>
  ),
}));

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useLocation: jest.fn().mockReturnValue({ search: '' }),
  useHistory: jest.fn().mockReturnValue({
    push: jest.fn(),
    listen: jest.fn(),
    location: {
      search: '',
    },
  }),
}));

import type { AgentlessDeploymentReleaseStatus } from '../../../../../../../common/types';
import {
  SETUP_TECHNOLOGY_SELECTOR_TEST_SUBJ,
  SETUP_TECHNOLOGY_SELECTOR_BETA_BADGE_TEST_SUBJ,
} from '../../../../../../services/setup_technology_selector';

import { CreatePackagePolicySinglePage } from '.';

const AGENTLESS_OPTION_SELECTOR = '#SetupTechnologySelector_agentless';
const AGENT_BASED_OPTION_SELECTOR = '#SetupTechnologySelector_agent-based';

// mock console.debug to prevent noisy logs from console.debugs in ./index.tsx
let consoleDebugMock: any;
beforeAll(() => {
  consoleDebugMock = jest.spyOn(console, 'debug').mockImplementation(() => {});
});
afterAll(() => {
  consoleDebugMock.mockRestore();
});

describe('When on the package policy create page', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  const createPageUrlPath = pagePathGetters.add_integration_to_policy({ pkgkey: 'nginx-1.3.0' })[1];

  let testRenderer: TestRenderer;
  let renderResult: ReturnType<typeof testRenderer.render>;
  const render = (queryParamsPolicyId?: string, integration?: string) =>
    (renderResult = testRenderer.render(
      <Route path={INTEGRATIONS_ROUTING_PATHS.add_integration_to_policy}>
        <CreatePackagePolicySinglePage
          returnTarget="integration-overview"
          queryParamsPolicyId={queryParamsPolicyId}
          prerelease={false}
          pkgName={integration ? 'aws' : 'nginx'}
          pkgVersion={integration ? '8.12.0' : '1.3.0'}
          integration={integration}
        />
      </Route>
    ));

  function getMockPackageInfo(options?: {
    requiresRoot?: boolean;
    dataStreamRequiresRoot?: boolean;
    version?: string;
    agentless?: {
      enabled: boolean;
      release?: AgentlessDeploymentReleaseStatus;
      isDefault?: boolean;
    };
    dualMode?: boolean;
  }) {
    const { agentless } = options ?? {};
    return {
      data: {
        item: {
          name: 'nginx',
          title: 'Nginx',
          version: options?.version ?? '1.3.0',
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
              deployment_modes: agentless?.enabled
                ? {
                    agentless: {
                      enabled: true,
                      organization: 'org',
                      division: 'division',
                      team: 'team',
                      ...(agentless.release !== undefined && { release: agentless.release }),
                      ...(agentless.isDefault !== undefined && { is_default: agentless.isDefault }),
                    },
                    ...(options?.dualMode && { default: { enabled: true } }),
                  }
                : { agentless: { enabled: false } },
            },
          ],
          data_streams: [
            {
              type: 'logs',
              name: 'access logs',
              dataset: 'nginx.access',
              title: 'Nginx access logs',
              ingest_pipeline: 'default',
              agent: {
                privileges: {
                  root: options?.dataStreamRequiresRoot,
                },
              },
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
              title: 'Nginx error logs',
              release: 'ga',
              type: 'logs',
              package: 'nginx',
              dataset: 'nginx.error',
              path: 'error',
              ingest_pipeline: 'default',
              agent: {
                privileges: {
                  root: options?.dataStreamRequiresRoot,
                },
              },
              streams: [
                {
                  input: 'logfile',
                  title: 'Nginx error logs',
                  template_path: 'stream.yml.hbs',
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
                  description: 'Collect Nginx error logs',
                },
              ],
            },
          ],
          latestVersion: '1.3.0',
          keepPoliciesUpToDate: false,
          status: 'not_installed',
          agent: {
            privileges: {
              root: options?.requiresRoot,
            },
          },
        },
      },
      isLoading: false,
    };
  }

  beforeEach(() => {
    testRenderer = createFleetTestRendererMock();
    mockApiCalls(testRenderer.startServices.http);
    testRenderer.mountHistory.push(createPageUrlPath);

    jest.mocked(useStartServices().application.navigateToApp).mockReset();

    (useGetPackageInfoByKeyQuery as jest.Mock).mockReturnValue(getMockPackageInfo());
  });

  describe('And Route state is provided via Fleet HashRouter', () => {
    let expectedRouteState: CreatePackagePolicyRouteState;

    beforeEach(() => {
      expectedRouteState = {
        onCancelUrl: 'http://cancel/url/here',
        onCancelNavigateTo: [PLUGIN_ID, { path: '/cancel/url/here' }],
      };

      testRenderer.mountHistory.replace({
        pathname: createPageUrlPath,
        state: expectedRouteState,
      });

      (useIntraAppState as jest.MockedFunction<any>).mockReturnValue(expectedRouteState);
    });

    describe('and the cancel Link or Button is clicked', () => {
      let cancelLink: HTMLAnchorElement;
      let cancelButton: HTMLAnchorElement;

      beforeEach(async () => {
        render();

        cancelLink = renderResult.getByTestId(
          'createPackagePolicy_cancelBackLink'
        ) as HTMLAnchorElement;

        cancelButton = (await renderResult.findByTestId(
          'createPackagePolicyCancelButton'
        )) as HTMLAnchorElement;
      });

      test('should use custom "cancel" URL', () => {
        expect(cancelLink.href).toBe(expectedRouteState.onCancelUrl);
        expect(cancelButton.href).toBe(expectedRouteState.onCancelUrl);
      }, 10000);
    });
  });

  describe('When the package has a non FIPS policy template', () => {
    const NON_FIPS_INPUT_TITLE = 'Collect metrics from Nginx stub status';

    const mockPackageWithNonFipsTemplate = () => {
      const mockPackageInfo = getMockPackageInfo();
      const item = mockPackageInfo.data.item as any;
      item.policy_templates.push({
        name: 'nginx_metrics',
        title: 'Nginx metrics',
        description: 'Collect metrics from Nginx instances',
        fips_compatible: false,
        inputs: [{ type: 'nginx/metrics', title: NON_FIPS_INPUT_TITLE, description: 'metrics' }],
        multiple: true,
      });
      item.data_streams.push({
        type: 'metrics',
        dataset: 'nginx.stubstatus',
        title: 'Nginx stub status',
        ingest_pipeline: 'default',
        package: 'nginx',
        path: 'stubstatus',
        streams: [
          {
            input: 'nginx/metrics',
            title: 'Nginx stub status metrics',
            template_path: 'stream.yml.hbs',
            description: 'Collect Nginx stub status metrics',
            enabled: true,
          },
        ],
      });
      (useGetPackageInfoByKeyQuery as jest.Mock).mockReturnValue(mockPackageInfo);
    };

    afterEach(() => {
      (useFleetStatus as jest.Mock).mockReturnValue({ isReady: true });
    });

    it('should not show the inputs of the non FIPS policy template when FIPS is enabled', async () => {
      mockPackageWithNonFipsTemplate();
      (useFleetStatus as jest.Mock).mockReturnValue({ isReady: true, isFipsEnabled: true });

      act(() => {
        render();
      });

      expect(
        await renderResult.findByText('Collect logs from Nginx instances')
      ).toBeInTheDocument();
      expect(renderResult.queryByText(NON_FIPS_INPUT_TITLE)).not.toBeInTheDocument();
    });

    it('should not initialize the inputs before the FIPS status is loaded', async () => {
      mockPackageWithNonFipsTemplate();
      (useFleetStatus as jest.Mock).mockReturnValue({ isReady: false, isLoading: true });

      act(() => {
        render();
      });

      expect(renderResult.queryByText('Collect logs from Nginx instances')).not.toBeInTheDocument();
      expect(renderResult.queryByText(NON_FIPS_INPUT_TITLE)).not.toBeInTheDocument();

      (useFleetStatus as jest.Mock).mockReturnValue({
        isReady: true,
        isLoading: false,
        isFipsEnabled: true,
      });
      act(() => {
        renderResult.rerender(
          <Route path={INTEGRATIONS_ROUTING_PATHS.add_integration_to_policy}>
            <CreatePackagePolicySinglePage
              returnTarget="integration-overview"
              prerelease={false}
              pkgName={'nginx'}
              pkgVersion={'1.3.0'}
            />
          </Route>
        );
      });

      expect(
        await renderResult.findByText('Collect logs from Nginx instances')
      ).toBeInTheDocument();
      expect(renderResult.queryByText(NON_FIPS_INPUT_TITLE)).not.toBeInTheDocument();
    });

    it('should show the inputs of the non FIPS policy template when FIPS is not enabled', async () => {
      mockPackageWithNonFipsTemplate();
      (useFleetStatus as jest.Mock).mockReturnValue({ isReady: true, isFipsEnabled: false });

      act(() => {
        render();
      });

      expect(
        await renderResult.findByText('Collect logs from Nginx instances')
      ).toBeInTheDocument();
      expect(await renderResult.findByText(NON_FIPS_INPUT_TITLE)).toBeInTheDocument();
    });
  });

  describe('Submit page', () => {
    const newPackagePolicy = {
      description: '',
      enabled: true,
      inputs: [
        {
          enabled: true,
          policy_template: 'nginx',
          streams: [
            {
              data_stream: {
                dataset: 'nginx.access',
                type: 'logs',
              },
              enabled: true,
              vars: {
                paths: {
                  type: 'text',
                  value: ['/var/log/nginx/access.log*'],
                },
              },
            },
            {
              data_stream: {
                dataset: 'nginx.error',
                type: 'logs',
              },
              enabled: true,
              vars: {
                paths: {
                  type: 'text',
                  value: ['/var/log/nginx/error.log*'],
                },
              },
            },
          ],
          type: 'logfile',
        },
      ],
      name: 'nginx-1',
      namespace: '',
      package: {
        name: 'nginx',
        title: 'Nginx',
        version: '1.3.0',
      },
      policy_ids: ['agent-policy-1'],
      vars: undefined,
    };

    beforeEach(() => {
      (sendCreatePackagePolicyForRq as jest.MockedFunction<any>).mockClear();
    });

    test('should show root privileges callout on create page', async () => {
      (useGetPackageInfoByKeyQuery as jest.Mock).mockReturnValue(
        getMockPackageInfo({ requiresRoot: true })
      );
      await act(async () => {
        render('agent-policy-1');
      });

      await waitFor(() => {
        expect(renderResult.getByText('Requires root privileges')).toBeInTheDocument();
        expect(renderResult.getByTestId('rootPrivilegesCallout').textContent).toContain(
          'Elastic Agent needs to be run with root/administrator privileges for this integration.'
        );
      });
    });

    test('should show root privileges callout with data streams on create page', async () => {
      (useGetPackageInfoByKeyQuery as jest.Mock).mockReturnValue(
        getMockPackageInfo({ dataStreamRequiresRoot: true })
      );
      await act(async () => {
        render('agent-policy-1');
      });

      await waitFor(() => {
        expect(renderResult.getByText('Requires root privileges')).toBeInTheDocument();
        expect(renderResult.getByTestId('rootPrivilegesCallout').textContent).toContain(
          'This integration has the following data streams that require Elastic Agents to have root privileges. To ensure that all data required by the integration can be collected, enroll agents using an account with root privileges.'
        );
        expect(renderResult.getByTestId('rootPrivilegesCallout').textContent).toContain(
          'Nginx access logs'
        );
      });
    });

    test('should create package policy on submit when query param agent policy id is set', async () => {
      await act(async () => {
        render('agent-policy-1');
      });

      let saveBtn: HTMLElement;

      await waitFor(() => {
        saveBtn = renderResult.getByText(/Save and continue/).closest('button')!;
        expect(saveBtn).not.toBeDisabled();
      });

      await act(async () => {
        fireEvent.click(saveBtn);
      });

      expect(sendCreatePackagePolicyForRq as jest.MockedFunction<any>).toHaveBeenCalledWith(
        {
          ...newPackagePolicy,
          policy_ids: ['agent-policy-1'],
          force: false,
          create_dataset_templates: true,
        },
        expect.objectContaining({ onIacPersistError: expect.any(Function) })
      );
      expect(sendCreateAgentPolicy as jest.MockedFunction<any>).not.toHaveBeenCalled();

      await waitFor(() => {
        expect(renderResult.getByText('Nginx integration added')).toBeInTheDocument();
      });
    });

    test('requires acknowledging that some agents would stop collecting data before saving', async () => {
      const packageInfo = getMockPackageInfo();
      (useGetPackageInfoByKeyQuery as jest.Mock).mockReturnValue({
        ...packageInfo,
        data: {
          ...packageInfo.data,
          item: { ...packageInfo.data.item, conditions: { agent: { version: '^9.4.0' } } },
        },
      });
      const bulkGetAgentPoliciesQuery = jest.mocked(useBulkGetAgentPoliciesQuery);
      const actualBulkGetAgentPoliciesQuery = bulkGetAgentPoliciesQuery.getMockImplementation();
      bulkGetAgentPoliciesQuery.mockReturnValue({
        data: {
          items: [
            {
              id: 'agent-policy-1',
              active_agents_per_version: [
                { version: '9.3.1', count: 2 },
                { version: '9.4.0', count: 1 },
              ],
            },
          ],
        },
      } as unknown as ReturnType<typeof useBulkGetAgentPoliciesQuery>);

      try {
        await act(async () => {
          render('agent-policy-1');
        });

        await waitFor(() => {
          expect(renderResult.getByTestId('incompatibleAgentVersionCallout')).toBeInTheDocument();
        });
        const saveBtn = renderResult.getByText(/Save and continue/).closest('button')!;
        expect(saveBtn).toBeDisabled();

        await act(async () => {
          fireEvent.click(
            renderResult.getByTestId('acknowledgeAgentVersionIncompatibilityCheckbox')
          );
        });
        await waitFor(() => expect(saveBtn).not.toBeDisabled());

        await act(async () => {
          fireEvent.click(saveBtn);
        });

        expect(sendCreatePackagePolicyForRq as jest.MockedFunction<any>).toHaveBeenCalledWith(
          expect.objectContaining({ acknowledge_agent_version_incompatibility: true }),
          expect.anything()
        );
      } finally {
        bulkGetAgentPoliciesQuery.mockImplementation(actualBulkGetAgentPoliciesQuery!);
      }
    });

    test('asks to acknowledge an incompatibility reported by Fleet that the agent counts do not show', async () => {
      // e.g. without the Agents Read privilege, the agent policies have no agent counts
      const packageInfo = getMockPackageInfo();
      (useGetPackageInfoByKeyQuery as jest.Mock).mockReturnValue({
        ...packageInfo,
        data: {
          ...packageInfo.data,
          item: { ...packageInfo.data.item, conditions: { agent: { version: '^9.4.0' } } },
        },
      });
      (sendCreatePackagePolicyForRq as jest.MockedFunction<any>).mockRejectedValueOnce({
        statusCode: 400,
        message: 'Cannot add nginx 1.3.0 to the selected agent policies',
        attributes: {
          type: 'agent_version_incompatible',
          agent_version_block: {
            package_name: 'nginx',
            package_version: '1.3.0',
            version_condition: '^9.4.0',
          },
        },
      });
      await act(async () => {
        render('agent-policy-1');
      });

      let saveBtn: HTMLElement;
      await waitFor(() => {
        saveBtn = renderResult.getByText(/Save and continue/).closest('button')!;
        expect(saveBtn).not.toBeDisabled();
      });
      expect(renderResult.queryByTestId('incompatibleAgentVersionCallout')).toBeNull();

      await act(async () => {
        fireEvent.click(saveBtn);
      });

      await waitFor(() => {
        expect(renderResult.getByTestId('incompatibleAgentVersionCallout')).toBeInTheDocument();
      });
      expect(saveBtn!).toBeDisabled();

      await act(async () => {
        fireEvent.click(renderResult.getByTestId('acknowledgeAgentVersionIncompatibilityCheckbox'));
      });
      await waitFor(() => expect(saveBtn).not.toBeDisabled());
      await act(async () => {
        fireEvent.click(saveBtn);
      });

      expect(sendCreatePackagePolicyForRq as jest.MockedFunction<any>).toHaveBeenLastCalledWith(
        expect.objectContaining({ acknowledge_agent_version_incompatibility: true }),
        expect.anything()
      );
    });

    test('warns when the policy saved but its cloud connector could not record the template details', async () => {
      // The request helper reports the failed template-details write through the options it is handed;
      // the save itself succeeded, so the page must add a warning next to the success toast.
      (sendCreatePackagePolicyForRq as jest.MockedFunction<any>).mockImplementationOnce(
        async (_body: unknown, options?: { onIacPersistError?: (error: Error) => void }) => {
          options?.onIacPersistError?.(new Error('boom'));
          return {
            item: {
              id: 'policy-1',
              inputs: [],
              policy_ids: ['agent-policy-1'],
              package: { name: 'nginx', version: '1.3.0', title: 'Nginx' },
            },
          };
        }
      );
      await act(async () => {
        render('agent-policy-1');
      });

      let saveBtn: HTMLElement;
      await waitFor(() => {
        saveBtn = renderResult.getByText(/Save and continue/).closest('button')!;
        expect(saveBtn).not.toBeDisabled();
      });
      await act(async () => {
        fireEvent.click(saveBtn);
      });

      expect(useStartServices().notifications.toasts.addWarning).toHaveBeenCalledWith(
        IAC_TEMPLATE_WRITE_FAILED_TOAST
      );
      await waitFor(() => {
        expect(renderResult.getByText('Nginx integration added')).toBeInTheDocument();
      });
    });

    describe('On save navigate', () => {
      async function setupSaveNavigate(
        routeState: any,
        queryParamsPolicyId?: string,
        modalButtonText: RegExp = /Add Elastic Agent to your hosts/
      ) {
        (useIntraAppState as jest.MockedFunction<any>).mockReturnValue(routeState);
        render(queryParamsPolicyId);

        await act(async () => {
          fireEvent.click(renderResult.getByText('Existing hosts')!);
        });

        await act(async () => {
          fireEvent.click(renderResult.getByText(/Save and continue/).closest('button')!);
        });

        await waitFor(
          async () => {
            expect(
              await renderResult.findByText(/Add Elastic Agent to your hosts/)
            ).toBeInTheDocument();
          },
          { timeout: 10000 }
        );

        await act(async () => {
          fireEvent.click(renderResult.getByText(modalButtonText).closest('button')!);
        });
      }

      test('should navigate to save navigate path if set', async () => {
        const routeState = {
          onSaveNavigateTo: [PLUGIN_ID, { path: '/save/url/here' }],
        };

        await setupSaveNavigate(routeState);

        expect(useStartServices().application.navigateToApp).toHaveBeenCalledWith(PLUGIN_ID, {
          path: '/save/url/here',
        });
      });

      test('should navigate to save navigate path with query param if set', async () => {
        const routeState = {
          onSaveNavigateTo: [PLUGIN_ID, { path: '/save/url/here' }],
          onSaveQueryParams: {
            openEnrollmentFlyout: true,
          },
        };
        const queryParamsPolicyId = 'agent-policy-1';
        await setupSaveNavigate(routeState, queryParamsPolicyId);

        expect(useStartServices().application.navigateToApp).toHaveBeenCalledWith(PLUGIN_ID, {
          path: '/save/url/here?openEnrollmentFlyout=true',
        });
      });

      test('should navigate to save navigate app if set', async () => {
        const routeState = {
          onSaveNavigateTo: [PLUGIN_ID],
        };
        await setupSaveNavigate(routeState);

        expect(useStartServices().application.navigateToApp).toHaveBeenCalledWith(PLUGIN_ID);
      });

      test('should navigate to integration policies page with the add agent help param if no route state and the agent is added later', async () => {
        await setupSaveNavigate({}, undefined, /Add Elastic Agent later/);

        expect(useStartServices().application.navigateToApp).toHaveBeenCalledWith(
          INTEGRATIONS_PLUGIN_ID,
          {
            path: '/detail/nginx-1.3.0/policies?showAddAgentHelpForPolicyId=agent-policy-1',
          }
        );
      });

      test('should navigate to integration policies page with the add agent param if no route state and no queryParamsPolicyId', async () => {
        await setupSaveNavigate({});

        expect(useStartServices().application.navigateToApp).toHaveBeenCalledWith(
          INTEGRATIONS_PLUGIN_ID,
          {
            path: '/detail/nginx-1.3.0/policies?addAgentToPolicyId=agent-policy-1',
          }
        );
      });
    });

    test('should create agent policy without sys monitoring when new hosts is selected for system integration', async () => {
      (useGetPackageInfoByKeyQuery as jest.Mock).mockReturnValue({
        ...getMockPackageInfo(),
        data: {
          item: {
            ...getMockPackageInfo().data!.item,
            name: 'system',
          },
        },
      });

      await act(async () => {
        render();
      });

      await waitFor(() => {
        renderResult.getByDisplayValue('Agent policy 2');
      });

      await act(async () => {
        fireEvent.click(renderResult.getByText(/Save and continue/).closest('button')!);
      });

      expect(sendCreateAgentPolicy as jest.MockedFunction<any>).toHaveBeenCalledWith(
        {
          description: '',
          monitoring_enabled: ['logs', 'metrics', 'traces'],
          name: 'Agent policy 2',
          namespace: 'default',
          inactivity_timeout: 1209600,
          is_protected: false,
        },
        { withSysMonitoring: false }
      );
    });

    describe('Without query param', () => {
      beforeEach(async () => {
        await act(async () => {
          render();
        });

        (sendCreateAgentPolicy as jest.MockedFunction<any>).mockClear();
        (sendCreatePackagePolicyForRq as jest.MockedFunction<any>).mockClear();
        (sendGetAgentStatus as jest.MockedFunction<any>).mockResolvedValue({
          data: { results: { active: 0 } },
        });
      });

      test('should create agent policy before creating package policy on submit when new hosts is selected', async () => {
        await waitFor(() => {
          renderResult.getByDisplayValue('Agent policy 2');
        });

        await act(async () => {
          fireEvent.click(renderResult.getByText(/Save and continue/).closest('button')!);
        });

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
        expect(sendCreatePackagePolicyForRq as jest.MockedFunction<any>).toHaveBeenCalledWith(
          {
            ...newPackagePolicy,
            policy_ids: ['agent-policy-2'],
            force: false,
            create_dataset_templates: true,
          },
          expect.objectContaining({ onIacPersistError: expect.any(Function) })
        );

        await waitFor(() => {
          expect(renderResult.getByText('Nginx integration added')).toBeInTheDocument();
        });
      });

      test('should disable submit button on invalid form with empty agent policy name', async () => {
        await act(async () => {
          fireEvent.change(renderResult.getByLabelText('New agent policy name'), {
            target: { value: '' },
          });
        });

        renderResult.getByText(
          'Your integration policy has errors. Please fix them before saving.'
        );
        expect(renderResult.getByText(/Save and continue/).closest('button')!).toBeDisabled();
      });

      test('should show modal if agent policy has agents', async () => {
        (sendGetAgentStatus as jest.MockedFunction<any>).mockResolvedValue({
          data: { results: { active: 1 } },
        });

        await act(async () => {
          fireEvent.click(renderResult.getByText('Existing hosts')!);
        });

        await act(async () => {
          fireEvent.click(renderResult.getByText(/Save and continue/).closest('button')!);
        });

        await waitFor(() => {
          expect(renderResult.getByText('This action will update 1 agent')).toBeInTheDocument();
        });

        await act(async () => {
          fireEvent.click(
            renderResult.getAllByText(/Save and deploy changes/)[1].closest('button')!
          );
        });

        expect(sendCreatePackagePolicyForRq as jest.MockedFunction<any>).toHaveBeenCalled();
      });

      describe('create package policy with existing agent policy', () => {
        beforeEach(async () => {
          await act(async () => {
            fireEvent.click(renderResult.getByText('Existing hosts')!);
          });
        });

        test('should creating package policy with existing host', async () => {
          await act(async () => {
            fireEvent.click(renderResult.getByText(/Save and continue/).closest('button')!);
          });

          expect(sendCreateAgentPolicy as jest.MockedFunction<any>).not.toHaveBeenCalled();
          expect(sendCreatePackagePolicyForRq as jest.MockedFunction<any>).toHaveBeenCalledWith(
            {
              ...newPackagePolicy,
              policy_ids: ['agent-policy-1'],
              force: false,
              create_dataset_templates: true,
            },
            expect.objectContaining({ onIacPersistError: expect.any(Function) })
          );

          await waitFor(() => {
            expect(renderResult.getByText('Nginx integration added')).toBeInTheDocument();
          });
        });

        test('should disable submit button on invalid form with empty name', async () => {
          await act(async () => {
            fireEvent.change(renderResult.getByTestId('packagePolicyNameInput'), {
              target: { value: '' },
            });
          });

          renderResult.getByText(
            'Your integration policy has errors. Please fix them before saving.'
          );
          expect(renderResult.getByText(/Save and continue/).closest('button')!).toBeDisabled();
        });

        test('should disable submit button on invalid form with empty package var', async () => {
          await act(async () => {
            fireEvent.click(renderResult.getByText('Change defaults'));
          });

          await act(async () => {
            fireEvent.change(renderResult.getByDisplayValue('/var/log/nginx/access.log*'), {
              target: { value: '' },
            });
          });

          renderResult.getByText(
            'Your integration policy has errors. Please fix them before saving.'
          );
          expect(renderResult.getByText(/Save and continue/).closest('button')!).toBeDisabled();
        });

        test('should submit form with changed package var', async () => {
          await act(async () => {
            fireEvent.click(renderResult.getByText('Change defaults'));
          });

          await act(async () => {
            fireEvent.change(renderResult.getByDisplayValue('/var/log/nginx/access.log*'), {
              target: { value: '/path/to/log' },
            });
          });

          await act(async () => {
            fireEvent.click(renderResult.getByText(/Save and continue/).closest('button')!);
          });
          expect(sendCreatePackagePolicyForRq as jest.MockedFunction<any>).toHaveBeenCalledWith(
            {
              ...newPackagePolicy,
              inputs: [
                {
                  ...newPackagePolicy.inputs[0],
                  streams: [
                    {
                      ...newPackagePolicy.inputs[0].streams[0],
                      vars: {
                        paths: {
                          type: 'text',
                          value: ['/path/to/log'],
                        },
                      },
                    },
                    {
                      ...newPackagePolicy.inputs[0].streams[1],
                    },
                  ],
                },
              ],
              force: false,
              create_dataset_templates: true,
            },
            expect.objectContaining({ onIacPersistError: expect.any(Function) })
          );
        });
      });
    });

    describe('Documentation callout', () => {
      test('should not render documentation callout when packageInfo has no readme', async () => {
        await act(async () => {
          render();
        });

        await waitFor(() => {
          expect(renderResult.queryByTestId('packageDocumentationCallout')).not.toBeInTheDocument();
        });
      });

      test('should not render documentation callout when enableIntegrationTileClickToAdd is disabled', async () => {
        ExperimentalFeaturesService.init({ enableIntegrationTileClickToAdd: false } as any);
        (useGetPackageInfoByKeyQuery as jest.Mock).mockReturnValue({
          ...getMockPackageInfo(),
          data: {
            item: { ...getMockPackageInfo().data!.item, readme: '/package/nginx-1.3.0/README.md' },
          },
        });

        await act(async () => {
          render();
        });

        await waitFor(() => {
          expect(renderResult.queryByTestId('packageDocumentationCallout')).not.toBeInTheDocument();
        });
      });

      test('should render documentation callout when packageInfo has a readme and enableIntegrationTileClickToAdd is enabled', async () => {
        ExperimentalFeaturesService.init({ enableIntegrationTileClickToAdd: true } as any);
        (useGetPackageInfoByKeyQuery as jest.Mock).mockReturnValue({
          ...getMockPackageInfo(),
          data: {
            item: { ...getMockPackageInfo().data!.item, readme: '/package/nginx-1.3.0/README.md' },
          },
        });

        await act(async () => {
          render();
        });

        await waitFor(() => {
          expect(renderResult.getByTestId('packageDocumentationCallout')).toBeInTheDocument();
        });
      });

      test('should open documentation modal when View documentation button is clicked', async () => {
        ExperimentalFeaturesService.init({ enableIntegrationTileClickToAdd: true } as any);
        (useGetPackageInfoByKeyQuery as jest.Mock).mockReturnValue({
          ...getMockPackageInfo(),
          data: {
            item: { ...getMockPackageInfo().data!.item, readme: '/package/nginx-1.3.0/README.md' },
          },
        });

        await act(async () => {
          render();
        });

        await waitFor(() => {
          expect(renderResult.getByTestId('packageDocumentationButton')).toBeInTheDocument();
        });

        await act(async () => {
          fireEvent.click(renderResult.getByTestId('packageDocumentationButton'));
        });

        await waitFor(() => {
          expect(renderResult.getByTestId('packageDocumentationModal')).toBeInTheDocument();
        });
      });
    });

    describe('With agentless Cloud available', () => {
      beforeEach(async () => {
        (useConfig as jest.MockedFunction<any>).mockReturnValue({
          agentless: {
            enabled: true,
            api: {
              url: 'http://agentless-api-url',
            },
          },
          agents: { enabled: true },
        });
        (useStartServices as jest.MockedFunction<any>).mockReturnValue({
          ...useStartServices(),
          cloud: {
            ...useStartServices().cloud,
            isServerlessEnabled: false,
            isCloudEnabled: true,
          },
        });
        (sendCreateAgentlessPolicy as jest.MockedFunction<any>).mockResolvedValue({
          item: {
            name: 'Nginx',
            id: 'policy-1',
            namespace: 'default',
            inputs: {},
            package: {
              name: 'nginx',
              title: 'Nginx',
              version: '1.3.0',
            },
            created_at: '2025-11-06T18:27:43.541Z',
            created_by: 'test_user',
            updated_at: '2025-11-06T18:27:43.541Z',
            updated_by: 'test_user',
          },
        });

        (useGetPackageInfoByKeyQuery as jest.Mock).mockReturnValue(
          getMockPackageInfo({
            requiresRoot: false,
            dataStreamRequiresRoot: false,
            agentless: { enabled: true },
          })
        );
        await act(async () => {
          render();
        });
      });

      test('should create agent policy and package policy when in cloud and agentless API url is set', async () => {
        await act(async () => {
          fireEvent.click(renderResult.getByText(/Save and continue/).closest('button')!);
        });

        expect(sendCreateAgentlessPolicy).toHaveBeenCalledWith(
          expect.objectContaining({
            name: 'nginx-1',
          }),
          expect.objectContaining({ onIacPersistError: expect.any(Function) })
        );
        expect(sendCreatePackagePolicyForRq).not.toHaveBeenCalled();

        await waitFor(() => {
          expect(useStartServices().application.navigateToApp).toHaveBeenCalledWith(
            INTEGRATIONS_PLUGIN_ID,
            { path: '/detail/nginx-1.3.0/policies?openEnrollmentFlyout=policy-1' }
          );
        });
      });

      test('should create agentless agent policy and package policy when in cloud and agentless API url is set', async () => {
        await waitFor(() => {
          expect(renderResult.getByTestId(SETUP_TECHNOLOGY_SELECTOR_TEST_SUBJ)).toBeInTheDocument();
        });

        fireEvent.click(renderResult.getAllByText(/elastic managed integration/i)[0]);

        await act(async () => {
          fireEvent.click(renderResult.getByText(/Save and continue/).closest('button')!);
        });

        expect(sendCreateAgentlessPolicy).toHaveBeenCalledWith(
          expect.objectContaining({
            name: 'nginx-1',
          }),
          expect.objectContaining({ onIacPersistError: expect.any(Function) })
        );
        expect(sendCreatePackagePolicyForRq).not.toHaveBeenCalled();

        expect(useStartServices().application.navigateToApp).toHaveBeenCalledWith(
          INTEGRATIONS_PLUGIN_ID,
          { path: '/detail/nginx-1.3.0/policies?openEnrollmentFlyout=policy-1' }
        );
      });
    });

    describe('With agentless as the default deployment mode of a package with a cloud connector var group', () => {
      // Mirrors the aws package: agentless is the default of the `billing` policy template and the
      // credentials are selected with a var group that has a cloud connector (`provider`) option
      const getAwsLikePackageInfo = () => ({
        data: {
          item: {
            name: 'aws',
            title: 'AWS',
            version: '8.12.0',
            description: 'Collect logs and metrics from Amazon Web Services',
            policy_templates: [
              {
                name: 'billing',
                title: 'AWS Billing',
                description: 'Collect billing metrics',
                data_streams: ['billing'],
                inputs: [{ type: 'aws/metrics', title: 'Collect billing metrics' }],
                deployment_modes: {
                  default: { enabled: true },
                  agentless: {
                    enabled: true,
                    is_default: true,
                    organization: 'org',
                    division: 'division',
                    team: 'team',
                  },
                },
              },
              {
                name: 'cloudtrail',
                title: 'AWS CloudTrail',
                description: 'Collect CloudTrail logs',
                data_streams: [],
                inputs: [],
                deployment_modes: { default: { enabled: true } },
              },
            ],
            vars: [
              { name: 'access_key_id', type: 'password', title: 'Access Key ID', secret: true },
              {
                name: 'secret_access_key',
                type: 'password',
                title: 'Secret Access Key',
                secret: true,
              },
              { name: 'role_arn', type: 'text', title: 'Role ARN' },
              { name: 'supports_identity_federation', type: 'bool', title: 'Identity Federation' },
            ],
            var_groups: [
              {
                name: 'credential_type',
                title: 'Setup Access',
                selector_title: 'Preferred method',
                required: true,
                options: [
                  {
                    name: 'identity_federation',
                    title: 'Identity Federation',
                    vars: ['role_arn', 'supports_identity_federation'],
                    hide_in_deployment_modes: ['default'],
                    provider: 'aws',
                  },
                  {
                    name: 'direct_access_key',
                    title: 'Direct Access Keys',
                    vars: ['access_key_id', 'secret_access_key'],
                  },
                ],
              },
            ],
            data_streams: [
              {
                type: 'metrics',
                dataset: 'aws.billing',
                title: 'AWS Billing Metrics',
                release: 'ga',
                package: 'aws',
                path: 'billing',
                ingest_pipeline: 'default',
                streams: [
                  {
                    input: 'aws/metrics',
                    title: 'AWS billing metrics',
                    description: 'Collect billing metrics',
                    template_path: 'stream.yml.hbs',
                    enabled: true,
                    vars: [
                      {
                        name: 'period',
                        type: 'text',
                        title: 'Collection Period',
                        required: true,
                        show_user: false,
                        default: '24h',
                      },
                    ],
                  },
                ],
              },
            ],
            latestVersion: '8.12.0',
            keepPoliciesUpToDate: false,
            status: 'not_installed',
          },
        },
        isLoading: false,
      });

      beforeEach(() => {
        (useConfig as jest.MockedFunction<any>).mockReturnValue({
          agentless: { enabled: true, api: { url: 'http://agentless-api-url' } },
          agents: { enabled: true },
        });
        (useStartServices as jest.MockedFunction<any>).mockReturnValue({
          ...useStartServices(),
          cloud: {
            ...useStartServices().cloud,
            isServerlessEnabled: true,
            isCloudEnabled: true,
          },
        });
        (sendCreateAgentlessPolicy as jest.MockedFunction<any>).mockResolvedValue({
          item: {
            name: 'aws-1',
            id: 'policy-1',
            namespace: 'default',
            inputs: {},
            package: { name: 'aws', title: 'AWS', version: '8.12.0' },
          },
        });
        (useGetPackageInfoByKeyQuery as jest.Mock).mockReturnValue(getAwsLikePackageInfo());
      });

      test('keeps Save disabled until the shared identity setup reports ready', async () => {
        await act(async () => {
          render(undefined, 'billing');
        });

        await act(async () => {
          fireEvent.change(renderResult.getByTestId('varGroupSelector-credential_type'), {
            target: { value: 'identity_federation' },
          });
        });
        const identityReady = await renderResult.findByRole('button', {
          name: 'Report identity ready',
        });
        const save = renderResult.getByRole('button', { name: 'Save and continue' });
        expect(save).toBeDisabled();

        await act(async () => {
          fireEvent.click(identityReady);
        });

        expect(save).toBeEnabled();
      });

      test('should create an agentless policy on save when the deployment mode was not changed', async () => {
        await act(async () => {
          render(undefined, 'billing');
        });

        await waitFor(() => {
          expect(renderResult.getByTestId(SETUP_TECHNOLOGY_SELECTOR_TEST_SUBJ)).toBeInTheDocument();
        });

        await act(async () => {
          fireEvent.change(renderResult.getByTestId('varGroupSelector-credential_type'), {
            target: { value: 'direct_access_key' },
          });
        });
        await act(async () => {
          fireEvent.change(renderResult.getByTestId('passwordInput-access-key-id'), {
            target: { value: 'key-id' },
          });
          fireEvent.change(renderResult.getByTestId('passwordInput-secret-access-key'), {
            target: { value: 'secret' },
          });
        });

        await act(async () => {
          fireEvent.click(renderResult.getByText(/Save and continue/).closest('button')!);
        });

        expect(sendCreateAgentPolicy).not.toHaveBeenCalled();
        expect(sendCreatePackagePolicyForRq).not.toHaveBeenCalled();
        expect(sendCreateAgentlessPolicy).toHaveBeenCalledWith(
          expect.objectContaining({ name: 'aws-1' }),
          expect.objectContaining({ onIacPersistError: expect.any(Function) })
        );
      });
    });

    describe('beta badge visibility based on agentless release', () => {
      beforeEach(() => {
        (useConfig as jest.MockedFunction<any>).mockReturnValue({
          agentless: { enabled: true, api: { url: 'http://agentless-api-url' } },
          agents: { enabled: true },
        });
        (useStartServices as jest.MockedFunction<any>).mockReturnValue({
          ...useStartServices(),
          cloud: { ...useStartServices().cloud, isServerlessEnabled: false, isCloudEnabled: true },
        });
      });

      test('should show beta badge when package semver is pre-release', async () => {
        (useGetPackageInfoByKeyQuery as jest.Mock).mockReturnValue(
          getMockPackageInfo({ version: '0.1.0', agentless: { enabled: true } })
        );
        await act(async () => {
          render();
        });

        await waitFor(() => {
          expect(renderResult.getByTestId(SETUP_TECHNOLOGY_SELECTOR_TEST_SUBJ)).toBeInTheDocument();
          expect(
            renderResult.getByTestId(SETUP_TECHNOLOGY_SELECTOR_BETA_BADGE_TEST_SUBJ)
          ).toBeInTheDocument();
        });
      });

      test('should show beta badge for a dual-mode package with GA semver and no explicit release', async () => {
        (useGetPackageInfoByKeyQuery as jest.Mock).mockReturnValue(
          getMockPackageInfo({
            agentless: { enabled: true },
            dualMode: true,
          })
        );
        await act(async () => {
          render();
        });

        await waitFor(() => {
          expect(renderResult.getByTestId(SETUP_TECHNOLOGY_SELECTOR_TEST_SUBJ)).toBeInTheDocument();
          expect(
            renderResult.getByTestId(SETUP_TECHNOLOGY_SELECTOR_BETA_BADGE_TEST_SUBJ)
          ).toBeInTheDocument();
        });
      });

      test('should not show beta badge when only-agentless package semver is GA', async () => {
        (useGetPackageInfoByKeyQuery as jest.Mock).mockReturnValue(
          getMockPackageInfo({ agentless: { enabled: true } })
        );
        await act(async () => {
          render();
        });

        await waitFor(() => {
          expect(renderResult.getByTestId(SETUP_TECHNOLOGY_SELECTOR_TEST_SUBJ)).toBeInTheDocument();
          expect(
            renderResult.queryByTestId(SETUP_TECHNOLOGY_SELECTOR_BETA_BADGE_TEST_SUBJ)
          ).not.toBeInTheDocument();
        });
      });

      test('should show Recommended badge alongside beta badge when agentless is the default deployment and semver is pre-release', async () => {
        (useGetPackageInfoByKeyQuery as jest.Mock).mockReturnValue(
          getMockPackageInfo({ version: '0.1.0', agentless: { enabled: true, isDefault: true } })
        );
        await act(async () => {
          render();
        });

        await waitFor(() => {
          expect(renderResult.getByTestId(SETUP_TECHNOLOGY_SELECTOR_TEST_SUBJ)).toBeInTheDocument();
          expect(
            renderResult.getByTestId(SETUP_TECHNOLOGY_SELECTOR_BETA_BADGE_TEST_SUBJ)
          ).toBeInTheDocument();
          expect(renderResult.getByText('Recommended')).toBeInTheDocument();
        });
      });

      test('should render the setup technology selector as checkable cards in its own Deployment step when agentless is the default deployment', async () => {
        (useGetPackageInfoByKeyQuery as jest.Mock).mockReturnValue(
          getMockPackageInfo({ agentless: { enabled: true, isDefault: true }, dualMode: true })
        );
        await act(async () => {
          render();
        });

        await waitFor(() => {
          expect(renderResult.getByTestId(SETUP_TECHNOLOGY_SELECTOR_TEST_SUBJ)).toBeInTheDocument();
        });
        expect(renderResult.getByRole('heading', { name: 'Deployment' })).toBeInTheDocument();
        expect(renderResult.container.querySelector(AGENTLESS_OPTION_SELECTOR)).toBeChecked();
        expect(renderResult.container.querySelector(AGENT_BASED_OPTION_SELECTOR)).not.toBeChecked();
        expect(renderResult.container.querySelector(AGENT_BASED_OPTION_SELECTOR)).toBeEnabled();
        expect(renderResult.queryByText('Deployment options')).not.toBeInTheDocument();
        expect(
          renderResult.getByText('Best for simple setup and faster onboarding.')
        ).toBeInTheDocument();
      });

      test('should render the setup technology selector inline when agentless is not the default deployment', async () => {
        (useGetPackageInfoByKeyQuery as jest.Mock).mockReturnValue(
          getMockPackageInfo({ agentless: { enabled: true }, dualMode: true })
        );
        await act(async () => {
          render();
        });

        await waitFor(() => {
          expect(renderResult.getByTestId(SETUP_TECHNOLOGY_SELECTOR_TEST_SUBJ)).toBeInTheDocument();
        });
        expect(renderResult.queryByRole('heading', { name: 'Deployment' })).not.toBeInTheDocument();
        expect(renderResult.getByText('Deployment options')).toBeInTheDocument();
        expect(renderResult.container.querySelector(AGENT_BASED_OPTION_SELECTOR)).toBeChecked();
        expect(renderResult.container.querySelector(AGENTLESS_OPTION_SELECTOR)).not.toBeChecked();
        expect(renderResult.container.querySelector(AGENTLESS_OPTION_SELECTOR)).toBeEnabled();
      });
    });
  });
});

const mockApiCalls = (http: MockedFleetStartServices['http']) => {
  http.get.mockImplementation(async (path: any) => {
    if (path === '/api/fleet/agents/setup') {
      return Promise.resolve({ data: { results: { active: 0 } } });
    }
    if (path === '/api/fleet/package_policies') {
      return Promise.resolve({ data: { items: [] } });
    }
    if (path === '/api/fleet/outputs') {
      return Promise.resolve({ data: { items: [] } });
    }
    if (path === '/api/fleet/fleet_server_hosts') {
      return Promise.resolve({ data: { items: [] } });
    }
    if (path === '/api/fleet/agent_download_sources') {
      return Promise.resolve({ data: { items: [] } });
    }
    if (path === '/api/fleet/space_settings') {
      return Promise.resolve({ item: {} });
    }
    if (path === '/api/fleet/cloud_connectors') {
      return Promise.resolve({ items: [] });
    }
    if (path === '/api/fleet/epm/data_streams') {
      return Promise.resolve({ items: [] });
    }
    const err = new Error(`API [GET ${path}] is not MOCKED!`);
    // eslint-disable-next-line no-console
    console.log(err);
    throw err;
  });
};
