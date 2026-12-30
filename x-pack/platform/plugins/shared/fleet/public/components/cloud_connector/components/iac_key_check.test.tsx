/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';

import { CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS } from '../../../../common/services/cloud_connectors/test_subjects';
import type { RenderIacTemplateIntegration } from '../../../../common/types/rest_spec/iac_provisioner';
import { useVerifyIacKey } from '../hooks/use_verify_iac_key';
import {
  useCloudConnectorTemplate,
  type TemplateRendered,
} from '../hooks/use_cloud_connector_template';
import { useProvisioningCallback } from '../hooks/use_provisioning_callback';
import { VERIFY_IAC_KEY_QUERY_KEY } from '../hooks/use_verify_iac_key';

import { IacKeyCheck } from './iac_key_check';

// ---------- module mocks ----------

jest.mock('../hooks/use_verify_iac_key');
jest.mock('../hooks/use_cloud_connector_template');
jest.mock('../hooks/use_provisioning_callback');
jest.mock('../../../hooks', () => ({
  useIacProvisioner: jest.fn(),
  useStartServices: jest.fn(),
}));
jest.mock('../hooks/use_update_cloud_connector', () => ({
  updateCloudConnector: jest.fn(() => Promise.resolve({})),
}));

// ---------- typed references ----------

const mockUseVerifyIacKey = useVerifyIacKey as jest.MockedFunction<typeof useVerifyIacKey>;
const mockUseCloudConnectorTemplate = useCloudConnectorTemplate as jest.MockedFunction<
  typeof useCloudConnectorTemplate
>;
const mockUseProvisioningCallback = useProvisioningCallback as jest.MockedFunction<
  typeof useProvisioningCallback
>;

const { useIacProvisioner, useStartServices } = jest.requireMock('../../../hooks') as {
  useIacProvisioner: jest.MockedFunction<() => { isIacProvisionerEnabled: boolean }>;
  useStartServices: jest.MockedFunction<
    () => { analytics: { reportEvent: jest.Mock }; http: typeof mockHttp; notifications?: unknown }
  >;
};

const { updateCloudConnector: mockUpdateCloudConnector } = jest.requireMock(
  '../hooks/use_update_cloud_connector'
) as { updateCloudConnector: jest.MockedFunction<(...args: unknown[]) => Promise<unknown>> };

const mockHttp = { put: jest.fn() };
const mockToastSuccess = jest.fn();
const mockToastDanger = jest.fn();
const mockNotifications = { toasts: { addSuccess: mockToastSuccess, addDanger: mockToastDanger } };

const mockStartCallback = jest.fn();
/** The callback hook in a given state; `start` resolves to the stack parameters of the record. */
const setCallback = (overrides: Partial<ReturnType<typeof useProvisioningCallback>> = {}) =>
  mockUseProvisioningCallback.mockReturnValue({
    available: true,
    isChecking: false,
    status: 'idle',
    start: mockStartCallback,
    cancel: jest.fn().mockResolvedValue('cancelled'),
    ...overrides,
  });

let queryClient: QueryClient;

// ---------- helpers ----------

const withProviders = (component: React.ReactElement) => (
  <QueryClientProvider client={queryClient}>
    <I18nProvider>{component}</I18nProvider>
  </QueryClientProvider>
);
const renderWithIntl = (component: React.ReactElement) => render(withProviders(component));

const mockLaunchOnClick = jest.fn();
const mockReportEvent = jest.fn();

const integrations: RenderIacTemplateIntegration[] = [
  { name: 'aws', policyTemplates: [{ name: 'cloudtrail', enabledInputs: ['aws-s3'] }] },
  { name: 'aws_logs', policyTemplates: [{ name: 'generic', enabledInputs: ['aws-s3'] }] },
];

const STACK_ARN = 'arn:aws:cloudformation:us-east-1:123456789012:stack/my-stack/abc';

/**
 * A verify verdict. Carries a stack ARN unless the test says otherwise: without one the callout
 * offers no Update, since there is no stack to update.
 */
const mockVerifyResult = (data: Record<string, unknown>) =>
  mockUseVerifyIacKey.mockReturnValue({
    data: { deploymentId: STACK_ARN, ...data },
  } as unknown as ReturnType<typeof useVerifyIacKey>);

const defaultProps = {
  cloudConnectorId: 'connector-1',
  integrations,
};

// Blueprint details the hook reports with every rendered key.
const RENDERED_BLUEPRINT = { blueprintId: 'federated-identity', blueprintVersion: '1.0.0' };

// ---------- shared before/after ----------

beforeEach(() => {
  jest.clearAllMocks();

  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  useIacProvisioner.mockReturnValue({ isIacProvisionerEnabled: true });
  useStartServices.mockReturnValue({
    analytics: { reportEvent: mockReportEvent },
    http: mockHttp,
    notifications: mockNotifications,
  });
  setCallback();
  mockStartCallback.mockResolvedValue({
    ElasticCallbackUrl: 'https://kb.example.com/api/fleet/iac_provisioner/callbacks/cb-2',
    ElasticCallbackToken: 'tok-2',
  });

  mockUseVerifyIacKey.mockReturnValue({
    data: undefined,
    isSuccess: false,
    isError: false,
    isLoading: false,
  } as unknown as ReturnType<typeof useVerifyIacKey>);

  mockUseCloudConnectorTemplate.mockReturnValue({
    launchButtonProps: { onClick: mockLaunchOnClick },
    isDisabled: false,
    isGeneratingTemplate: false,
    clearIacConfirm: jest.fn(),
    isIacProvisionerEnabled: true,
  });

  mockUpdateCloudConnector.mockResolvedValue({});
});

// ---------- test suite ----------

describe('IacKeyCheck', () => {
  describe('enabling the check', () => {
    it('passes the connector id and every integration to useVerifyIacKey', () => {
      renderWithIntl(<IacKeyCheck {...defaultProps} />);

      expect(mockUseVerifyIacKey).toHaveBeenCalledWith({
        cloudConnectorId: 'connector-1',
        integrations,
        enabled: true,
      });
    });

    it('is disabled when there are no integrations, so no request is made', () => {
      const onValidityChange = jest.fn();

      renderWithIntl(
        <IacKeyCheck {...defaultProps} integrations={[]} onValidityChange={onValidityChange} />
      );

      expect(mockUseVerifyIacKey).toHaveBeenCalledWith(
        expect.objectContaining({ integrations: [], enabled: false })
      );
      expect(onValidityChange).not.toHaveBeenCalled();
    });

    it('is disabled when IaCP is off and does not report validity', () => {
      useIacProvisioner.mockReturnValue({ isIacProvisionerEnabled: false });
      const onValidityChange = jest.fn();

      renderWithIntl(<IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />);

      expect(mockUseVerifyIacKey).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
      expect(onValidityChange).not.toHaveBeenCalled();
    });
  });

  describe('rendering the verdict', () => {
    it('renders nothing while there is no verdict yet', () => {
      renderWithIntl(<IacKeyCheck {...defaultProps} />);

      expect(
        screen.queryByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.CALLOUT)
      ).not.toBeInTheDocument();
    });

    it('is hidden when the deployed template matches and reports valid', async () => {
      mockVerifyResult({ matches: true, integrations: [] });
      const onValidityChange = jest.fn();

      renderWithIntl(<IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />);

      expect(
        screen.queryByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.CALLOUT)
      ).not.toBeInTheDocument();
      await waitFor(() => expect(onValidityChange).toHaveBeenCalledWith(true));
    });

    it('renders the callout on key_mismatch and reports invalid', async () => {
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
      const onValidityChange = jest.fn();

      renderWithIntl(<IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />);

      await waitFor(() => {
        expect(
          screen.getByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.CALLOUT)
        ).toBeInTheDocument();
      });
      expect(onValidityChange).toHaveBeenCalledWith(false);
    });

    it('says the update is available, not required, when the host saves whatever the check says', async () => {
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });

      renderWithIntl(<IacKeyCheck {...defaultProps} isUpdateOptional />);

      expect(await screen.findByText('CloudFormation stack update available')).toBeInTheDocument();
    });

    it('renders the callout on no_key and blocks, like a mismatch', async () => {
      // A missing key means the deployed template is not known to cover the selection.
      mockVerifyResult({ matches: false, reason: 'no_key', integrations: [] });
      const onValidityChange = jest.fn();

      renderWithIntl(<IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />);

      await waitFor(() => {
        expect(
          screen.getByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.CALLOUT)
        ).toBeInTheDocument();
      });
      expect(onValidityChange).toHaveBeenCalledWith(false);
      expect(onValidityChange).not.toHaveBeenCalledWith(true);
    });

    it('pluralises the callout copy from the number of integrations the check covers', async () => {
      // The onboarding checks a package set, not one titled integration: two → "these integrations".
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });

      renderWithIntl(<IacKeyCheck {...defaultProps} />);

      await waitFor(() => expect(screen.getByText('these integrations')).toBeInTheDocument());
    });

    it('fails open on a query error: no callout, reports valid', () => {
      mockUseVerifyIacKey.mockReturnValue({
        data: undefined,
        isError: true,
      } as unknown as ReturnType<typeof useVerifyIacKey>);
      const onValidityChange = jest.fn();

      renderWithIntl(<IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />);

      expect(
        screen.queryByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.CALLOUT)
      ).not.toBeInTheDocument();
      // data is undefined → isBlocking is false → fail-open → onValidityChange(true)
      expect(onValidityChange).toHaveBeenCalledWith(true);
    });
  });

  // Toggling an input remounts the check with a new query key. Until the new verdict lands, the
  // identity's last callout stays in place instead of disappearing and coming back.
  describe('while the check for a new input set is pending', () => {
    const pending = () =>
      mockUseVerifyIacKey.mockReturnValue({
        data: undefined,
        isInitialLoading: true,
      } as unknown as ReturnType<typeof useVerifyIacKey>);
    const otherSet = [
      { name: 'aws', policyTemplates: [{ name: 'billing', enabledInputs: ['aws/metrics'] }] },
    ];
    const mismatch = {
      matches: false,
      reason: 'key_mismatch',
      outcome: 'key_mismatch',
      integrations: [],
      deploymentId: STACK_ARN,
    };

    it("keeps showing the identity's last callout, without an Update to press", () => {
      queryClient.setQueryData(
        ['cloud-connector-verify-iac-key', 'connector-1', otherSet, undefined],
        mismatch
      );
      pending();

      renderWithIntl(<IacKeyCheck {...defaultProps} />);

      expect(
        screen.getByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.CALLOUT)
      ).toBeInTheDocument();
      expect(
        screen.queryByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.UPDATE_STACK_BUTTON)
      ).toBeNull();
    });

    it('shows nothing when the last verdict for the identity matched', () => {
      queryClient.setQueryData(
        ['cloud-connector-verify-iac-key', 'connector-1', otherSet, undefined],
        { ...mismatch, matches: true, reason: undefined, outcome: 'match' }
      );
      pending();

      renderWithIntl(<IacKeyCheck {...defaultProps} />);

      expect(screen.queryByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.CALLOUT)).toBeNull();
    });

    it("never shows another identity's callout", () => {
      queryClient.setQueryData(
        ['cloud-connector-verify-iac-key', 'connector-2', otherSet, undefined],
        mismatch
      );
      pending();

      renderWithIntl(<IacKeyCheck {...defaultProps} />);

      expect(screen.queryByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.CALLOUT)).toBeNull();
    });
  });

  describe('reporting validity', () => {
    const pendingFirstCheck = () =>
      mockUseVerifyIacKey.mockReturnValue({
        data: undefined,
        isInitialLoading: true,
      } as unknown as ReturnType<typeof useVerifyIacKey>);

    it('says nothing while the first check is pending, then reports valid once the template matches', async () => {
      // Neither verdict is backed yet: "valid" would enable Save/Deploy for the round-trip, and
      // "invalid" would hand extension hosts (which only forward a block) a false they cannot
      // clear.
      pendingFirstCheck();
      const onValidityChange = jest.fn();

      const { rerender } = renderWithIntl(
        <IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />
      );
      expect(onValidityChange).not.toHaveBeenCalled();

      mockVerifyResult({ matches: true, outcome: 'matches', integrations: [] });
      rerender(
        withProviders(<IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />)
      );
      await waitFor(() => expect(onValidityChange).toHaveBeenCalledWith(true));
      expect(onValidityChange).toHaveBeenCalledTimes(1);
    });

    it('reports invalid once, when the pending check resolves to key_mismatch', async () => {
      pendingFirstCheck();
      const onValidityChange = jest.fn();

      const { rerender } = renderWithIntl(
        <IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />
      );
      expect(onValidityChange).not.toHaveBeenCalled();

      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
      rerender(
        withProviders(<IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />)
      );
      await screen.findByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.CALLOUT);
      expect(onValidityChange).toHaveBeenCalledTimes(1);
      expect(onValidityChange).toHaveBeenCalledWith(false);
    });

    it('reports valid once a pending check fails open', async () => {
      pendingFirstCheck();
      const onValidityChange = jest.fn();

      const { rerender } = renderWithIntl(
        <IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />
      );
      expect(onValidityChange).not.toHaveBeenCalled();

      mockVerifyResult({ matches: true, outcome: 'key_unavailable', integrations: [] });
      rerender(
        withProviders(<IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />)
      );
      await waitFor(() => expect(onValidityChange).toHaveBeenCalledWith(true));
      expect(onValidityChange).toHaveBeenCalledTimes(1);
    });

    it('reports nothing while pending even when the check is disabled', () => {
      useIacProvisioner.mockReturnValue({ isIacProvisionerEnabled: false });
      pendingFirstCheck();
      const onValidityChange = jest.fn();

      renderWithIntl(<IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />);

      expect(onValidityChange).not.toHaveBeenCalled();
    });

    it('reports only when the blocking state changes, not when the callback identity changes', async () => {
      // A host may re-create onValidityChange after every state update; re-firing on identity
      // would loop: report → update → new callback → report …
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });

      const first = jest.fn();
      const { rerender } = renderWithIntl(
        <IacKeyCheck {...defaultProps} onValidityChange={first} />
      );
      await waitFor(() => expect(first).toHaveBeenCalledWith(false));
      expect(first).toHaveBeenCalledTimes(1);

      // Same blocking state, new callback identity (what a host does after each state update).
      const second = jest.fn();
      rerender(withProviders(<IacKeyCheck {...defaultProps} onValidityChange={second} />));
      expect(second).not.toHaveBeenCalled();
      expect(first).toHaveBeenCalledTimes(1);

      // Blocking state clears → the latest callback is told once.
      mockVerifyResult({ matches: true, integrations: [] });
      rerender(withProviders(<IacKeyCheck {...defaultProps} onValidityChange={second} />));
      await waitFor(() => expect(second).toHaveBeenCalledWith(true));
      expect(second).toHaveBeenCalledTimes(1);
    });
  });

  describe('actions', () => {
    it('clicking Update reports telemetry and invokes launchButtonProps.onClick', async () => {
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });

      renderWithIntl(<IacKeyCheck {...defaultProps} />);

      await userEvent.click(
        await screen.findByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.UPDATE_STACK_BUTTON)
      );

      expect(mockReportEvent).toHaveBeenCalledWith(
        'iac_provisioner_key_check_action',
        expect.objectContaining({
          surface: 'onboarding',
          action: 'update_stack_clicked',
          reason: 'key_mismatch',
          hasDeploymentId: true,
        })
      );
      expect(mockLaunchOnClick).toHaveBeenCalledTimes(1);
    });

    it('reports the surface the host passes', async () => {
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });

      renderWithIntl(<IacKeyCheck {...defaultProps} telemetrySurface="package_policy_editor" />);

      await userEvent.click(
        await screen.findByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.UPDATE_STACK_BUTTON)
      );

      expect(mockReportEvent).toHaveBeenCalledWith(
        'iac_provisioner_key_check_action',
        expect.objectContaining({
          surface: 'package_policy_editor',
          action: 'update_stack_clicked',
        })
      );
    });

    it('offers no Update, and so never unblocks, while the identity has no stack ARN on record', async () => {
      // The only link Kibana could build would create a new stack and a new role the identity
      // does not use; the ARN is recorded from the identity's details first.
      mockVerifyResult({
        matches: false,
        reason: 'key_mismatch',
        integrations: [],
        deploymentId: undefined,
      });
      const onValidityChange = jest.fn();

      renderWithIntl(<IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />);

      await screen.findByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.CALLOUT);
      expect(
        screen.queryByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.UPDATE_STACK_BUTTON)
      ).not.toBeInTheDocument();
      expect(onValidityChange).toHaveBeenCalledWith(false);
      expect(onValidityChange).not.toHaveBeenCalledWith(true);
    });

    it('onTemplateRendered stores the key, invalidates both query keys, and does not toast', async () => {
      const invalidateQueriesSpy = jest.spyOn(queryClient, 'invalidateQueries');

      let capturedOnTemplateRendered: ((r: TemplateRendered) => void) | undefined;
      mockUseCloudConnectorTemplate.mockImplementation(({ onTemplateRendered }) => {
        capturedOnTemplateRendered = onTemplateRendered;
        return {
          launchButtonProps: { onClick: mockLaunchOnClick },
          isDisabled: false,
          isGeneratingTemplate: false,
          clearIacConfirm: jest.fn(),
          isIacProvisionerEnabled: true,
        };
      });

      const mockAddSuccess = jest.fn();
      useStartServices.mockReturnValue({
        analytics: { reportEvent: mockReportEvent },
        http: mockHttp,
        notifications: { toasts: { addSuccess: mockAddSuccess } },
      });

      renderWithIntl(<IacKeyCheck {...defaultProps} />);

      await act(async () => {
        capturedOnTemplateRendered?.({
          key: 'sha256:new',
          integrations: [],
          ...RENDERED_BLUEPRINT,
        });
      });

      expect(mockUpdateCloudConnector).toHaveBeenCalledWith(mockHttp, 'connector-1', {
        iac_key: 'sha256:new',
        iac_blueprint_id: 'federated-identity',
        iac_blueprint_version: '1.0.0',
      });
      await waitFor(() => {
        expect(invalidateQueriesSpy).toHaveBeenCalledWith(['get-cloud-connectors']);
        expect(invalidateQueriesSpy).toHaveBeenCalledWith(['cloud-connector-usage', 'connector-1']);
      });
      // The optimistic write uses the raw request helper — no success toast should fire.
      expect(mockAddSuccess).not.toHaveBeenCalled();
    });

    it('onTemplateRendered without a key writes nothing', async () => {
      let capturedOnTemplateRendered: ((r: TemplateRendered) => void) | undefined;
      mockUseCloudConnectorTemplate.mockImplementation(({ onTemplateRendered }) => {
        capturedOnTemplateRendered = onTemplateRendered;
        return {
          launchButtonProps: { onClick: mockLaunchOnClick },
          isDisabled: false,
          isGeneratingTemplate: false,
          clearIacConfirm: jest.fn(),
          isIacProvisionerEnabled: true,
        };
      });

      renderWithIntl(<IacKeyCheck {...defaultProps} />);

      // An empty key exercises the `if (key && cloudConnectorId)` guard.
      await act(async () => {
        capturedOnTemplateRendered?.({ key: '', integrations: [], ...RENDERED_BLUEPRINT });
      });

      expect(mockUpdateCloudConnector).not.toHaveBeenCalled();
    });
  });

  describe('launching the update ("let them finish")', () => {
    // Captures the hook's onTemplateRendered so a test can stand in for a successful render.
    const captureOnTemplateRendered = () => {
      let captured: ((r: TemplateRendered) => void) | undefined;
      mockUseCloudConnectorTemplate.mockImplementation(({ onTemplateRendered }) => {
        captured = onTemplateRendered;
        return {
          launchButtonProps: { onClick: mockLaunchOnClick },
          isDisabled: false,
          isGeneratingTemplate: false,
          clearIacConfirm: jest.fn(),
          isIacProvisionerEnabled: true,
        };
      });
      return () => captured;
    };
    const rendered: TemplateRendered = {
      key: 'sha256:new',
      integrations: [],
      ...RENDERED_BLUEPRINT,
    };

    it('lifts the block once the update is launched, while the verdict is still key_mismatch', async () => {
      // Kibana cannot see the user apply the update in AWS, so the launch is what unblocks
      // Deploy.
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
      const getOnTemplateRendered = captureOnTemplateRendered();
      const onValidityChange = jest.fn();

      renderWithIntl(<IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />);
      await waitFor(() => expect(onValidityChange).toHaveBeenCalledWith(false));

      await act(async () => {
        getOnTemplateRendered()?.(rendered);
      });

      await waitFor(() => expect(onValidityChange).toHaveBeenLastCalledWith(true));
      expect(onValidityChange).toHaveBeenCalledTimes(2);
    });

    it('switches the callout to its launched state and keeps Update available', async () => {
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
      const getOnTemplateRendered = captureOnTemplateRendered();

      renderWithIntl(<IacKeyCheck {...defaultProps} />);
      await screen.findByText('CloudFormation stack update required');

      await act(async () => {
        getOnTemplateRendered()?.(rendered);
      });

      expect(await screen.findByText('CloudFormation stack update opened')).toBeInTheDocument();
      expect(
        screen.getByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.UPDATE_STACK_BUTTON)
      ).toBeEnabled();
    });

    it('forgets the launch when the connector changes: the new identity is blocked again', async () => {
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
      const getOnTemplateRendered = captureOnTemplateRendered();
      const onValidityChange = jest.fn();

      const { rerender } = renderWithIntl(
        <IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />
      );
      await act(async () => {
        getOnTemplateRendered()?.(rendered);
      });
      await waitFor(() => expect(onValidityChange).toHaveBeenLastCalledWith(true));

      rerender(
        withProviders(
          <IacKeyCheck
            {...defaultProps}
            cloudConnectorId="connector-2"
            onValidityChange={onValidityChange}
          />
        )
      );

      await waitFor(() => expect(onValidityChange).toHaveBeenLastCalledWith(false));
      expect(screen.getByText('CloudFormation stack update required')).toBeInTheDocument();
    });

    it('does not lift the block when the render produced no key', async () => {
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
      const getOnTemplateRendered = captureOnTemplateRendered();
      const onValidityChange = jest.fn();

      renderWithIntl(<IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />);
      await waitFor(() => expect(onValidityChange).toHaveBeenCalledWith(false));

      await act(async () => {
        getOnTemplateRendered()?.({ ...rendered, key: '' });
      });

      expect(onValidityChange).not.toHaveBeenCalledWith(true);
    });

    it('forgets the launch when the integration set changes: a set widened after Launch blocks again', async () => {
      // The template was rendered for the set at click time; a wider set is not covered by it.
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
      const getOnTemplateRendered = captureOnTemplateRendered();
      const onValidityChange = jest.fn();

      const { rerender } = renderWithIntl(
        <IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />
      );
      await act(async () => {
        getOnTemplateRendered()?.(rendered);
      });
      await waitFor(() => expect(onValidityChange).toHaveBeenLastCalledWith(true));
      expect(await screen.findByText('CloudFormation stack update opened')).toBeInTheDocument();

      rerender(
        withProviders(
          <IacKeyCheck
            {...defaultProps}
            integrations={[
              ...integrations,
              {
                name: 'aws',
                policyTemplates: [{ name: 'guardduty', enabledInputs: ['httpjson'] }],
              },
            ]}
            onValidityChange={onValidityChange}
          />
        )
      );

      await waitFor(() => expect(onValidityChange).toHaveBeenLastCalledWith(false));
      expect(screen.getByText('CloudFormation stack update required')).toBeInTheDocument();
      expect(screen.queryByText('CloudFormation stack update opened')).not.toBeInTheDocument();
    });

    it('keeps the launch when the integration set is re-created with the same content', async () => {
      // Hosts rebuild the array on every render; only a real change of content resets the launch.
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
      const getOnTemplateRendered = captureOnTemplateRendered();
      const onValidityChange = jest.fn();

      const { rerender } = renderWithIntl(
        <IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />
      );
      await act(async () => {
        getOnTemplateRendered()?.(rendered);
      });
      await waitFor(() => expect(onValidityChange).toHaveBeenLastCalledWith(true));

      rerender(
        withProviders(
          <IacKeyCheck
            {...defaultProps}
            integrations={JSON.parse(JSON.stringify(integrations))}
            onValidityChange={onValidityChange}
          />
        )
      );

      expect(onValidityChange).toHaveBeenCalledTimes(2);
      expect(screen.getByText('CloudFormation stack update opened')).toBeInTheDocument();
    });

    it('still writes the key when the render finishes after the check has gone (default write)', async () => {
      // The console has already opened on the update, so the identity should carry its key.
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
      const getOnTemplateRendered = captureOnTemplateRendered();

      const { unmount } = renderWithIntl(<IacKeyCheck {...defaultProps} />);
      const lateOnTemplateRendered = getOnTemplateRendered();
      unmount();

      await act(async () => {
        lateOnTemplateRendered?.(rendered);
      });

      expect(mockUpdateCloudConnector).toHaveBeenCalledTimes(1);
    });

    describe('writeOnRender={false}', () => {
      it('records nothing when the render finishes after the check has gone', async () => {
        // The user switched identity while the update was rendering, which unmounts this check
        // (the host keys it by identity); coming back mounts a new one that launched nothing.
        mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
        const getOnTemplateRendered = captureOnTemplateRendered();
        const onTemplateRecorded = jest.fn();

        const { unmount } = renderWithIntl(
          <IacKeyCheck
            {...defaultProps}
            writeOnRender={false}
            onTemplateRecorded={onTemplateRecorded}
          />
        );
        const lateOnTemplateRendered = getOnTemplateRendered();
        unmount();

        await act(async () => {
          lateOnTemplateRendered?.(rendered);
        });

        expect(onTemplateRecorded).not.toHaveBeenCalled();
      });

      it('hands the template details to the host, instead of writing the connector, when the launch made no record', async () => {
        mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
        const getOnTemplateRendered = captureOnTemplateRendered();
        const onTemplateRecorded = jest.fn();
        const invalidateQueriesSpy = jest.spyOn(queryClient, 'invalidateQueries');

        renderWithIntl(
          <IacKeyCheck
            {...defaultProps}
            writeOnRender={false}
            onTemplateRecorded={onTemplateRecorded}
          />
        );

        await act(async () => {
          getOnTemplateRendered()?.(rendered);
        });

        expect(onTemplateRecorded).toHaveBeenCalledTimes(1);
        // Tagged with the identity and the integration set the update was launched for: the host
        // may have selected another identity or changed the set by the time the asynchronous
        // render lands.
        expect(onTemplateRecorded).toHaveBeenCalledWith(
          {
            iac_key: 'sha256:new',
            iac_blueprint_id: 'federated-identity',
            iac_blueprint_version: '1.0.0',
          },
          { cloudConnectorId: 'connector-1', integrations }
        );
        expect(mockUpdateCloudConnector).not.toHaveBeenCalled();
        expect(invalidateQueriesSpy).not.toHaveBeenCalled();
      });

      it('hands nothing to the host when the launch made a record: the stack’s report writes the connector', async () => {
        mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
        mockStartCallback.mockResolvedValue({
          ElasticCallbackUrl: 'https://kb.example.com/api/fleet/iac_provisioner/callbacks/cb-2',
          ElasticCallbackToken: 'tok-2',
        });
        const launch: Partial<
          Pick<
            Parameters<typeof useCloudConnectorTemplate>[0],
            'getLaunchStackParams' | 'onTemplateRendered'
          >
        > = {};
        mockUseCloudConnectorTemplate.mockImplementation(
          ({ getLaunchStackParams, onTemplateRendered }) => {
            launch.getLaunchStackParams = getLaunchStackParams;
            launch.onTemplateRendered = onTemplateRendered;
            return {
              launchButtonProps: { onClick: mockLaunchOnClick },
              isDisabled: false,
              isGeneratingTemplate: false,
              clearIacConfirm: jest.fn(),
              isIacProvisionerEnabled: true,
            };
          }
        );
        const onTemplateRecorded = jest.fn();

        renderWithIntl(
          <IacKeyCheck
            {...defaultProps}
            writeOnRender={false}
            onTemplateRecorded={onTemplateRecorded}
          />
        );
        // The click makes the record, then the console opens on it.
        await act(async () => {
          await launch.getLaunchStackParams?.({
            iac_key: 'sha256:new',
            iac_blueprint_id: 'federated-identity',
            iac_blueprint_version: '1.0.0',
          });
        });
        await act(async () => {
          launch.onTemplateRendered?.(rendered);
        });

        // An update launched but never applied must leave the connector as it is; the report
        // of one that is applied records the template on the server.
        expect(onTemplateRecorded).not.toHaveBeenCalled();
        expect(mockUpdateCloudConnector).not.toHaveBeenCalled();
      });

      it('still lifts the block and shows the launched state', async () => {
        mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
        const getOnTemplateRendered = captureOnTemplateRendered();
        const onValidityChange = jest.fn();

        renderWithIntl(
          <IacKeyCheck
            {...defaultProps}
            writeOnRender={false}
            onTemplateRecorded={jest.fn()}
            onValidityChange={onValidityChange}
          />
        );
        await waitFor(() => expect(onValidityChange).toHaveBeenCalledWith(false));

        await act(async () => {
          getOnTemplateRendered()?.(rendered);
        });

        await waitFor(() => expect(onValidityChange).toHaveBeenLastCalledWith(true));
        expect(await screen.findByText('CloudFormation stack update opened')).toBeInTheDocument();
      });

      it('uses the latest callback the host passed', async () => {
        mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
        const getOnTemplateRendered = captureOnTemplateRendered();
        const first = jest.fn();
        const second = jest.fn();

        const { rerender } = renderWithIntl(
          <IacKeyCheck {...defaultProps} writeOnRender={false} onTemplateRecorded={first} />
        );
        rerender(
          withProviders(
            <IacKeyCheck {...defaultProps} writeOnRender={false} onTemplateRecorded={second} />
          )
        );

        await act(async () => {
          getOnTemplateRendered()?.(rendered);
        });

        expect(first).not.toHaveBeenCalled();
        expect(second).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('reporting the applied update', () => {
    /** The getLaunchStackParams the component hands the template hook, if any. */
    const captureGetLaunchStackParams = () => {
      let captured: Parameters<typeof useCloudConnectorTemplate>[0]['getLaunchStackParams'];
      mockUseCloudConnectorTemplate.mockImplementation(({ getLaunchStackParams }) => {
        captured = getLaunchStackParams;
        return {
          launchButtonProps: { onClick: mockLaunchOnClick },
          isDisabled: false,
          isGeneratingTemplate: false,
          clearIacConfirm: jest.fn(),
          isIacProvisionerEnabled: true,
        };
      });
      return () => captured;
    };
    const RENDERED_IAC = {
      iac_key: 'sha256:new',
      iac_blueprint_id: 'federated-identity',
      iac_blueprint_version: '1.0.0',
    };

    it('launches the update with a record of its own for the identity, carrying the rendered template details', async () => {
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
      const getLaunchStackParams = captureGetLaunchStackParams();

      renderWithIntl(<IacKeyCheck {...defaultProps} />);

      // The updated stack reports to this record, and its report records the template on the
      // identity, so Kibana sees the update applied instead of trusting the launch. The record
      // outlives the poll: an update applied later is still recorded.
      expect(mockUseProvisioningCallback).toHaveBeenCalledWith({
        enabled: true,
        provider: 'aws',
        retireAtDeadline: false,
      });
      await expect(getLaunchStackParams()?.(RENDERED_IAC)).resolves.toEqual({
        ElasticCallbackUrl: 'https://kb.example.com/api/fleet/iac_provisioner/callbacks/cb-2',
        ElasticCallbackToken: 'tok-2',
      });
      expect(mockStartCallback).toHaveBeenCalledWith({
        cloudConnectorId: 'connector-1',
        iacKey: 'sha256:new',
        iacBlueprintId: 'federated-identity',
        iacBlueprintVersion: '1.0.0',
      });
    });

    it('launches without a record when the stack cannot report back to this Kibana', () => {
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
      setCallback({ available: false, unavailableReason: 'no public URL' });
      const getLaunchStackParams = captureGetLaunchStackParams();

      renderWithIntl(<IacKeyCheck {...defaultProps} />);

      expect(getLaunchStackParams()).toBeUndefined();
    });

    it('launches without a record while the identity has no stack ARN on record', () => {
      // Without the ARN the only launch would create a new stack whose role is not this
      // identity's, so its report would be refused: nothing to wait on.
      mockVerifyResult({
        matches: false,
        reason: 'key_mismatch',
        integrations: [],
        deploymentId: undefined,
      });
      const getLaunchStackParams = captureGetLaunchStackParams();

      renderWithIntl(<IacKeyCheck {...defaultProps} />);

      expect(getLaunchStackParams()).toBeUndefined();
    });

    it('launches without a record while no identity is selected', () => {
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
      const getLaunchStackParams = captureGetLaunchStackParams();

      renderWithIntl(<IacKeyCheck {...defaultProps} cloudConnectorId={undefined} />);

      expect(getLaunchStackParams()).toBeUndefined();
    });

    it('says it is waiting for the stack to report once the update is launched and its record is pending', async () => {
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
      setCallback({ status: 'pending' });
      let capturedOnTemplateRendered: ((r: TemplateRendered) => void) | undefined;
      mockUseCloudConnectorTemplate.mockImplementation(({ onTemplateRendered }) => {
        capturedOnTemplateRendered = onTemplateRendered;
        return {
          launchButtonProps: { onClick: mockLaunchOnClick },
          isDisabled: false,
          isGeneratingTemplate: false,
          clearIacConfirm: jest.fn(),
          isIacProvisionerEnabled: true,
        };
      });

      renderWithIntl(<IacKeyCheck {...defaultProps} />);

      // The record is made before the console opens; nothing is waiting until it has.
      expect(
        screen.queryByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.WAITING_FOR_REPORT)
      ).not.toBeInTheDocument();

      await act(async () => {
        capturedOnTemplateRendered?.({
          key: 'sha256:new',
          integrations: [],
          ...RENDERED_BLUEPRINT,
        });
      });

      expect(
        await screen.findByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.WAITING_FOR_REPORT)
      ).toHaveTextContent('Waiting for CloudFormation to report the updated stack');
    });

    describe('a launch that fails', () => {
      /**
       * The template hook as the launch drives it: `getLaunchStackParams` is what makes the
       * record during the click, `onTemplateRendered` says the console opened, and the error is
       * what the hook reports once the launch has failed.
       */
      const captureLaunch = () => {
        const captured: {
          getLaunchStackParams?: Parameters<
            typeof useCloudConnectorTemplate
          >[0]['getLaunchStackParams'];
          onTemplateRendered?: (r: TemplateRendered) => void;
          error?: string;
        } = {};
        mockUseCloudConnectorTemplate.mockImplementation(
          ({ getLaunchStackParams, onTemplateRendered }) => {
            captured.getLaunchStackParams = getLaunchStackParams;
            captured.onTemplateRendered = onTemplateRendered;
            return {
              launchButtonProps: { onClick: mockLaunchOnClick },
              isDisabled: false,
              isGeneratingTemplate: false,
              clearIacConfirm: jest.fn(),
              templateGenerationError: captured.error,
              isIacProvisionerEnabled: true,
            };
          }
        );
        return captured;
      };

      it('retires the record the launch made when it fails after that', async () => {
        mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
        const cancel = jest.fn().mockResolvedValue('cancelled');
        setCallback({ status: 'pending', cancel });
        const launch = captureLaunch();
        const { rerender } = renderWithIntl(<IacKeyCheck {...defaultProps} />);

        // The record is made once the template has rendered. Then the console did not open
        // (pop-up blocked), or the stack ARN made no update link: nothing will report to it.
        await act(async () => {
          await launch.getLaunchStackParams?.(RENDERED_IAC);
        });
        launch.error = 'The console could not be opened';
        rerender(withProviders(<IacKeyCheck {...defaultProps} />));

        await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
      });

      it('keeps the record of an earlier launch when a later one fails before making its own', async () => {
        mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
        const cancel = jest.fn().mockResolvedValue('cancelled');
        setCallback({ status: 'pending', cancel });
        const launch = captureLaunch();
        const { rerender } = renderWithIntl(<IacKeyCheck {...defaultProps} />);

        // The first launch opened the console on its record; the stack may report any time.
        await act(async () => {
          await launch.getLaunchStackParams?.(RENDERED_IAC);
          launch.onTemplateRendered?.({
            key: 'sha256:new',
            integrations: [],
            ...RENDERED_BLUEPRINT,
          });
        });
        // A second click fails to render, before any record of its own.
        launch.error = 'Could not generate the template';
        rerender(withProviders(<IacKeyCheck {...defaultProps} />));

        await act(async () => {});
        expect(cancel).not.toHaveBeenCalled();
      });

      it('keeps the record while the launch has not failed', () => {
        mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
        const cancel = jest.fn().mockResolvedValue('cancelled');
        setCallback({ status: 'pending', cancel });

        renderWithIntl(<IacKeyCheck {...defaultProps} />);

        expect(cancel).not.toHaveBeenCalled();
      });
    });

    it('does not claim to be waiting once the wait is over without a report', () => {
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
      setCallback({ status: 'expired' });

      renderWithIntl(<IacKeyCheck {...defaultProps} />);

      expect(
        screen.queryByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.WAITING_FOR_REPORT)
      ).not.toBeInTheDocument();
    });

    describe('the wait, as the host sees it', () => {
      /** The template hook as the launch drives it: `onTemplateRendered` says the console opened. */
      const captureOnTemplateRendered = () => {
        let captured: ((r: TemplateRendered) => void) | undefined;
        mockUseCloudConnectorTemplate.mockImplementation(({ onTemplateRendered }) => {
          captured = onTemplateRendered;
          return {
            launchButtonProps: { onClick: mockLaunchOnClick },
            isDisabled: false,
            isGeneratingTemplate: false,
            clearIacConfirm: jest.fn(),
            isIacProvisionerEnabled: true,
          };
        });
        return () => captured;
      };
      const RENDERED = { key: 'sha256:new', integrations: [], ...RENDERED_BLUEPRINT };

      it('tells the host it is waiting once the launched update is pending, and that the wait is over once the stack has reported', async () => {
        mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
        setCallback({ status: 'pending' });
        const onTemplateRendered = captureOnTemplateRendered();
        const onWaitingChange = jest.fn();

        const { rerender } = renderWithIntl(
          <IacKeyCheck {...defaultProps} onWaitingChange={onWaitingChange} />
        );
        // A pending record alone is not a wait of this check's: nothing was launched from it.
        expect(onWaitingChange).toHaveBeenLastCalledWith(false);

        await act(async () => {
          onTemplateRendered()?.(RENDERED);
        });
        expect(onWaitingChange).toHaveBeenLastCalledWith(true);

        setCallback({ status: 'received', created: { id: 'connector-1', name: 'my-identity' } });
        rerender(
          withProviders(<IacKeyCheck {...defaultProps} onWaitingChange={onWaitingChange} />)
        );
        await waitFor(() => expect(onWaitingChange).toHaveBeenLastCalledWith(false));
      });

      it('tells the host the wait is over when it unmounts while waiting', async () => {
        mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
        setCallback({ status: 'pending' });
        const onTemplateRendered = captureOnTemplateRendered();
        const onWaitingChange = jest.fn();

        const { unmount } = renderWithIntl(
          <IacKeyCheck {...defaultProps} onWaitingChange={onWaitingChange} />
        );
        await act(async () => {
          onTemplateRendered()?.(RENDERED);
        });
        expect(onWaitingChange).toHaveBeenLastCalledWith(true);

        unmount();
        expect(onWaitingChange).toHaveBeenLastCalledWith(false);
      });

      it('lets the user stop waiting, which retires the record and keeps the launch', async () => {
        mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
        const cancel = jest.fn().mockResolvedValue('cancelled');
        setCallback({ status: 'pending', cancel });
        const onTemplateRendered = captureOnTemplateRendered();
        const onValidityChange = jest.fn();
        const user = userEvent.setup();

        renderWithIntl(<IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />);
        await act(async () => {
          onTemplateRendered()?.(RENDERED);
        });

        await user.click(
          await screen.findByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.STOP_WAITING_BUTTON)
        );

        expect(cancel).toHaveBeenCalledTimes(1);
        expect(mockToastDanger).not.toHaveBeenCalled();
        // "Let them finish": the launch still lifts the block.
        expect(onValidityChange).toHaveBeenLastCalledWith(true);
      });

      it('says so when the wait could not be stopped because the record is still live', async () => {
        mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
        const cancel = jest.fn().mockResolvedValue('failed');
        setCallback({ status: 'pending', cancel });
        const onTemplateRendered = captureOnTemplateRendered();
        const user = userEvent.setup();

        renderWithIntl(<IacKeyCheck {...defaultProps} />);
        await act(async () => {
          onTemplateRendered()?.(RENDERED);
        });
        await user.click(
          await screen.findByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.STOP_WAITING_BUTTON)
        );

        expect(mockToastDanger).toHaveBeenCalledWith({
          title: expect.stringContaining('Could not stop waiting for CloudFormation'),
        });
      });
    });

    it('says it stopped waiting, and that a late report still counts, once the poll has ended on a launched update', async () => {
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
      setCallback({ status: 'unwatched' });
      let capturedOnTemplateRendered: ((r: TemplateRendered) => void) | undefined;
      mockUseCloudConnectorTemplate.mockImplementation(({ onTemplateRendered }) => {
        capturedOnTemplateRendered = onTemplateRendered;
        return {
          launchButtonProps: { onClick: mockLaunchOnClick },
          isDisabled: false,
          isGeneratingTemplate: false,
          clearIacConfirm: jest.fn(),
          isIacProvisionerEnabled: true,
        };
      });

      renderWithIntl(<IacKeyCheck {...defaultProps} />);
      // Only for an update launched from this check: the status alone says nothing to show.
      expect(
        screen.queryByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.REPORT_UNWATCHED)
      ).not.toBeInTheDocument();

      await act(async () => {
        capturedOnTemplateRendered?.({
          key: 'sha256:new',
          integrations: [],
          ...RENDERED_BLUEPRINT,
        });
      });

      expect(
        await screen.findByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.REPORT_UNWATCHED)
      ).toHaveTextContent('No longer waiting for CloudFormation to report');
      expect(
        screen.queryByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.WAITING_FOR_REPORT)
      ).not.toBeInTheDocument();
    });

    it('re-checks the identity and tells the user once the stack has reported, once per report', async () => {
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
      const invalidateQueriesSpy = jest.spyOn(queryClient, 'invalidateQueries');
      const reported = {
        id: 'connector-1',
        name: 'my-identity',
        role_arn: 'arn',
        stack_arn: STACK_ARN,
      };
      setCallback({ status: 'received', created: reported });

      const { rerender } = renderWithIntl(<IacKeyCheck {...defaultProps} />);

      // The server recorded the template on the identity; the verdict is fetched again so the
      // callout clears on what is stored, and the connector lists pick the change up.
      await waitFor(() =>
        expect(invalidateQueriesSpy).toHaveBeenCalledWith([VERIFY_IAC_KEY_QUERY_KEY])
      );
      expect(invalidateQueriesSpy).toHaveBeenCalledWith(['get-cloud-connectors']);
      expect(invalidateQueriesSpy).toHaveBeenCalledWith(['cloud-connector-usage', 'connector-1']);
      expect(mockToastSuccess).toHaveBeenCalledWith({ title: 'CloudFormation stack updated' });

      rerender(withProviders(<IacKeyCheck {...defaultProps} />));
      expect(mockToastSuccess).toHaveBeenCalledTimes(1);
    });

    it('keeps a callout in place, in a success state, once the report has made the template match', async () => {
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
      setCallback({ status: 'received', created: { id: 'connector-1', name: 'my-identity' } });
      const onValidityChange = jest.fn();

      const { rerender } = renderWithIntl(
        <IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />
      );
      await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledTimes(1));
      // Until the verdict is fetched again, the callout stays as it was.
      expect(
        screen.getByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.CALLOUT)
      ).toBeInTheDocument();

      // The re-fetched verdict matches: the check does not vanish, it says the update landed.
      mockVerifyResult({ matches: true, integrations: [] });
      rerender(
        withProviders(<IacKeyCheck {...defaultProps} onValidityChange={onValidityChange} />)
      );

      expect(
        screen.queryByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.CALLOUT)
      ).not.toBeInTheDocument();
      expect(
        screen.getByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.UPDATED_CALLOUT)
      ).toHaveTextContent('CloudFormation stack updated');
      await waitFor(() => expect(onValidityChange).toHaveBeenLastCalledWith(true));
    });

    it('shows nothing for a template that matched without a report', () => {
      mockVerifyResult({ matches: true, integrations: [] });

      renderWithIntl(<IacKeyCheck {...defaultProps} />);

      expect(
        screen.queryByTestId(CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.UPDATED_CALLOUT)
      ).not.toBeInTheDocument();
    });

    it('handles the report of a relaunch for the same identity as a report of its own', async () => {
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
      const getLaunchStackParams = captureGetLaunchStackParams();
      const reported = { id: 'connector-1', name: 'my-identity' };
      setCallback({ status: 'received', created: reported });

      const { rerender } = renderWithIntl(<IacKeyCheck {...defaultProps} />);
      await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledTimes(1));

      // Update stays available after a report; a relaunch makes a new record for the identity.
      await act(async () => {
        await getLaunchStackParams()?.(RENDERED_IAC);
      });
      setCallback({ status: 'received', created: { ...reported } });
      rerender(withProviders(<IacKeyCheck {...defaultProps} />));

      await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledTimes(2));
    });
  });

  describe('template rendering', () => {
    it('hands the server-merged set, deployment id, and provider aws to useCloudConnectorTemplate', () => {
      const merged = [
        {
          name: 'cloud_security_posture',
          policyTemplates: [{ name: 'cspm', enabledInputs: ['cloudbeat/cis_aws'] }],
        },
      ];
      const deploymentId = 'arn:aws:cloudformation:us-east-1:123:stack/my-stack/abc';
      mockVerifyResult({ matches: true, integrations: merged, deploymentId });

      renderWithIntl(<IacKeyCheck {...defaultProps} accountType="organization-account" />);

      expect(mockUseCloudConnectorTemplate).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'aws',
          accountType: 'organization-account',
          integrations: merged,
          deploymentId,
        })
      );
    });

    it('opts out of the static template fallback', () => {
      // This identity already has a generated template; the static one would downgrade it.
      renderWithIntl(<IacKeyCheck {...defaultProps} />);

      expect(mockUseCloudConnectorTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ staticTemplateFallback: false })
      );
    });

    it('renders the template generation error below the check callout', async () => {
      mockVerifyResult({ matches: false, reason: 'key_mismatch', integrations: [] });
      mockUseCloudConnectorTemplate.mockReturnValue({
        launchButtonProps: { onClick: mockLaunchOnClick },
        isDisabled: false,
        isGeneratingTemplate: false,
        clearIacConfirm: jest.fn(),
        templateGenerationError: 'boom',
        isIacProvisionerEnabled: true,
      });

      renderWithIntl(<IacKeyCheck {...defaultProps} />);

      await waitFor(() => {
        expect(
          screen.getByTestId(
            CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.IAC_CHECK_TEMPLATE_ERROR_CALLOUT
          )
        ).toBeInTheDocument();
      });
      expect(screen.getByText('boom')).toBeInTheDocument();
    });

    it('does not render the template generation error when there is no check callout', () => {
      mockVerifyResult({ matches: true, integrations: [] });
      mockUseCloudConnectorTemplate.mockReturnValue({
        launchButtonProps: { onClick: mockLaunchOnClick },
        isDisabled: false,
        isGeneratingTemplate: false,
        clearIacConfirm: jest.fn(),
        templateGenerationError: 'boom',
        isIacProvisionerEnabled: true,
      });

      renderWithIntl(<IacKeyCheck {...defaultProps} />);

      expect(
        screen.queryByTestId(
          CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.IAC_CHECK_TEMPLATE_ERROR_CALLOUT
        )
      ).not.toBeInTheDocument();
    });
  });
});
