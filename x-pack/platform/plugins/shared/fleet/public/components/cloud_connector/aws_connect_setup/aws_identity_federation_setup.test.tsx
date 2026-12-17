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
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';

import { SINGLE_ACCOUNT } from '../../../../common';
import { AWS_CLOUD_CONNECTOR_SUPER_SELECT_TEST_SUBJ } from '../../../../common/services/cloud_connectors/test_subjects';
import type { RenderIacTemplateIntegration } from '../../../../common/types/rest_spec/iac_provisioner';
import type { CloudConnectorIacState } from '../../../../common/types/models/cloud_connector';

import { useGetCloudConnectors } from '../hooks/use_get_cloud_connectors';
import { useCloudConnectorTemplate } from '../hooks/use_cloud_connector_template';
import { useProvisioningCallback } from '../hooks/use_provisioning_callback';
import type { ProvisioningCallbackCancelOutcome } from '../hooks/use_provisioning_callback';
import { useCreateCloudConnector } from '../hooks/use_create_cloud_connector';
import { IacKeyCheck } from '../components/iac_key_check';
import { INVALID_ROLE_ARN_MESSAGE, INVALID_STACK_ARN_MESSAGE } from '../utils';

import { AwsIdentityFederationSetup } from './aws_identity_federation_setup';

jest.mock('@kbn/kibana-react-plugin/public');
jest.mock('../hooks/use_get_cloud_connectors');
jest.mock('../hooks/use_cloud_connector_template');
jest.mock('../hooks/use_provisioning_callback');
jest.mock('../hooks/use_create_cloud_connector');
jest.mock('../../../hooks', () => ({
  useDisabledIdentityFederationProviders: jest.fn(),
  useIacProvisioner: jest.fn(),
  useStartServices: jest.fn(),
}));
jest.mock('../components/iac_key_check', () => ({ IacKeyCheck: jest.fn() }));

const mockUseKibana = useKibana as jest.MockedFunction<typeof useKibana>;
const mockUseGetCloudConnectors = useGetCloudConnectors as jest.MockedFunction<
  typeof useGetCloudConnectors
>;
const mockUseCloudConnectorTemplate = useCloudConnectorTemplate as jest.MockedFunction<
  typeof useCloudConnectorTemplate
>;
const mockUseProvisioningCallback = useProvisioningCallback as jest.MockedFunction<
  typeof useProvisioningCallback
>;
const mockUseCreateCloudConnector = useCreateCloudConnector as jest.MockedFunction<
  typeof useCreateCloudConnector
>;
const mockIacKeyCheck = IacKeyCheck as jest.MockedFunction<typeof IacKeyCheck>;
const {
  useIacProvisioner: mockUseIacProvisioner,
  useDisabledIdentityFederationProviders: mockUseDisabledIdentityFederationProviders,
  useStartServices: mockUseStartServices,
} = jest.requireMock('../../../hooks') as {
  useIacProvisioner: jest.MockedFunction<() => { isIacProvisionerEnabled: boolean }>;
  useDisabledIdentityFederationProviders: jest.MockedFunction<() => readonly string[]>;
  useStartServices: jest.Mock;
};
const mockReportEvent = jest.fn();
const MANUAL_CREATE = 'iac_provisioner_callback_manual_create';

const STATIC_TEMPLATE_URL = 'https://console.aws.amazon.com/cloudformation/static';
const VALID_STACK_ARN = 'arn:aws:cloudformation:us-east-1:123456789012:stack/my-stack/abc';
const REPORTED_ROLE_ARN = 'arn:aws:iam::123456789012:role/ElasticWorkloadIdentity-abc';
const NEW_ROLE_ARN = 'arn:aws:iam::123456789012:role/NewRole';
// Template details the hook owns after a successful live render (key + blueprint), which Launch
// puts on the callback record as iac_key / iac_blueprint_*.
const RENDERED_IAC_CONFIRM: CloudConnectorIacState = {
  iac_key: 'sha256:abc',
  iac_blueprint_id: 'federated-identity',
  iac_blueprint_version: '1.0.0',
};

// Defaults re-applied in the top-level beforeEach: clearAllMocks resets calls, not implementations,
// so a test that swaps one of these in must not leak into the tests after it.
const defaultIacKeyCheckStub: React.FC<React.ComponentProps<typeof IacKeyCheck>> = () => (
  <div data-test-subj="mockIacKeyCheck" />
);
// Provisioner off: the hook hands back the static template link, as the old inline href did.
const staticTemplateHookResult: ReturnType<typeof useCloudConnectorTemplate> = {
  launchButtonProps: { href: STATIC_TEMPLATE_URL, target: '_blank' },
  isDisabled: false,
  isGeneratingTemplate: false,
  clearIacConfirm: jest.fn(),
  isIacProvisionerEnabled: false,
};
// Provisioner on: the hook launches through onClick and owns the render outcome
// (iacConfirm / templateGenerationError), which tests set via overrides.
const provisionerHookResult = (
  onClick: () => void,
  overrides: Partial<ReturnType<typeof useCloudConnectorTemplate>> = {}
): ReturnType<typeof useCloudConnectorTemplate> => ({
  launchButtonProps: {
    onClick: async () => {
      onClick();
    },
  },
  isDisabled: false,
  isGeneratingTemplate: false,
  clearIacConfirm: jest.fn(),
  isIacProvisionerEnabled: true,
  ...overrides,
});

const cloud = { isCloudEnabled: true } as unknown as React.ComponentProps<
  typeof AwsIdentityFederationSetup
>['cloud'];

const integrations: RenderIacTemplateIntegration[] = [
  { name: 'aws', policyTemplates: [{ name: 'cloudtrail', enabledInputs: ['aws-s3'] }] },
  { name: 'aws_logs', policyTemplates: [{ name: 'generic', enabledInputs: ['aws-s3'] }] },
];

const mockCloudConnectors = [
  {
    id: 'connector-1',
    name: 'AWS Connector 1',
    cloudProvider: 'aws',
    accountType: SINGLE_ACCOUNT,
    vars: {
      role_arn: { value: 'arn:aws:iam::123456789012:role/Role1' },
      external_id: { value: 'external-id-1' },
    },
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-02T00:00:00Z',
  },
  {
    id: 'connector-2',
    name: 'AWS Connector 2',
    cloudProvider: 'aws',
    accountType: SINGLE_ACCOUNT,
    vars: {
      role_arn: { value: 'arn:aws:iam::123456789012:role/Role2' },
      external_id: { value: 'external-id-2' },
    },
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-02T00:00:00Z',
  },
];

const lastIacKeyCheckProps = () => {
  const lastCall = mockIacKeyCheck.mock.calls[mockIacKeyCheck.mock.calls.length - 1];
  return lastCall?.[0] as React.ComponentProps<typeof IacKeyCheck> | undefined;
};

const lastReadyValue = (onReadyChange: jest.Mock) =>
  onReadyChange.mock.calls[onReadyChange.mock.calls.length - 1]?.[0];

describe('AwsIdentityFederationSetup', () => {
  let queryClient: QueryClient;
  const onConnectorIdChange = jest.fn();
  const onReadyChange = jest.fn();
  const mockMutate = jest.fn();

  /**
   * Captures the create mutation's success callback, so a test can decide whether the server made
   * the identity. Returns a function that makes the create succeed.
   */
  const createCanSucceed = () => {
    let onSuccess: ((connector: { id: string; name: string }) => void) | undefined;
    mockUseCreateCloudConnector.mockImplementation((cb) => {
      onSuccess = cb as typeof onSuccess;
      return { mutate: mockMutate, isLoading: false } as unknown as ReturnType<
        typeof useCreateCloudConnector
      >;
    });
    return () => {
      act(() => {
        onSuccess?.({ id: 'new-connector', name: 'my-identity' });
      });
    };
  };

  const mockLaunchOnClick = jest.fn();
  const mockCallbackStart = jest.fn();
  const mockCallbackCancel = jest.fn<Promise<ProvisioningCallbackCancelOutcome>, []>();
  const mockAddSuccess = jest.fn();
  const mockAddDanger = jest.fn();

  const mockGetConnectors = (overrides: Partial<ReturnType<typeof useGetCloudConnectors>> = {}) => {
    mockUseGetCloudConnectors.mockReturnValue({
      data: mockCloudConnectors,
      isLoading: false,
      ...overrides,
    } as unknown as ReturnType<typeof useGetCloudConnectors>);
  };

  const setupElement = (
    props: Partial<React.ComponentProps<typeof AwsIdentityFederationSetup>> = {}
  ) => (
    <I18nProvider>
      <QueryClientProvider client={queryClient}>
        <AwsIdentityFederationSetup
          onReadyChange={onReadyChange}
          onConnectorIdChange={onConnectorIdChange}
          {...props}
        />
      </QueryClientProvider>
    </I18nProvider>
  );

  const renderSetup = (
    props: Partial<React.ComponentProps<typeof AwsIdentityFederationSetup>> = {}
  ) => render(setupElement(props));

  /** Types the name Launch requires, which the stack's report will call the identity. */
  const typeIdentityName = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(screen.getByTestId('awsIdentityFederationSetup-connectorName'), 'my-identity');
  };

  /** Fills the fields a manual Create requires. */
  const fillRequiredNewIdentityFields = async (user: ReturnType<typeof userEvent.setup>) => {
    await typeIdentityName(user);
    await user.type(screen.getByTestId('awsIdentityFederationSetup-roleArn'), NEW_ROLE_ARN);
  };

  /** The ARN fields can be typed in; Create is only held back by its own validation. */
  const expectManualEntryUnlocked = () => {
    expect(screen.getByTestId('awsIdentityFederationSetup-stackArn')).not.toHaveAttribute(
      'readonly'
    );
    expect(screen.getByTestId('awsIdentityFederationSetup-roleArn')).not.toHaveAttribute(
      'readonly'
    );
    expect(screen.getByTestId('awsIdentityFederationSetup-createButton')).toBeInTheDocument();
  };

  /** The ARN fields only show values; Create cannot be pressed. */
  const expectManualEntryLocked = () => {
    expect(screen.getByTestId('awsIdentityFederationSetup-stackArn')).toHaveAttribute('readonly');
    expect(screen.getByTestId('awsIdentityFederationSetup-roleArn')).toHaveAttribute('readonly');
    expect(screen.getByTestId('awsIdentityFederationSetup-createButton')).toBeDisabled();
  };

  beforeEach(() => {
    jest.clearAllMocks();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    mockUseKibana.mockReturnValue({
      services: {
        application: { navigateToApp: jest.fn() },
        notifications: { toasts: { addSuccess: mockAddSuccess, addDanger: mockAddDanger } },
      },
    } as unknown as ReturnType<typeof useKibana>);

    mockUseCreateCloudConnector.mockReturnValue({
      mutate: mockMutate,
      isLoading: false,
    } as unknown as ReturnType<typeof useCreateCloudConnector>);

    mockUseIacProvisioner.mockReturnValue({ isIacProvisionerEnabled: false });
    mockUseDisabledIdentityFederationProviders.mockReturnValue([]);
    mockUseStartServices.mockReturnValue({ analytics: { reportEvent: mockReportEvent } });
    mockCallbackCancel.mockResolvedValue('cancelled');
    mockUseProvisioningCallback.mockReturnValue({
      available: false,
      isChecking: false,
      status: 'idle',
      created: undefined,
      start: mockCallbackStart,
      cancel: mockCallbackCancel,
    });
    mockUseCloudConnectorTemplate.mockReset();
    mockUseCloudConnectorTemplate.mockReturnValue(staticTemplateHookResult);
    mockIacKeyCheck.mockReset();
    mockIacKeyCheck.mockImplementation(defaultIacKeyCheckStub);

    mockGetConnectors();
  });

  it('emits undefined id and name when nothing is selected', () => {
    renderSetup();
    expect(onConnectorIdChange).toHaveBeenCalledWith(undefined, undefined);
  });

  describe('initialConnectorId (edit flow)', () => {
    it('does not emit while the name for the seeded id is still loading', () => {
      mockGetConnectors({ data: undefined, isLoading: true });
      renderSetup({ initialConnectorId: 'connector-1' });

      // The id is known but its name isn't resolved yet — emitting here would persist
      // a connector with no name and render an empty summary row downstream.
      expect(onConnectorIdChange).not.toHaveBeenCalled();
    });

    it('still reports readiness while the name is loading', () => {
      mockGetConnectors({ data: undefined, isLoading: true });
      renderSetup({ initialConnectorId: 'connector-1' });

      // Readiness depends on the id alone and must not be held back by the name.
      expect(onReadyChange).toHaveBeenCalledWith(true);
    });

    it('emits id and name once the connector list resolves', async () => {
      renderSetup({ initialConnectorId: 'connector-1' });

      await waitFor(() => {
        expect(onConnectorIdChange).toHaveBeenCalledWith('connector-1', 'AWS Connector 1');
      });
    });

    it('emits the id even when the seeded connector is absent from the list', async () => {
      mockGetConnectors({ data: [] });
      renderSetup({ initialConnectorId: 'missing-connector' });

      // The list finished loading and the id isn't in it, so the name will never arrive —
      // emit rather than holding the value back forever.
      await waitFor(() => {
        expect(onConnectorIdChange).toHaveBeenCalledWith('missing-connector', undefined);
      });
    });
  });

  describe('create flow', () => {
    it('emits id and name together after a connector is created', async () => {
      let onSuccess: ((connector: { id: string; name: string }) => void) | undefined;
      mockUseCreateCloudConnector.mockImplementation((cb) => {
        onSuccess = cb as typeof onSuccess;
        return { mutate: jest.fn(), isLoading: false } as unknown as ReturnType<
          typeof useCreateCloudConnector
        >;
      });

      renderSetup();
      onConnectorIdChange.mockClear();

      // The created connector's name comes straight off the mutation response, so it is
      // available before the invalidated connector-list query refetches.
      act(() => {
        onSuccess?.({ id: 'new-connector', name: 'Freshly Created' });
      });

      await waitFor(() => {
        expect(onConnectorIdChange).toHaveBeenCalledWith('new-connector', 'Freshly Created');
      });
      expect(onConnectorIdChange).not.toHaveBeenCalledWith('new-connector', undefined);
    });
  });

  describe('without integrations (static template flow)', () => {
    beforeEach(() => {
      // No connectors yet, so the New Identity tab is the initial tab.
      mockGetConnectors({ data: [] });
    });

    it('renders the ARN fields and Create with the provisioner off, so the identity can be created by hand', () => {
      mockUseProvisioningCallback.mockReturnValue({
        available: true,
        isChecking: false,
        status: 'idle',
        created: undefined,
        start: mockCallbackStart,
        cancel: mockCallbackCancel,
      });
      renderSetup({ cloud });

      expectManualEntryUnlocked();
      expect(
        screen.getByTestId('awsIdentityFederationSetup-launchCloudFormation')
      ).toBeInTheDocument();
    });

    it('posts the plain create body without IaC fields', async () => {
      const user = userEvent.setup();
      renderSetup({ cloud });

      await fillRequiredNewIdentityFields(user);
      await user.click(screen.getByTestId('awsIdentityFederationSetup-createButton'));

      expect(mockMutate).toHaveBeenCalledWith({
        name: 'my-identity',
        cloudProvider: 'aws',
        accountType: 'single-account',
        vars: {
          role_arn: { value: NEW_ROLE_ARN, type: 'text' },
        },
      });
    });

    it('counts the manual identity with the callback disabled once the server made it', async () => {
      const succeed = createCanSucceed();
      const user = userEvent.setup();
      renderSetup({ cloud });

      await fillRequiredNewIdentityFields(user);
      await user.click(screen.getByTestId('awsIdentityFederationSetup-createButton'));
      // Asked for is not made: a create the server refuses counts nothing.
      expect(mockMutate).toHaveBeenCalledTimes(1);
      expect(mockReportEvent).not.toHaveBeenCalledWith(MANUAL_CREATE, expect.anything());

      succeed();

      expect(mockReportEvent).toHaveBeenCalledWith(MANUAL_CREATE, {
        provider: 'aws',
        surface: 'onboarding',
        reason: 'callback_disabled',
      });
      expect(mockReportEvent).toHaveBeenCalledTimes(1);
    });

    it('counts nothing for a manual identity the server refused', async () => {
      createCanSucceed();
      const user = userEvent.setup();
      renderSetup({ cloud });

      await fillRequiredNewIdentityFields(user);
      await user.click(screen.getByTestId('awsIdentityFederationSetup-createButton'));
      // A second Create after the refusal is still one identity asked for, not two made.
      await user.click(screen.getByTestId('awsIdentityFederationSetup-createButton'));

      expect(mockMutate).toHaveBeenCalledTimes(2);
      expect(mockReportEvent).not.toHaveBeenCalledWith(MANUAL_CREATE, expect.anything());
    });

    it('counts the manual identity as one made with the callback off when identity federation is off', async () => {
      mockUseDisabledIdentityFederationProviders.mockReturnValue(['aws']);
      const succeed = createCanSucceed();
      const user = userEvent.setup();
      renderSetup({ cloud });

      await fillRequiredNewIdentityFields(user);
      await user.click(screen.getByTestId('awsIdentityFederationSetup-createButton'));
      succeed();

      expect(mockReportEvent).toHaveBeenCalledWith(
        MANUAL_CREATE,
        expect.objectContaining({ reason: 'callback_disabled' })
      );
    });

    it('flags Role ARN as required when the host reports invalid required vars', () => {
      renderSetup({ cloud, hasInvalidRequiredVars: true });

      expect(screen.getByText('Role ARN is required')).toBeInTheDocument();
      expect(screen.getByTestId('awsIdentityFederationSetup-roleArn')).toBeInvalid();
    });

    it('does not render IacKeyCheck on the Existing Identity tab', () => {
      mockGetConnectors();
      renderSetup({ initialConnectorId: 'connector-1' });

      expect(screen.getByTestId(AWS_CLOUD_CONNECTOR_SUPER_SELECT_TEST_SUBJ)).toBeInTheDocument();
      expect(mockIacKeyCheck).not.toHaveBeenCalled();
      expect(screen.queryByTestId('mockIacKeyCheck')).not.toBeInTheDocument();
    });
  });

  describe('New Identity tab with integrations and the provisioner on', () => {
    beforeEach(() => {
      mockGetConnectors({ data: [] });
      mockUseIacProvisioner.mockReturnValue({ isIacProvisionerEnabled: true });
      mockUseCloudConnectorTemplate.mockReturnValue(provisionerHookResult(mockLaunchOnClick));
      mockUseProvisioningCallback.mockReturnValue({
        available: true,
        isChecking: false,
        status: 'expired',
        created: undefined,
        start: mockCallbackStart,
        cancel: mockCallbackCancel,
      });
    });

    it('passes the integrations to the template hook and launches through its onClick', async () => {
      const user = userEvent.setup();
      renderSetup({ cloud, integrations });

      expect(mockUseCloudConnectorTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ provider: 'aws', integrations })
      );

      // Launch needs the name the callback record will carry.
      await typeIdentityName(user);
      await user.click(screen.getByTestId('awsIdentityFederationSetup-launchCloudFormation'));
      expect(mockLaunchOnClick).toHaveBeenCalledTimes(1);
    });

    it('passes the IaC confirm onto Create after a successful render', async () => {
      // The hook owns the render outcome; Create forwards it as-is, and with no stack ARN typed
      // no iac_deployment_id is posted alongside it.
      mockUseCloudConnectorTemplate.mockReturnValue(
        provisionerHookResult(mockLaunchOnClick, { iacConfirm: RENDERED_IAC_CONFIRM })
      );
      const user = userEvent.setup();
      renderSetup({ cloud, integrations });

      await fillRequiredNewIdentityFields(user);
      await user.click(screen.getByTestId('awsIdentityFederationSetup-createButton'));

      expect(mockMutate).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'my-identity', ...RENDERED_IAC_CONFIRM })
      );
      expect(mockMutate.mock.calls[0][0]).not.toHaveProperty('iac_deployment_id');
    });

    it('posts the rendered key and the trimmed stack ARN on Create', async () => {
      mockUseCloudConnectorTemplate.mockReturnValue(
        provisionerHookResult(mockLaunchOnClick, { iacConfirm: RENDERED_IAC_CONFIRM })
      );
      const user = userEvent.setup();
      renderSetup({ cloud, integrations });

      await fillRequiredNewIdentityFields(user);
      await user.type(
        screen.getByTestId('awsIdentityFederationSetup-stackArn'),
        ` ${VALID_STACK_ARN} `
      );
      await user.click(screen.getByTestId('awsIdentityFederationSetup-createButton'));

      expect(mockMutate).toHaveBeenCalledWith({
        name: 'my-identity',
        cloudProvider: 'aws',
        accountType: 'single-account',
        vars: {
          role_arn: { value: NEW_ROLE_ARN, type: 'text' },
        },
        ...RENDERED_IAC_CONFIRM,
        iac_deployment_id: VALID_STACK_ARN,
      });
    });

    it('posts neither IaC field when nothing was rendered and no stack ARN was entered', async () => {
      const user = userEvent.setup();
      renderSetup({ cloud, integrations });

      await fillRequiredNewIdentityFields(user);
      await user.click(screen.getByTestId('awsIdentityFederationSetup-createButton'));

      expect(mockMutate).toHaveBeenCalledWith({
        name: 'my-identity',
        cloudProvider: 'aws',
        accountType: 'single-account',
        vars: {
          role_arn: { value: NEW_ROLE_ARN, type: 'text' },
        },
      });
    });

    it('flags an invalid stack ARN and disables Create even with the other fields filled', async () => {
      const user = userEvent.setup();
      renderSetup({ cloud, integrations });

      await fillRequiredNewIdentityFields(user);
      expect(screen.getByTestId('awsIdentityFederationSetup-createButton')).toBeEnabled();

      await user.type(screen.getByTestId('awsIdentityFederationSetup-stackArn'), 'not-an-arn');

      expect(screen.getByText(INVALID_STACK_ARN_MESSAGE)).toBeInTheDocument();
      expect(screen.getByTestId('awsIdentityFederationSetup-createButton')).toBeDisabled();
    });

    it('flags an invalid role ARN and disables Create even with the other fields filled', async () => {
      const user = userEvent.setup();
      renderSetup({ cloud, integrations });

      await user.type(
        screen.getByTestId('awsIdentityFederationSetup-connectorName'),
        'my-identity'
      );
      await user.type(screen.getByTestId('awsIdentityFederationSetup-roleArn'), '123456');

      expect(screen.getByText(INVALID_ROLE_ARN_MESSAGE)).toBeInTheDocument();
      expect(screen.getByTestId('awsIdentityFederationSetup-roleArn')).toBeInvalid();
      expect(screen.getByTestId('awsIdentityFederationSetup-createButton')).toBeDisabled();
    });

    it('posts the trimmed role ARN on Create', async () => {
      const user = userEvent.setup();
      renderSetup({ cloud, integrations });

      await user.type(
        screen.getByTestId('awsIdentityFederationSetup-connectorName'),
        'my-identity'
      );
      await user.type(
        screen.getByTestId('awsIdentityFederationSetup-roleArn'),
        ' arn:aws:iam::123456789012:role/NewRole '
      );

      expect(screen.queryByText(INVALID_ROLE_ARN_MESSAGE)).not.toBeInTheDocument();
      await user.click(screen.getByTestId('awsIdentityFederationSetup-createButton'));

      expect(mockMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          vars: { role_arn: { value: 'arn:aws:iam::123456789012:role/NewRole', type: 'text' } },
        })
      );
    });

    it('clears the form, the stack ARN and the rendered template details on create success and hands the new identity to IacKeyCheck', async () => {
      let onSuccess: ((connector: { id: string; name: string }) => void) | undefined;
      mockUseCreateCloudConnector.mockImplementation((cb) => {
        onSuccess = cb as typeof onSuccess;
        return { mutate: mockMutate, isLoading: false } as unknown as ReturnType<
          typeof useCreateCloudConnector
        >;
      });
      // Stateful stub of the hook's confirm-once contract: the template details stay until the
      // component clears them, after which the hook reports nothing to post.
      let iacConfirm: CloudConnectorIacState | undefined = RENDERED_IAC_CONFIRM;
      const clearIacConfirm = jest.fn(() => {
        iacConfirm = undefined;
      });
      mockUseCloudConnectorTemplate.mockImplementation(() =>
        provisionerHookResult(mockLaunchOnClick, { iacConfirm, clearIacConfirm })
      );
      const user = userEvent.setup();
      renderSetup({ cloud, integrations });

      await fillRequiredNewIdentityFields(user);
      await user.type(screen.getByTestId('awsIdentityFederationSetup-stackArn'), VALID_STACK_ARN);
      await user.click(screen.getByTestId('awsIdentityFederationSetup-createButton'));
      expect(mockMutate).toHaveBeenLastCalledWith(
        expect.objectContaining({
          ...RENDERED_IAC_CONFIRM,
          iac_deployment_id: VALID_STACK_ARN,
        })
      );

      act(() => {
        onSuccess?.({ id: 'new-connector', name: 'Freshly Created' });
      });

      // Lands on the Existing tab with the new identity selected and under check.
      await waitFor(() => {
        expect(lastIacKeyCheckProps()?.cloudConnectorId).toBe('new-connector');
      });
      expect(onConnectorIdChange).toHaveBeenLastCalledWith('new-connector', 'Freshly Created');
      expect(clearIacConfirm).toHaveBeenCalledTimes(1);

      // Back on the New tab the fields are blank and the template details were consumed by the
      // first Create: a second Create without a new Launch posts neither the previous
      // key/blueprint nor the cleared stack ARN.
      await user.click(screen.getByRole('tab', { name: 'New Identity' }));
      expect(screen.getByTestId('awsIdentityFederationSetup-connectorName')).toHaveValue('');
      expect(screen.getByTestId('awsIdentityFederationSetup-roleArn')).toHaveValue('');
      expect(screen.getByTestId('awsIdentityFederationSetup-stackArn')).toHaveValue('');
      await fillRequiredNewIdentityFields(user);
      await user.click(screen.getByTestId('awsIdentityFederationSetup-createButton'));

      expect(mockMutate).toHaveBeenCalledTimes(2);
      expect(mockMutate).toHaveBeenLastCalledWith({
        name: 'my-identity',
        cloudProvider: 'aws',
        accountType: 'single-account',
        vars: {
          role_arn: { value: NEW_ROLE_ARN, type: 'text' },
        },
      });
    });

    it('keeps Create disabled while the live render is in flight', async () => {
      // Before the render settles there are no template details to post; a Create pressed then
      // would store a keyless identity that the late render could no longer attach to.
      mockUseCloudConnectorTemplate.mockReturnValue(
        provisionerHookResult(mockLaunchOnClick, { isGeneratingTemplate: true })
      );
      const user = userEvent.setup();
      renderSetup({ cloud, integrations });

      await fillRequiredNewIdentityFields(user);

      expect(screen.getByTestId('awsIdentityFederationSetup-createButton')).toBeDisabled();
    });

    it('renders the template generation error from the hook as a danger callout', () => {
      mockUseCloudConnectorTemplate.mockReturnValue(
        provisionerHookResult(mockLaunchOnClick, { templateGenerationError: 'boom' })
      );

      renderSetup({ cloud, integrations });

      expect(screen.getByTestId('awsIdentityFederationSetup-templateError')).toBeInTheDocument();
      expect(screen.getByText('boom')).toBeInTheDocument();
    });
  });

  describe('CloudFormation callback (New Identity tab)', () => {
    const callbackState = (
      overrides: Partial<ReturnType<typeof useProvisioningCallback>>
    ): ReturnType<typeof useProvisioningCallback> => ({
      available: true,
      isChecking: false,
      status: 'idle',
      created: undefined,
      start: mockCallbackStart,
      cancel: mockCallbackCancel,
      ...overrides,
    });

    beforeEach(() => {
      mockGetConnectors({ data: [] });
      mockUseIacProvisioner.mockReturnValue({ isIacProvisionerEnabled: true });
      mockUseCloudConnectorTemplate.mockReturnValue(provisionerHookResult(mockLaunchOnClick));
      mockUseProvisioningCallback.mockReturnValue(callbackState({}));
    });

    it('starts the callback at Launch with the typed name and the rendered template details', async () => {
      const user = userEvent.setup();
      renderSetup({ cloud, integrations });
      await user.type(
        screen.getByTestId('awsIdentityFederationSetup-connectorName'),
        'my-identity'
      );

      expect(mockUseProvisioningCallback).toHaveBeenCalledWith({
        enabled: true,
        provider: 'aws',
        surface: 'onboarding',
      });
      const { getLaunchStackParams } = mockUseCloudConnectorTemplate.mock.lastCall![0];
      await act(async () => {
        await getLaunchStackParams?.(RENDERED_IAC_CONFIRM);
      });

      expect(mockCallbackStart).toHaveBeenCalledWith({
        connectorName: 'my-identity',
        accountType: 'single-account',
        iacKey: 'sha256:abc',
        iacBlueprintId: 'federated-identity',
        iacBlueprintVersion: '1.0.0',
      });
    });

    it('uses manual entry without a callback when the provisioner is off', async () => {
      mockUseIacProvisioner.mockReturnValue({ isIacProvisionerEnabled: false });
      mockUseCloudConnectorTemplate.mockReturnValue(staticTemplateHookResult);
      mockUseProvisioningCallback.mockReturnValue(callbackState({ available: false }));
      renderSetup({ cloud });

      expect(mockUseProvisioningCallback).toHaveBeenCalledWith({
        enabled: false,
        provider: 'aws',
        surface: 'onboarding',
      });
      expect(mockUseCloudConnectorTemplate.mock.lastCall![0].getLaunchStackParams).toBeUndefined();
      expect(mockCallbackStart).not.toHaveBeenCalled();
      expect(screen.queryByTestId('awsIdentityFederationSetup-callbackUnavailable')).toBeNull();
      expect(screen.getByTestId('awsIdentityFederationSetup-manualEntryToggle')).toHaveAttribute(
        'aria-expanded',
        'true'
      );
      expectManualEntryUnlocked();
    });

    it('does not pass getLaunchStackParams to the template hook when the callback is not available', () => {
      mockUseProvisioningCallback.mockReturnValue(callbackState({ available: false }));
      renderSetup({ cloud, integrations });

      expect(mockUseCloudConnectorTemplate.mock.lastCall![0].getLaunchStackParams).toBeUndefined();
    });

    it('explains the callback is not available and leaves Launch and manual entry usable', () => {
      mockUseProvisioningCallback.mockReturnValue(callbackState({ available: false }));
      renderSetup({ cloud, integrations });

      expect(
        screen.getByTestId('awsIdentityFederationSetup-callbackUnavailable')
      ).toBeInTheDocument();
      // No name is needed before Launch: it is only needed at Create.
      expect(screen.getByTestId('awsIdentityFederationSetup-launchCloudFormation')).toBeEnabled();
      expectManualEntryUnlocked();
      // The guide tells the user to paste the outputs, since nothing reports back.
      expect(screen.getByText(/then click the Outputs tab/)).toBeInTheDocument();
    });

    it('shows the server reason when the callback is not available because of the public URL', async () => {
      const reason =
        'The public Kibana URL http://kb.example.com is not https. CloudFormation only accepts an https callback URL.';
      mockUseProvisioningCallback.mockReturnValue(
        callbackState({ available: false, unavailableReason: reason })
      );
      const user = userEvent.setup();
      renderSetup({ cloud, integrations });

      expect(
        screen.getByTestId('awsIdentityFederationSetup-callbackUnavailableReason')
      ).toHaveTextContent(reason);
      await typeIdentityName(user);
      expect(screen.getByTestId('awsIdentityFederationSetup-launchCloudFormation')).toBeEnabled();
    });

    it('shows no callout and keeps Launch disabled while the server is still checking', async () => {
      mockUseProvisioningCallback.mockReturnValue(
        callbackState({ available: false, isChecking: true })
      );
      const user = userEvent.setup();
      renderSetup({ cloud, integrations });

      expect(
        screen.queryByTestId('awsIdentityFederationSetup-callbackUnavailable')
      ).not.toBeInTheDocument();
      await typeIdentityName(user);
      expect(screen.getByTestId('awsIdentityFederationSetup-launchCloudFormation')).toBeDisabled();
    });

    it('does not show the unavailable callout when the callback is available', () => {
      renderSetup({ cloud, integrations });

      expect(
        screen.queryByTestId('awsIdentityFederationSetup-callbackUnavailable')
      ).not.toBeInTheDocument();
    });

    it('disables the callback when AWS identity federation is off', () => {
      mockUseDisabledIdentityFederationProviders.mockReturnValue(['aws']);
      renderSetup({ cloud, integrations });

      expect(mockUseProvisioningCallback).toHaveBeenCalledWith({
        enabled: false,
        provider: 'aws',
        surface: 'onboarding',
      });
    });

    it('tells the callback which surface the host says it is on, for telemetry', () => {
      renderSetup({ cloud, integrations, telemetrySurface: 'package_policy_editor' });

      expect(mockUseProvisioningCallback).toHaveBeenCalledWith({
        enabled: true,
        provider: 'aws',
        surface: 'package_policy_editor',
      });
    });

    it("counts a manual identity made while the callback was available as the user's choice", async () => {
      const succeed = createCanSucceed();
      const user = userEvent.setup();
      renderSetup({ cloud, integrations });

      await fillRequiredNewIdentityFields(user);
      await user.click(screen.getByTestId('awsIdentityFederationSetup-createButton'));
      succeed();

      expect(mockReportEvent).toHaveBeenCalledWith(MANUAL_CREATE, {
        provider: 'aws',
        surface: 'onboarding',
        reason: 'user_choice',
      });
    });

    it('shows a spinner with a waiting hint while the stack has not called back yet', () => {
      mockUseProvisioningCallback.mockReturnValue(callbackState({ status: 'pending' }));
      renderSetup({ cloud, integrations });

      expect(screen.getByTestId('awsIdentityFederationSetup-callbackPending')).toHaveTextContent(
        'Creating stack'
      );
      expect(screen.getByTestId('awsIdentityFederationSetup-callbackSpinner')).toBeInTheDocument();
      // The stage and a way to stop waiting, nothing else: no hint text and no manual take-over.
      expect(
        screen.queryByTestId('awsIdentityFederationSetup-enterManually')
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('awsIdentityFederationSetup-callbackPending')).toHaveTextContent(
        /^Creating stackCancel$/
      );
      expect(screen.getByTestId('awsIdentityFederationSetup-cancelCallback')).toBeEnabled();
    });

    it('keeps the ARN fields and Create inside a collapsed "Create stack manually" section', () => {
      renderSetup({ cloud, integrations });

      const toggle = screen.getByTestId('awsIdentityFederationSetup-manualEntryToggle');
      expect(toggle).toHaveTextContent('Create stack manually');
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      const section = screen.getByTestId('awsIdentityFederationSetup-manualEntry');
      expect(section).toContainElement(screen.getByTestId('awsIdentityFederationSetup-stackArn'));
      expect(section).toContainElement(screen.getByTestId('awsIdentityFederationSetup-roleArn'));
      expect(section).toContainElement(
        screen.getByTestId('awsIdentityFederationSetup-createButton')
      );
      expect(screen.queryByText('Steps to assume role')).not.toBeInTheDocument();
    });

    it('renders the host actions next to Create inside the manual section', () => {
      renderSetup({
        cloud,
        integrations,
        manualEntryActions: <button data-test-subj="host-deploy">Deploy integrations</button>,
      });

      expect(screen.getByTestId('awsIdentityFederationSetup-manualEntry')).toContainElement(
        screen.getByTestId('host-deploy')
      );
    });

    it('opens the manual section when CloudFormation cannot report back', () => {
      mockUseProvisioningCallback.mockReturnValue(
        callbackState({ available: false, isChecking: false })
      );
      renderSetup({ cloud, integrations });

      expect(screen.getByTestId('awsIdentityFederationSetup-manualEntryToggle')).toHaveAttribute(
        'aria-expanded',
        'true'
      );
    });

    it.each(['expired', 'error'] as const)(
      'opens the manual section once the callback is %s',
      (status) => {
        mockUseProvisioningCallback.mockReturnValue(callbackState({ status }));
        renderSetup({ cloud, integrations });

        expect(screen.getByTestId('awsIdentityFederationSetup-manualEntryToggle')).toHaveAttribute(
          'aria-expanded',
          'true'
        );
      }
    );

    it('tells the host whether the New Identity tab is shown', async () => {
      // With identities to choose from the form opens on the Existing tab.
      mockGetConnectors();
      const onNewIdentityTabChange = jest.fn();
      const user = userEvent.setup();
      renderSetup({ cloud, integrations, onNewIdentityTabChange });

      expect(onNewIdentityTabChange).toHaveBeenLastCalledWith(false);
      await user.click(screen.getByRole('tab', { name: 'New Identity' }));
      expect(onNewIdentityTabChange).toHaveBeenLastCalledWith(true);
    });

    it('says it is creating the identity once the report is being applied', () => {
      mockUseProvisioningCallback.mockReturnValue(callbackState({ status: 'receiving' }));
      renderSetup({ cloud, integrations });

      expect(screen.getByTestId('awsIdentityFederationSetup-callbackPending')).toHaveTextContent(
        /^Creating identity$/
      );
      expect(screen.getByTestId('awsIdentityFederationSetup-callbackSpinner')).toBeInTheDocument();
      // Too late to take over by hand: the identity is already being made.
      expect(
        screen.queryByTestId('awsIdentityFederationSetup-enterManually')
      ).not.toBeInTheDocument();
      expectManualEntryLocked();
      expect(screen.getByTestId('awsIdentityFederationSetup-launchCloudFormation')).toBeDisabled();
    });

    it.each(['idle', 'received', 'expired', 'error'] as const)(
      'shows no spinner when the callback is %s',
      (status) => {
        mockUseProvisioningCallback.mockReturnValue(callbackState({ status }));
        renderSetup({ cloud, integrations });

        expect(
          screen.queryByTestId('awsIdentityFederationSetup-callbackSpinner')
        ).not.toBeInTheDocument();
      }
    );

    it('needs a name before Launch when the stack can report back', async () => {
      const user = userEvent.setup();
      renderSetup({ cloud, integrations });

      expect(screen.getByTestId('awsIdentityFederationSetup-launchCloudFormation')).toBeDisabled();
      await user.type(
        screen.getByTestId('awsIdentityFederationSetup-connectorName'),
        'my-identity'
      );
      expect(screen.getByTestId('awsIdentityFederationSetup-launchCloudFormation')).toBeEnabled();
    });

    it('stays on the New Identity tab with the identity the stack created selected and ready', async () => {
      const clearIacConfirm = jest.fn();
      mockUseCloudConnectorTemplate.mockReturnValue(
        provisionerHookResult(mockLaunchOnClick, {
          iacConfirm: RENDERED_IAC_CONFIRM,
          clearIacConfirm,
        })
      );
      mockUseProvisioningCallback.mockReturnValue(
        callbackState({
          status: 'received',
          created: { id: 'cc-1', name: 'my-identity' },
        })
      );
      renderSetup({ cloud, integrations });

      expect(mockAddSuccess).toHaveBeenCalledWith({
        title: 'Federated identity created successfully',
      });
      expect(onConnectorIdChange).toHaveBeenCalledWith('cc-1', 'my-identity');
      expect(
        screen.queryByTestId('awsIdentityFederationSetup-callbackPending')
      ).not.toBeInTheDocument();
      // The screen does not change: the New tab stays selected and the stack just deployed the
      // current template, so the identity is ready without a check. The template details of the
      // launch belong to that identity now, and a second Launch would only make a duplicate.
      expect(screen.getByRole('tab', { name: 'New Identity' })).toHaveAttribute(
        'aria-selected',
        'true'
      );
      expect(lastReadyValue(onReadyChange)).toBe(true);
      expect(lastIacKeyCheckProps()).toBeUndefined();
      expect(screen.getByTestId('awsIdentityFederationSetup-launchCloudFormation')).toBeDisabled();
      expect(clearIacConfirm).toHaveBeenCalledTimes(1);
    });

    it('leaves an identity picked on the Existing Identity tab alone when the stack reports', async () => {
      const user = userEvent.setup();
      // A project with identities opens on the Existing tab, with one of them chosen.
      mockGetConnectors();
      mockUseProvisioningCallback.mockReturnValue(callbackState({ status: 'pending' }));
      const { rerender } = renderSetup({ cloud, integrations, initialConnectorId: 'connector-1' });
      expect(screen.getByRole('tab', { name: 'Existing Identity' })).toHaveAttribute(
        'aria-selected',
        'true'
      );
      expect(onConnectorIdChange).toHaveBeenLastCalledWith('connector-1', 'AWS Connector 1');

      mockUseProvisioningCallback.mockReturnValue(
        callbackState({ status: 'received', created: { id: 'cc-1', name: 'my-identity' } })
      );
      rerender(setupElement({ cloud, integrations, initialConnectorId: 'connector-1' }));

      expect(mockAddSuccess).toHaveBeenCalledWith({
        title: 'Federated identity created successfully',
      });
      expect(onConnectorIdChange).toHaveBeenLastCalledWith('connector-1', 'AWS Connector 1');
      expect(screen.getByRole('tab', { name: 'Existing Identity' })).toHaveAttribute(
        'aria-selected',
        'true'
      );

      // Back on the New tab, the identity the stack created is the one shown and ready.
      await user.click(screen.getByRole('tab', { name: 'New Identity' }));
      expect(onConnectorIdChange).toHaveBeenLastCalledWith('cc-1', 'my-identity');
      expect(lastReadyValue(onReadyChange)).toBe(true);
    });

    it('offers Cancel while waiting for the stack and retires the record on click', async () => {
      const user = userEvent.setup();
      mockUseProvisioningCallback.mockReturnValue(callbackState({ status: 'pending' }));
      renderSetup({ cloud, integrations });

      await user.click(screen.getByTestId('awsIdentityFederationSetup-cancelCallback'));

      expect(mockCallbackCancel).toHaveBeenCalledTimes(1);
      expect(mockCallbackCancel).toHaveBeenCalledWith('user');
      expect(mockAddDanger).not.toHaveBeenCalled();
    });

    it('says so when the wait could not be cancelled', async () => {
      const user = userEvent.setup();
      mockCallbackCancel.mockResolvedValue('failed');
      mockUseProvisioningCallback.mockReturnValue(callbackState({ status: 'pending' }));
      renderSetup({ cloud, integrations });

      await user.click(screen.getByTestId('awsIdentityFederationSetup-cancelCallback'));

      expect(mockAddDanger).toHaveBeenCalledWith({
        title:
          'Could not stop waiting for CloudFormation. Try again, or wait for the stack to report back.',
      });
    });

    it('does not offer Cancel once the stack has reported and the identity is being created', () => {
      mockUseProvisioningCallback.mockReturnValue(callbackState({ status: 'receiving' }));
      renderSetup({ cloud, integrations });

      expect(
        screen.queryByTestId('awsIdentityFederationSetup-cancelCallback')
      ).not.toBeInTheDocument();
    });

    it('keeps the identity the stack created selected after a round trip through Existing Identity', async () => {
      const user = userEvent.setup();
      mockUseProvisioningCallback.mockReturnValue(
        callbackState({ status: 'received', created: { id: 'cc-1', name: 'my-identity' } })
      );
      renderSetup({ cloud, integrations });
      expect(onConnectorIdChange).toHaveBeenLastCalledWith('cc-1', 'my-identity');

      await user.click(screen.getByRole('tab', { name: 'Existing Identity' }));
      await user.click(screen.getByRole('tab', { name: 'New Identity' }));

      // The tab still shows the created identity and cannot make another, so the selection
      // must not be dropped: a dropped selection would leave both Create and Launch locked
      // with nothing selected.
      expect(onConnectorIdChange).toHaveBeenLastCalledWith('cc-1', 'my-identity');
      expect(lastReadyValue(onReadyChange)).toBe(true);
    });

    it('stays on the New Identity tab when the identity the stack created is the first one', () => {
      // A project with no identities yet: the initial tab was decided on an empty list.
      mockGetConnectors({ data: [] });
      mockUseProvisioningCallback.mockReturnValue(
        callbackState({ status: 'received', created: { id: 'cc-1', name: 'my-identity' } })
      );
      const { rerender } = renderSetup({ cloud, integrations });
      expect(screen.getByRole('tab', { name: 'New Identity' })).toHaveAttribute(
        'aria-selected',
        'true'
      );

      // The list refetched after the creation now has one entry: no reason to move the user.
      mockGetConnectors();
      rerender(setupElement({ cloud, integrations }));

      expect(screen.getByRole('tab', { name: 'New Identity' })).toHaveAttribute(
        'aria-selected',
        'true'
      );
    });

    it('keeps the name of the identity the stack created on screen', async () => {
      const user = userEvent.setup();
      const { rerender } = renderSetup({ cloud, integrations });
      await typeIdentityName(user);

      mockUseProvisioningCallback.mockReturnValue(
        callbackState({ status: 'received', created: { id: 'cc-1', name: 'my-identity' } })
      );
      rerender(setupElement({ cloud, integrations }));

      expect(screen.getByTestId('awsIdentityFederationSetup-connectorName')).toHaveValue(
        'my-identity'
      );
    });

    it('keeps the ARN fields and Create unlocked before Launch', () => {
      renderSetup({ cloud, integrations });

      expectManualEntryUnlocked();
    });

    it('locks the ARN fields and Create while waiting for the stack to report back', () => {
      mockUseProvisioningCallback.mockReturnValue(callbackState({ status: 'pending' }));
      renderSetup({ cloud, integrations });

      expectManualEntryLocked();
      expect(screen.getByTestId('awsIdentityFederationSetup-callbackSpinner')).toBeInTheDocument();
    });

    it.each(['expired', 'error'] as const)(
      'unlocks the ARN fields with a hint once the callback is %s',
      (status) => {
        mockUseProvisioningCallback.mockReturnValue(callbackState({ status }));
        renderSetup({ cloud, integrations });

        expectManualEntryUnlocked();
        expect(
          screen.getByTestId('awsIdentityFederationSetup-callbackGivenUp')
        ).toBeInTheDocument();
        expect(
          screen.queryByTestId('awsIdentityFederationSetup-callbackPending')
        ).not.toBeInTheDocument();
      }
    );

    it('fills the ARN fields with what the stack reported', async () => {
      const user = userEvent.setup();
      mockUseProvisioningCallback.mockReturnValue(
        callbackState({
          status: 'received',
          created: {
            id: 'cc-1',
            name: 'my-identity',
            role_arn: REPORTED_ROLE_ARN,
            stack_arn: VALID_STACK_ARN,
          },
        })
      );
      renderSetup({ cloud, integrations });

      // The form moved to the Existing tab with the identity selected; the New tab shows what
      // the stack reported.
      await user.click(screen.getByRole('tab', { name: 'New Identity' }));
      expect(screen.getByTestId('awsIdentityFederationSetup-roleArn')).toHaveValue(
        REPORTED_ROLE_ARN
      );
      expect(screen.getByTestId('awsIdentityFederationSetup-stackArn')).toHaveValue(
        VALID_STACK_ARN
      );
    });

    it('keeps the reported ARNs read-only after the stack reported, so they cannot be re-created', async () => {
      const user = userEvent.setup();
      mockUseProvisioningCallback.mockReturnValue(
        callbackState({
          status: 'received',
          created: {
            id: 'cc-1',
            name: 'my-identity',
            role_arn: REPORTED_ROLE_ARN,
            stack_arn: VALID_STACK_ARN,
          },
        })
      );
      renderSetup({ cloud, integrations });

      await user.click(screen.getByRole('tab', { name: 'New Identity' }));
      expectManualEntryLocked();
      expect(screen.getByTestId('awsIdentityFederationSetup-roleArn')).toHaveValue(
        REPORTED_ROLE_ARN
      );
      expect(
        screen.queryByTestId('awsIdentityFederationSetup-callbackSpinner')
      ).not.toBeInTheDocument();
    });

    it('clears the shown ARNs when launching again', async () => {
      const user = userEvent.setup();
      mockUseProvisioningCallback.mockReturnValue(
        callbackState({
          status: 'received',
          created: {
            id: 'cc-1',
            name: 'my-identity',
            role_arn: REPORTED_ROLE_ARN,
            stack_arn: VALID_STACK_ARN,
          },
        })
      );
      renderSetup({ cloud, integrations });
      await user.click(screen.getByRole('tab', { name: 'New Identity' }));
      expect(screen.getByTestId('awsIdentityFederationSetup-roleArn')).toHaveValue(
        REPORTED_ROLE_ARN
      );

      await typeIdentityName(user);
      const { getLaunchStackParams } = mockUseCloudConnectorTemplate.mock.lastCall![0];
      await act(async () => {
        await getLaunchStackParams?.(RENDERED_IAC_CONFIRM);
      });

      expect(screen.getByTestId('awsIdentityFederationSetup-roleArn')).toHaveValue('');
      expect(screen.getByTestId('awsIdentityFederationSetup-stackArn')).toHaveValue('');
    });

    it('retires a record the deadline could not before creating the identity by hand', async () => {
      // A failed cancel at the deadline keeps the id, so Create retries the cancel first.
      mockUseProvisioningCallback.mockReturnValue(callbackState({ status: 'expired' }));
      const succeed = createCanSucceed();
      const user = userEvent.setup();
      renderSetup({ cloud, integrations });

      await fillRequiredNewIdentityFields(user);
      await user.click(screen.getByTestId('awsIdentityFederationSetup-createButton'));

      expect(mockCallbackCancel).toHaveBeenCalledTimes(1);
      expect(mockCallbackCancel).toHaveBeenCalledWith('manual_create');
      expect(mockMutate).toHaveBeenCalledWith(expect.objectContaining({ name: 'my-identity' }));
      succeed();
      // The identity was typed in because the wait ended without one.
      expect(mockReportEvent).toHaveBeenCalledWith(MANUAL_CREATE, {
        provider: 'aws',
        surface: 'onboarding',
        reason: 'callback_gave_up',
      });
    });

    it('does not create by hand when the stack reported first', async () => {
      mockUseProvisioningCallback.mockReturnValue(callbackState({ status: 'expired' }));
      mockCallbackCancel.mockResolvedValue('created');
      const user = userEvent.setup();
      renderSetup({ cloud, integrations });

      await fillRequiredNewIdentityFields(user);
      await user.click(screen.getByTestId('awsIdentityFederationSetup-createButton'));

      expect(mockCallbackCancel).toHaveBeenCalledTimes(1);
      expect(mockMutate).not.toHaveBeenCalled();
      // No identity was typed in, so there is nothing to count.
      expect(mockReportEvent).not.toHaveBeenCalled();
    });

    it('does not create by hand when the record could not be retired', async () => {
      mockUseProvisioningCallback.mockReturnValue(callbackState({ status: 'expired' }));
      mockCallbackCancel.mockResolvedValue('failed');
      const user = userEvent.setup();
      renderSetup({ cloud, integrations });

      await fillRequiredNewIdentityFields(user);
      await user.click(screen.getByTestId('awsIdentityFederationSetup-createButton'));

      expect(mockMutate).not.toHaveBeenCalled();
      expect(mockAddDanger).toHaveBeenCalledWith({
        title:
          'Could not stop waiting for CloudFormation. Try again, or wait for the stack to report back.',
      });
    });

    it('locks the name and Launch while waiting: the record already holds the name', () => {
      mockUseProvisioningCallback.mockReturnValue(callbackState({ status: 'pending' }));
      mockUseCloudConnectorTemplate.mockReturnValue(
        provisionerHookResult(mockLaunchOnClick, {
          iacConfirm: RENDERED_IAC_CONFIRM,
          hasLaunched: true,
        })
      );
      renderSetup({ cloud, integrations });

      expect(screen.getByTestId('awsIdentityFederationSetup-connectorName')).toBeDisabled();
      expect(screen.getByTestId('awsIdentityFederationSetup-launchCloudFormation')).toBeDisabled();
      expect(screen.getByTestId('awsIdentityFederationSetup-callbackSpinner')).toBeInTheDocument();
    });

    it('keeps the name editable before Launch and once the callback gave up', () => {
      mockUseProvisioningCallback.mockReturnValue(callbackState({ status: 'idle' }));
      const { rerender } = renderSetup({ cloud, integrations });
      expect(screen.getByTestId('awsIdentityFederationSetup-connectorName')).toBeEnabled();

      mockUseProvisioningCallback.mockReturnValue(callbackState({ status: 'expired' }));
      rerender(setupElement({ cloud, integrations }));
      expect(screen.getByTestId('awsIdentityFederationSetup-connectorName')).toBeEnabled();
    });

    it('shows the spinner while waiting on a static launch with the provisioner off', () => {
      mockUseIacProvisioner.mockReturnValue({ isIacProvisionerEnabled: false });
      mockUseProvisioningCallback.mockReturnValue(callbackState({ status: 'pending' }));
      mockUseCloudConnectorTemplate.mockReturnValue({
        ...staticTemplateHookResult,
        hasLaunched: true,
      });
      renderSetup({ cloud });

      expect(screen.getByTestId('awsIdentityFederationSetup-callbackSpinner')).toBeInTheDocument();
    });

    it.each(['expired', 'error'] as const)(
      'lets the user launch again, without a spinner, when the callback is %s',
      async (status) => {
        mockUseProvisioningCallback.mockReturnValue(callbackState({ status }));
        const user = userEvent.setup();
        renderSetup({ cloud, integrations });

        expect(
          screen.queryByTestId('awsIdentityFederationSetup-callbackSpinner')
        ).not.toBeInTheDocument();
        await typeIdentityName(user);
        expect(screen.getByTestId('awsIdentityFederationSetup-launchCloudFormation')).toBeEnabled();
      }
    );

    it('keeps waiting after a static-template fallback', () => {
      mockUseProvisioningCallback.mockReturnValue(callbackState({ status: 'pending' }));
      mockUseCloudConnectorTemplate.mockReturnValue(
        provisionerHookResult(mockLaunchOnClick, {
          iacConfirm: { iac_key: null, iac_blueprint_id: null, iac_blueprint_version: null },
          hasLaunched: true,
        })
      );
      renderSetup({ cloud, integrations });

      expect(mockCallbackCancel).not.toHaveBeenCalled();
    });

    it('retires the record when the launch failed', () => {
      mockUseProvisioningCallback.mockReturnValue(callbackState({ status: 'pending' }));
      mockUseCloudConnectorTemplate.mockReturnValue(
        provisionerHookResult(mockLaunchOnClick, { templateGenerationError: 'boom' })
      );
      renderSetup({ cloud, integrations });

      expect(mockCallbackCancel).toHaveBeenCalledWith('template_error');
    });

    it('keeps waiting on a rendered launch', () => {
      mockUseProvisioningCallback.mockReturnValue(callbackState({ status: 'pending' }));
      mockUseCloudConnectorTemplate.mockReturnValue(
        provisionerHookResult(mockLaunchOnClick, {
          iacConfirm: RENDERED_IAC_CONFIRM,
          hasLaunched: true,
        })
      );
      renderSetup({ cloud, integrations });

      expect(mockCallbackCancel).not.toHaveBeenCalled();
    });
  });

  // The host remounts the setup when the inputs change, so it holds the last launch that has not
  // made an identity yet (a cancelled or expired wait) and hands it back.
  // The host remounts the setup when the enabled inputs change; what the user typed on New
  // Identity, and the tab they were on, must outlive that.
  describe('New Identity draft held by the host', () => {
    const draft = {
      connectorName: 'typed-identity',
      roleArn: NEW_ROLE_ARN,
      stackArn: VALID_STACK_ARN,
      tabId: 'new-connection',
    };

    it('reports the name, ARNs and tab as the user types', async () => {
      const user = userEvent.setup();
      const onNewIdentityDraftChange = jest.fn();
      mockGetConnectors({ data: [] });
      renderSetup({ cloud, integrations, onNewIdentityDraftChange });

      await user.type(
        screen.getByTestId('awsIdentityFederationSetup-connectorName'),
        'typed-identity'
      );
      await user.type(screen.getByTestId('awsIdentityFederationSetup-roleArn'), NEW_ROLE_ARN);
      await user.type(screen.getByTestId('awsIdentityFederationSetup-stackArn'), VALID_STACK_ARN);

      expect(onNewIdentityDraftChange).toHaveBeenLastCalledWith(draft);
    });

    it('restores the name, ARNs and New Identity tab after a remount, even when identities exist', () => {
      renderSetup({ cloud, integrations, newIdentityDraft: draft });

      expect(screen.getByRole('tab', { name: 'New Identity' })).toHaveAttribute(
        'aria-selected',
        'true'
      );
      expect(screen.getByTestId('awsIdentityFederationSetup-connectorName')).toHaveValue(
        'typed-identity'
      );
      expect(screen.getByTestId('awsIdentityFederationSetup-roleArn')).toHaveValue(NEW_ROLE_ARN);
      expect(screen.getByTestId('awsIdentityFederationSetup-stackArn')).toHaveValue(
        VALID_STACK_ARN
      );
    });

    it('restores Existing Identity when the user was on it', async () => {
      renderSetup({
        cloud,
        integrations,
        newIdentityDraft: { ...draft, tabId: 'existing-connection' },
      });

      await waitFor(() =>
        expect(screen.getByRole('tab', { name: 'Existing Identity' })).toHaveAttribute(
          'aria-selected',
          'true'
        )
      );
    });

    // The draft is newer than the launch: a name edited after Launch is the one kept.
    it('prefers the drafted name over the name typed at launch', () => {
      renderSetup({
        cloud,
        integrations,
        newIdentityDraft: { ...draft, connectorName: 'renamed-after-launch' },
        newIdentityLaunch: {
          integrationsKey: JSON.stringify(integrations),
          iac: RENDERED_IAC_CONFIRM,
          connectorName: 'launched-identity',
        },
      });

      expect(screen.getByTestId('awsIdentityFederationSetup-connectorName')).toHaveValue(
        'renamed-after-launch'
      );
    });

    // After the stack created the identity it is on the policy; its check runs on Existing
    // Identity, and the reported ARNs must not reopen New Identity unlocked for a second Create.
    it('does not restore the draft once an identity is selected, and opens Existing Identity', async () => {
      renderSetup({
        cloud,
        integrations,
        initialConnectorId: 'connector-1',
        newIdentityDraft: draft,
      });

      await waitFor(() =>
        expect(screen.getByRole('tab', { name: 'Existing Identity' })).toHaveAttribute(
          'aria-selected',
          'true'
        )
      );
      expect(lastIacKeyCheckProps()?.cloudConnectorId).toBe('connector-1');
    });

    it('ignores the draft on the edit page, which always opens on the saved identity', async () => {
      renderSetup({
        cloud,
        integrations,
        isEditPage: true,
        initialConnectorId: 'connector-1',
        newIdentityDraft: draft,
      });

      await waitFor(() =>
        expect(screen.getByRole('tab', { name: 'Existing Identity' })).toHaveAttribute(
          'aria-selected',
          'true'
        )
      );
    });
  });

  describe('a launch that has not created an identity (New Identity tab)', () => {
    const otherIntegrations: RenderIacTemplateIntegration[] = [
      { name: 'aws', policyTemplates: [{ name: 'cloudtrail', enabledInputs: ['aws-s3'] }] },
    ];
    const launchFor = (launchedIntegrations: RenderIacTemplateIntegration[]) => ({
      integrationsKey: JSON.stringify(launchedIntegrations),
      iac: RENDERED_IAC_CONFIRM,
      connectorName: 'launched-identity',
    });

    beforeEach(() => {
      mockUseIacProvisioner.mockReturnValue({ isIacProvisionerEnabled: true });
      mockUseCloudConnectorTemplate.mockReturnValue(provisionerHookResult(mockLaunchOnClick));
      mockUseProvisioningCallback.mockReturnValue({
        available: true,
        isChecking: false,
        status: 'idle',
        created: undefined,
        start: mockCallbackStart,
        cancel: mockCallbackCancel,
      });
    });

    it('reports a successful render as the launch, with its inputs, template and name', async () => {
      const onNewIdentityLaunchChange = jest.fn();
      mockGetConnectors({ data: [] });
      mockUseCloudConnectorTemplate.mockReturnValue(
        provisionerHookResult(mockLaunchOnClick, { iacConfirm: RENDERED_IAC_CONFIRM })
      );
      renderSetup({ cloud, integrations, onNewIdentityLaunchChange });

      await waitFor(() =>
        expect(onNewIdentityLaunchChange).toHaveBeenCalledWith({
          integrationsKey: JSON.stringify(integrations),
          iac: RENDERED_IAC_CONFIRM,
          connectorName: '',
        })
      );
    });

    it('shows the update callout and blocks Create while the inputs differ from the launch', async () => {
      const user = userEvent.setup();
      mockGetConnectors({ data: [] });
      renderSetup({ cloud, integrations, newIdentityLaunch: launchFor(otherIntegrations) });

      const callout = await screen.findByTestId('cloudConnectorIacCheckCallout');
      expect(callout).toHaveTextContent('CloudFormation stack update required');
      expect(screen.queryByTestId('cloudConnectorIacCheckUpdateStackButton')).toBeNull();
      // No stack ARN hint: on New Identity the way out is Launch, not the identity's details.
      expect(callout).not.toHaveTextContent('stack ARN for this identity');

      await user.type(screen.getByTestId('awsIdentityFederationSetup-roleArn'), NEW_ROLE_ARN);
      expect(screen.getByTestId('awsIdentityFederationSetup-createButton')).toBeDisabled();
      expect(screen.getByTestId('awsIdentityFederationSetup-launchCloudFormation')).toBeEnabled();
    });

    it("shows no callout when the inputs match the launch again, and Create stores the launch's template", async () => {
      const user = userEvent.setup();
      mockGetConnectors({ data: [] });
      renderSetup({ cloud, integrations, newIdentityLaunch: launchFor(integrations) });

      expect(screen.queryByTestId('cloudConnectorIacCheckCallout')).toBeNull();
      await user.type(screen.getByTestId('awsIdentityFederationSetup-roleArn'), NEW_ROLE_ARN);
      await user.click(screen.getByTestId('awsIdentityFederationSetup-createButton'));

      expect(mockMutate).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'launched-identity', ...RENDERED_IAC_CONFIRM })
      );
    });

    it('opens on New Identity with the name typed at launch, even when identities exist', () => {
      renderSetup({ cloud, integrations, newIdentityLaunch: launchFor(otherIntegrations) });

      expect(screen.getByRole('tab', { name: 'New Identity' })).toHaveAttribute(
        'aria-selected',
        'true'
      );
      expect(screen.getByTestId('awsIdentityFederationSetup-connectorName')).toHaveValue(
        'launched-identity'
      );
    });

    it('opens on Existing Identity when an identity is selected, whatever launch is held', async () => {
      renderSetup({
        cloud,
        integrations,
        initialConnectorId: 'connector-1',
        newIdentityLaunch: launchFor(otherIntegrations),
      });

      await waitFor(() =>
        expect(screen.getByRole('tab', { name: 'Existing Identity' })).toHaveAttribute(
          'aria-selected',
          'true'
        )
      );
      expect(lastIacKeyCheckProps()?.cloudConnectorId).toBe('connector-1');
    });

    // The static package template is not rendered for an input set, so no input change can make
    // it out of date.
    it('clears the launch when Launch falls back to the static template', async () => {
      const onNewIdentityLaunchChange = jest.fn();
      mockGetConnectors({ data: [] });
      mockUseCloudConnectorTemplate.mockReturnValue(
        provisionerHookResult(mockLaunchOnClick, {
          iacConfirm: { iac_key: null, iac_blueprint_id: null, iac_blueprint_version: null },
        })
      );
      renderSetup({
        cloud,
        integrations,
        newIdentityLaunch: launchFor(otherIntegrations),
        onNewIdentityLaunchChange,
      });

      await waitFor(() => expect(onNewIdentityLaunchChange).toHaveBeenLastCalledWith(undefined));
    });

    it('clears the launch once Create makes the identity', async () => {
      const onNewIdentityLaunchChange = jest.fn();
      let onSuccess: ((connector: { id: string; name: string }) => void) | undefined;
      mockUseCreateCloudConnector.mockImplementation((cb) => {
        onSuccess = cb as typeof onSuccess;
        return { mutate: mockMutate, isLoading: false } as unknown as ReturnType<
          typeof useCreateCloudConnector
        >;
      });
      mockGetConnectors({ data: [] });
      renderSetup({
        cloud,
        integrations,
        newIdentityLaunch: launchFor(integrations),
        onNewIdentityLaunchChange,
      });

      act(() => {
        onSuccess?.({ id: 'new-connector', name: 'launched-identity' });
      });

      expect(onNewIdentityLaunchChange).toHaveBeenLastCalledWith(undefined);
    });

    it('clears the launch once the stack reports and the identity is created', async () => {
      const onNewIdentityLaunchChange = jest.fn();
      mockGetConnectors({ data: [] });
      mockUseProvisioningCallback.mockReturnValue({
        available: true,
        isChecking: false,
        status: 'received',
        created: {
          id: 'reported',
          name: 'launched-identity',
          role_arn: REPORTED_ROLE_ARN,
          stack_arn: VALID_STACK_ARN,
        },
        start: mockCallbackStart,
        cancel: mockCallbackCancel,
      });
      renderSetup({
        cloud,
        integrations,
        newIdentityLaunch: launchFor(integrations),
        onNewIdentityLaunchChange,
      });

      await waitFor(() => expect(onNewIdentityLaunchChange).toHaveBeenLastCalledWith(undefined));
    });
  });

  describe('Existing Identity tab with integrations', () => {
    beforeEach(() => {
      mockUseIacProvisioner.mockReturnValue({ isIacProvisionerEnabled: true });
    });

    it('lets IacKeyCheck write the rendered key itself when no template-recorded callback is given', () => {
      renderSetup({ cloud, integrations, initialConnectorId: 'connector-1' });

      const props = lastIacKeyCheckProps();
      expect(props).not.toHaveProperty('writeOnRender');
      expect(props).not.toHaveProperty('onTemplateRecorded');
    });

    it('turns off the click-time write and forwards the template details when onIacTemplateRecorded is given', () => {
      // The onboarding stores the key after Deploy succeeds, so a launch the user never applies
      // leaves the connector untouched.
      const onIacTemplateRecorded = jest.fn();
      renderSetup({
        cloud,
        integrations,
        initialConnectorId: 'connector-1',
        onIacTemplateRecorded,
      });

      const props = lastIacKeyCheckProps();
      expect(props?.writeOnRender).toBe(false);
      expect(props?.onTemplateRecorded).toBe(onIacTemplateRecorded);
    });

    it('tells the check when the host saves whatever it says, and not otherwise', () => {
      const { rerender } = renderSetup({
        cloud,
        integrations,
        initialConnectorId: 'connector-1',
        isIacUpdateOptional: true,
      });
      expect(lastIacKeyCheckProps()?.isUpdateOptional).toBe(true);

      rerender(setupElement({ cloud, integrations, initialConnectorId: 'connector-1' }));
      expect(lastIacKeyCheckProps()?.isUpdateOptional).toBe(false);
    });

    it('becomes ready once the check reports the launch, while its verdict is still key_mismatch', async () => {
      // IacKeyCheck reports validity, not the raw verdict: after the user launches the update it
      // reports true even though the deployed template has not been re-checked ("let them finish").
      const onIacTemplateRecorded = jest.fn();
      renderSetup({
        cloud,
        integrations,
        initialConnectorId: 'connector-1',
        onIacTemplateRecorded,
      });
      await waitFor(() => expect(onReadyChange).toHaveBeenCalled());

      act(() => {
        lastIacKeyCheckProps()?.onValidityChange?.(false);
      });
      expect(lastReadyValue(onReadyChange)).toBe(false);

      // The launch: the check hands the template details to the host and lifts its block.
      act(() => {
        lastIacKeyCheckProps()?.onTemplateRecorded?.(
          {
            iac_key: 'sha256:new',
            iac_blueprint_id: 'federated-identity',
            iac_blueprint_version: '1.0.0',
          },
          { cloudConnectorId: 'connector-1', integrations }
        );
        lastIacKeyCheckProps()?.onValidityChange?.(true);
      });

      expect(onIacTemplateRecorded).toHaveBeenCalledWith(
        {
          iac_key: 'sha256:new',
          iac_blueprint_id: 'federated-identity',
          iac_blueprint_version: '1.0.0',
        },
        { cloudConnectorId: 'connector-1', integrations }
      );
      expect(lastReadyValue(onReadyChange)).toBe(true);
    });

    it('starts not ready while the check is pending and follows the verdicts it reports', async () => {
      // Readiness starts pessimistic exactly when a check will run, so Deploy/Save cannot be
      // pressed during the verify round-trip.
      renderSetup({ cloud, integrations, initialConnectorId: 'connector-1' });
      await waitFor(() => expect(onReadyChange).toHaveBeenCalled());
      expect(onReadyChange).not.toHaveBeenCalledWith(true);
      expect(lastReadyValue(onReadyChange)).toBe(false);

      act(() => {
        lastIacKeyCheckProps()?.onValidityChange?.(true);
      });
      expect(lastReadyValue(onReadyChange)).toBe(true);

      act(() => {
        lastIacKeyCheckProps()?.onValidityChange?.(false);
      });
      expect(lastReadyValue(onReadyChange)).toBe(false);
    });

    it('starts ready when integrations are given but the provisioner is off (no check runs)', () => {
      mockUseIacProvisioner.mockReturnValue({ isIacProvisionerEnabled: false });

      renderSetup({ cloud, integrations, initialConnectorId: 'connector-1' });

      expect(onReadyChange).toHaveBeenCalledWith(true);
    });

    it('starts ready when the provisioner is on but there are no integrations (no check runs)', () => {
      renderSetup({ cloud, initialConnectorId: 'connector-1' });

      expect(onReadyChange).toHaveBeenCalledWith(true);
    });

    it('goes back to not ready when a different connector is selected, until its own check reports', async () => {
      const user = userEvent.setup();
      renderSetup({ cloud, integrations, initialConnectorId: 'connector-1' });
      await waitFor(() => expect(onReadyChange).toHaveBeenCalled());

      act(() => {
        lastIacKeyCheckProps()?.onValidityChange?.(true);
      });
      expect(lastReadyValue(onReadyChange)).toBe(true);

      await user.click(screen.getByTestId(AWS_CLOUD_CONNECTOR_SUPER_SELECT_TEST_SUBJ));
      await user.click(await screen.findByText('AWS Connector 2'));

      await waitFor(() => {
        expect(lastIacKeyCheckProps()?.cloudConnectorId).toBe('connector-2');
      });
      // connector-1's verdict says nothing about connector-2: not ready until its check reports,
      // rather than re-enabling Deploy for the round-trip.
      expect(lastReadyValue(onReadyChange)).toBe(false);

      act(() => {
        lastIacKeyCheckProps()?.onValidityChange?.(true);
      });
      expect(lastReadyValue(onReadyChange)).toBe(true);
    });

    it('goes back to not ready when the integration set changes, until the new check reports', async () => {
      const widerIntegrations: RenderIacTemplateIntegration[] = [
        ...integrations,
        { name: 'aws', policyTemplates: [{ name: 'guardduty', enabledInputs: ['httpjson'] }] },
      ];
      const { rerender } = renderSetup({ cloud, integrations, initialConnectorId: 'connector-1' });
      await waitFor(() => expect(onReadyChange).toHaveBeenCalled());

      act(() => {
        lastIacKeyCheckProps()?.onValidityChange?.(true);
      });
      expect(lastReadyValue(onReadyChange)).toBe(true);

      // The onboarding does not remount this component when the user widens the selection; the
      // previous set's verdict must not keep Deploy enabled while the remounted check is pending.
      rerender(
        <I18nProvider>
          <QueryClientProvider client={queryClient}>
            <AwsIdentityFederationSetup
              onReadyChange={onReadyChange}
              onConnectorIdChange={onConnectorIdChange}
              cloud={cloud}
              integrations={widerIntegrations}
              initialConnectorId="connector-1"
            />
          </QueryClientProvider>
        </I18nProvider>
      );
      await waitFor(() => {
        expect(lastIacKeyCheckProps()?.integrations).toBe(widerIntegrations);
      });
      expect(lastReadyValue(onReadyChange)).toBe(false);

      act(() => {
        lastIacKeyCheckProps()?.onValidityChange?.(true);
      });
      expect(lastReadyValue(onReadyChange)).toBe(true);
    });

    it('remounts IacKeyCheck when the integration set changes, so its verdict and launched state start fresh', async () => {
      // A set widened after Launch must block again; the remount also re-runs the check.
      let mounts = 0;
      mockIacKeyCheck.mockImplementation(() => {
        React.useEffect(() => {
          mounts += 1;
        }, []);
        return <div data-test-subj="mockIacKeyCheck" />;
      });
      const { rerender } = renderSetup({ cloud, integrations, initialConnectorId: 'connector-1' });
      await waitFor(() => expect(mounts).toBe(1));

      // Same content, new array identity: no remount.
      rerender(
        <I18nProvider>
          <QueryClientProvider client={queryClient}>
            <AwsIdentityFederationSetup
              onReadyChange={onReadyChange}
              onConnectorIdChange={onConnectorIdChange}
              cloud={cloud}
              integrations={JSON.parse(JSON.stringify(integrations))}
              initialConnectorId="connector-1"
            />
          </QueryClientProvider>
        </I18nProvider>
      );
      expect(mounts).toBe(1);

      // A wider set: remount.
      rerender(
        <I18nProvider>
          <QueryClientProvider client={queryClient}>
            <AwsIdentityFederationSetup
              onReadyChange={onReadyChange}
              onConnectorIdChange={onConnectorIdChange}
              cloud={cloud}
              integrations={[
                ...integrations,
                {
                  name: 'aws',
                  policyTemplates: [{ name: 'guardduty', enabledInputs: ['httpjson'] }],
                },
              ]}
              initialConnectorId="connector-1"
            />
          </QueryClientProvider>
        </I18nProvider>
      );
      await waitFor(() => expect(mounts).toBe(2));
    });

    it('keeps blocking when the newly selected connector reports invalid as soon as it mounts', async () => {
      // A connector whose verdict is already cached reports in its mount effect, which runs
      // before any parent effect: the parent's reset must not overwrite that fresh verdict.
      mockIacKeyCheck.mockImplementation(({ cloudConnectorId, onValidityChange }) => {
        React.useEffect(() => {
          onValidityChange?.(false);
        }, [cloudConnectorId, onValidityChange]);
        return <div data-test-subj="mockIacKeyCheck" />;
      });
      const user = userEvent.setup();
      renderSetup({ cloud, integrations, initialConnectorId: 'connector-1' });
      await waitFor(() => expect(lastReadyValue(onReadyChange)).toBe(false));

      await user.click(screen.getByTestId(AWS_CLOUD_CONNECTOR_SUPER_SELECT_TEST_SUBJ));
      await user.click(await screen.findByText('AWS Connector 2'));

      await waitFor(() => {
        expect(lastIacKeyCheckProps()?.cloudConnectorId).toBe('connector-2');
      });
      expect(lastReadyValue(onReadyChange)).toBe(false);
    });
  });

  it('marks the Existing Identity content as the shared setup', async () => {
    renderSetup({ cloud, integrations, isEditPage: true, initialConnectorId: 'connector-1' });

    expect(
      await screen.findByTestId('awsIdentityFederationSetup-existingIdentity')
    ).toBeInTheDocument();
  });

  it('passes its telemetry surface to the coverage check', async () => {
    mockUseIacProvisioner.mockReturnValue({ isIacProvisionerEnabled: true });
    renderSetup({
      cloud,
      integrations,
      isEditPage: true,
      initialConnectorId: 'connector-1',
      telemetrySurface: 'package_policy_editor',
    });

    await waitFor(() =>
      expect(lastIacKeyCheckProps()?.telemetrySurface).toBe('package_policy_editor')
    );
  });

  describe('onCallbackWaitingChange', () => {
    const callbackWith = (status: 'idle' | 'pending' | 'receiving' | 'received') =>
      mockUseProvisioningCallback.mockReturnValue({
        available: true,
        isChecking: false,
        status,
        created: undefined,
        start: mockCallbackStart,
        cancel: mockCallbackCancel,
      });

    it.each([
      ['idle', false],
      ['pending', true],
      ['receiving', true],
      ['received', false],
    ] as const)('reports %s as waiting=%s', async (status, waiting) => {
      callbackWith(status);
      const onCallbackWaitingChange = jest.fn();

      renderSetup({ cloud, integrations, onCallbackWaitingChange });

      await waitFor(() => expect(onCallbackWaitingChange).toHaveBeenLastCalledWith(waiting));
    });

    it('keeps the wait, and the lock, when Cancel fails because the record is still live', async () => {
      callbackWith('pending');
      mockCallbackCancel.mockResolvedValue('failed');
      const user = userEvent.setup();
      const onCallbackWaitingChange = jest.fn();

      renderSetup({ cloud, integrations, onCallbackWaitingChange });
      await waitFor(() => expect(onCallbackWaitingChange).toHaveBeenLastCalledWith(true));
      await user.click(screen.getByRole('tab', { name: 'New Identity' }));
      await user.click(screen.getByTestId('awsIdentityFederationSetup-cancelCallback'));

      await waitFor(() => expect(mockCallbackCancel).toHaveBeenCalled());
      expect(onCallbackWaitingChange).toHaveBeenLastCalledWith(true);
      expect(onCallbackWaitingChange).not.toHaveBeenCalledWith(false);
    });

    it('reports the wait over when it unmounts while waiting', async () => {
      callbackWith('pending');
      const onCallbackWaitingChange = jest.fn();

      const { unmount } = renderSetup({ cloud, integrations, onCallbackWaitingChange });
      await waitFor(() => expect(onCallbackWaitingChange).toHaveBeenLastCalledWith(true));
      unmount();

      expect(onCallbackWaitingChange).toHaveBeenLastCalledWith(false);
    });

    it("reports the check's wait on a launched stack update the same way", async () => {
      // The Existing Identity check waits for the updated stack to report; its template grants
      // the inputs enabled at launch, so the host locks them as it does for a new stack.
      mockUseIacProvisioner.mockReturnValue({ isIacProvisionerEnabled: true });
      callbackWith('idle');
      const onCallbackWaitingChange = jest.fn();

      renderSetup({
        cloud,
        integrations,
        initialConnectorId: 'connector-1',
        onCallbackWaitingChange,
      });
      await waitFor(() => expect(onCallbackWaitingChange).toHaveBeenLastCalledWith(false));

      act(() => {
        lastIacKeyCheckProps()?.onWaitingChange?.(true);
      });
      expect(onCallbackWaitingChange).toHaveBeenLastCalledWith(true);

      act(() => {
        lastIacKeyCheckProps()?.onWaitingChange?.(false);
      });
      expect(onCallbackWaitingChange).toHaveBeenLastCalledWith(false);
    });
  });

  describe('edit page', () => {
    beforeEach(() => {
      mockUseIacProvisioner.mockReturnValue({ isIacProvisionerEnabled: true });
    });

    it('blocks on the check for the saved identity, as on create', async () => {
      renderSetup({ cloud, integrations, isEditPage: true, initialConnectorId: 'connector-1' });
      await waitFor(() => expect(onReadyChange).toHaveBeenCalled());

      act(() => {
        lastIacKeyCheckProps()?.onValidityChange?.(false);
      });
      expect(lastReadyValue(onReadyChange)).toBe(false);

      act(() => {
        lastIacKeyCheckProps()?.onValidityChange?.(true);
      });
      expect(lastReadyValue(onReadyChange)).toBe(true);
    });

    // The host blocks Save with no input enabled, so a stack update offered here could never be
    // saved; launching it would narrow the stack under the policy's saved inputs.
    it('runs no check, and offers no update, when every input of the edited policy is off', async () => {
      renderSetup({
        cloud,
        integrations: [],
        isEditPage: true,
        initialConnectorId: 'connector-1',
      });

      await waitFor(() => expect(onReadyChange).toHaveBeenCalled());
      expect(mockIacKeyCheck).not.toHaveBeenCalled();
      expect(screen.queryByTestId('mockIacKeyCheck')).not.toBeInTheDocument();
    });

    it('marks the Existing Identity tab with the check verdict', async () => {
      renderSetup({
        cloud,
        integrations,
        isEditPage: true,
        initialConnectorId: 'connector-1',
      });
      const existingIdentity = await screen.findByTestId(
        'awsIdentityFederationSetup-existingIdentity'
      );

      await waitFor(() => expect(lastIacKeyCheckProps()).toBeDefined());
      expect(existingIdentity).toHaveAttribute('data-iac-check-verdict', 'pending');

      act(() => {
        lastIacKeyCheckProps()?.onValidityChange?.(false);
      });
      expect(existingIdentity).toHaveAttribute('data-iac-check-verdict', 'invalid');

      act(() => {
        lastIacKeyCheckProps()?.onValidityChange?.(true);
      });
      expect(existingIdentity).toHaveAttribute('data-iac-check-verdict', 'valid');
    });
  });
});
