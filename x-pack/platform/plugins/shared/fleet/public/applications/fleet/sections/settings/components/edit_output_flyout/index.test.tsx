/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, waitFor, within } from '@testing-library/react';

import { coreMock } from '@kbn/core/public/mocks';

import type { Output } from '../../../../types';
import { createFleetTestRendererMock } from '../../../../../../mock';
import { useFleetStatus } from '../../../../../../hooks/use_fleet_status';
import { ExperimentalFeaturesService } from '../../../../../../services';
import {
  useStartServices,
  useKafkaAuthMethods,
  useOtlpOutputEnabled,
  sendPutOutput,
  sendPostOutput,
  licenseService,
} from '../../../../hooks';

import { EditOutputFlyout } from '.';

// mock yaml code editor
jest.mock('@kbn/code-editor', () => ({
  CodeEditor: () => <>CODE EDITOR</>,
}));

jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  EuiIconTip: () => '',
  useGeneratedHtmlId: () => 'mocked-id',
}));

jest.mock('../../../../../../hooks/use_fleet_status', () => ({
  FleetStatusProvider: (props: any) => {
    return props.children;
  },
  useFleetStatus: jest.fn(),
}));

jest.mock('../../../../hooks', () => {
  return {
    ...jest.requireActual('../../../../hooks'),
    useBreadcrumbs: jest.fn(),
    useStartServices: jest.fn(),
    useKafkaAuthMethods: jest.fn(),
    useOtlpOutputEnabled: jest.fn(),
    sendPutOutput: jest.fn(),
    sendPostOutput: jest.fn(),
  };
});

jest.mock('./output_health', () => ({
  OutputHealth: () => <div data-test-subj="outputHealthMock" />,
}));

jest.mock('./confirm_update', () => ({
  confirmUpdate: () => jest.fn().mockResolvedValue(true),
}));

const mockSendPutOutput = sendPutOutput as jest.MockedFunction<typeof sendPutOutput>;
const mockUseStartServices = useStartServices as jest.Mock;
const mockUseKafkaAuthMethods = useKafkaAuthMethods as jest.Mock;
const mockUseOtlpOutputEnabled = useOtlpOutputEnabled as jest.Mock;
const mockSendPostOutput = sendPostOutput as jest.MockedFunction<typeof sendPostOutput>;

const mockedUseFleetStatus = useFleetStatus as jest.MockedFunction<typeof useFleetStatus>;

function renderFlyout(
  output?: Output,
  defaultOutput?: Output,
  { allowOtlpManagedEndpoint = false }: { allowOtlpManagedEndpoint?: boolean } = {}
) {
  const renderer = createFleetTestRendererMock();
  if (allowOtlpManagedEndpoint) {
    // the configuration of the test renderer has no `internal` section
    renderer.config.internal = {
      ...renderer.config.internal,
      allowOtlpManagedEndpoint,
    } as typeof renderer.config.internal;
  }

  const utils = renderer.render(
    <EditOutputFlyout
      proxies={[]}
      output={output}
      defaultOutput={defaultOutput}
      onClose={() => {}}
    />
  );

  return { utils };
}

// Fleet blocks the managed OTLP endpoint in OTLP outputs until it issues scoped keys for it
// (elastic/ingest-dev#10857). These tests keep covering the behavior of the managed endpoint with
// the block turned off, so that the coverage is there when the block is removed.
const renderFlyoutAllowingManagedOtlp = (output?: Output) =>
  renderFlyout(output, undefined, { allowOtlpManagedEndpoint: true });

const sslInputsLabels = [
  'Client SSL certificate key',
  'Client SSL certificate',
  'Server SSL certificate authorities',
];

const kafkaInputsLabels = [
  'Partitioning strategy',
  'Number of events',
  'Default topic',
  'Key',
  'Value',
  'Broker timeout',
  'Broker reachability timeout',
  'ACK Reliability',
  'Key (optional)',
];

// leave out 'Authentication', is now present in all the outputs
const kafkaSectionsLabels = ['Partitioning', 'Topics', 'Headers', 'Compression', 'Broker settings'];

const remoteEsOutputLabels = ['Hosts', 'Service token'];

jest.setTimeout(30_000);

describe('EditOutputFlyout', () => {
  const fleetDocLinks = coreMock.createStart().docLinks.links.fleet;

  const mockStartServices = (isServerlessEnabled?: boolean, managedOtlpUrl?: string) => {
    mockUseStartServices.mockReturnValue({
      notifications: {
        toasts: {
          addError: jest.fn(),
        },
      },
      docLinks: {
        links: {
          fleet: fleetDocLinks,
          logstash: {},
          kibana: {},
          observability: {},
        },
      },
      cloud: {
        isServerlessEnabled,
        ...(managedOtlpUrl ? { managedOtlp: { url: managedOtlpUrl } } : {}),
      },
    });
  };

  beforeEach(() => {
    mockStartServices(false);
    jest.clearAllMocks();
    // the optional authentication methods of the Kafka output are off by default
    mockUseKafkaAuthMethods.mockReturnValue({ isOAuth2Enabled: false, isKerberosEnabled: false });
    mockUseOtlpOutputEnabled.mockReturnValue(false);
    jest.spyOn(licenseService, 'isEnterprise').mockClear();

    mockedUseFleetStatus.mockReturnValue({} as any);
  });

  it('should render the flyout if there is not output provided', async () => {
    renderFlyout();
  });

  it('should update the Advanced YAML configuration link when switching output types', () => {
    mockUseOtlpOutputEnabled.mockReturnValue(true);
    const { utils } = renderFlyout();
    const typeSelect = utils.getByTestId('settingsOutputsFlyout.typeInput');
    const linkName = /^Advanced YAML configuration/;

    expect(utils.getByRole('link', { name: linkName })).toHaveAttribute(
      'href',
      fleetDocLinks.esSettings
    );

    const selectedTypes = ['logstash', 'kafka', 'remote_elasticsearch', 'otlp', 'elasticsearch'];
    const hrefs = selectedTypes.map((type) => {
      fireEvent.change(typeSelect, { target: { value: type } });
      return utils.queryByRole('link', { name: linkName })?.getAttribute('href') ?? null;
    });

    expect(hrefs).toEqual([
      fleetDocLinks.logstashSettings,
      fleetDocLinks.kafkaSettings,
      fleetDocLinks.remoteESOoutput,
      null,
      fleetDocLinks.esSettings,
    ]);
  });

  it('should render the flyout if the output provided is a ES output', async () => {
    const { utils } = renderFlyout({
      type: 'elasticsearch',
      name: 'elasticsearch output',
      id: 'output123',
      is_default: false,
      is_default_monitoring: false,
    });

    expect(utils.queryByTestId('advancedSSLOptionsButton')).not.toBeNull();
    fireEvent.click(utils.getByTestId('advancedSSLOptionsButton'));

    await waitFor(() => {
      // Shows SSL inputs
      sslInputsLabels.forEach((label) => {
        expect(utils.queryByLabelText(label)).not.toBeNull();
      });

      // Does not show kafka inputs nor sections
      kafkaInputsLabels.forEach((label) => {
        expect(utils.queryByLabelText(label)).toBeNull();
      });

      // 'Authentication' is now present in the main flyout, it shoul
      kafkaSectionsLabels.forEach((label) => {
        expect(utils.queryByText(label)).toBeNull();
      });
    });
  });

  it('should render the flyout if the output provided is a logstash output', async () => {
    const { utils } = renderFlyout({
      type: 'logstash',
      name: 'logstash output',
      id: 'output123',
      is_default: false,
      is_default_monitoring: false,
      ssl: {
        certificate: 'ssl-cert-value',
        key: 'ssl-key-value',
      },
    });
    expect(utils.queryByTestId('advancedSSLOptionsButton')).not.toBeNull();
    fireEvent.click(utils.getByTestId('advancedSSLOptionsButton'));

    await waitFor(() => {
      // Show SSL inputs
      sslInputsLabels.forEach((label) => {
        expect(utils.queryByLabelText(label)).not.toBeNull();
      });

      // Does not show kafka inputs nor sections
      kafkaInputsLabels.forEach((label) => {
        expect(utils.queryByLabelText(label)).toBeNull();
      });

      kafkaSectionsLabels.forEach((label) => {
        expect(utils.queryByText(label)).toBeNull();
      });

      // Show the Client certificate mTLS sub-section heading
      expect(utils.queryByText('Client certificate (mTLS)')).not.toBeNull();
    });
  });

  it('should render the flyout if the output provided is a kafka output', async () => {
    const { utils } = renderFlyout({
      type: 'kafka',
      name: 'kafka output',
      id: 'output123',
      is_default: false,
      is_default_monitoring: false,
    });

    // Show kafka inputs
    kafkaInputsLabels.forEach((label) => {
      expect(utils.queryByLabelText(label)).not.toBeNull();
    });

    kafkaSectionsLabels.forEach((label) => {
      expect(utils.queryByText(label)).not.toBeNull();
    });

    // Does not show logstash inputs
    ['Client SSL certificate key', 'Client SSL certificate'].forEach((label) => {
      expect(utils.queryByLabelText(label)).toBeNull();
    });
  });

  it('should not show proxy input for kafka output', async () => {
    const { utils } = renderFlyout({
      type: 'kafka',
      name: 'kafka output',
      id: 'output123',
      is_default: false,
      is_default_monitoring: false,
    });

    expect(utils.queryByTestId('settingsOutputsFlyout.proxyIdInput')).toBeNull();
  });

  it('should show proxy input for elasticsearch output', async () => {
    const { utils } = renderFlyout({
      type: 'elasticsearch',
      name: 'es output',
      id: 'output456',
      is_default: false,
      is_default_monitoring: false,
    });

    expect(utils.queryByTestId('settingsOutputsFlyout.proxyIdInput')).not.toBeNull();
  });

  it('should show proxy input for logstash output', async () => {
    const { utils } = renderFlyout({
      type: 'logstash',
      name: 'logstash output',
      id: 'output789',
      is_default: false,
      is_default_monitoring: false,
    });

    expect(utils.queryByTestId('settingsOutputsFlyout.proxyIdInput')).not.toBeNull();
  });

  it('should populate secret input with plain text value when editing kafka output', async () => {
    jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({} as any);

    mockedUseFleetStatus.mockReturnValue({
      isLoading: false,
      isReady: true,
      isSecretsStorageEnabled: true,
    } as any);

    const { utils } = renderFlyout({
      type: 'kafka',
      name: 'kafka output',
      id: 'outputK',
      is_default: false,
      is_default_monitoring: false,
      hosts: ['kafka:443'],
      topic: 'topic',
      auth_type: 'ssl',
      version: '1.0.0',
      ssl: { certificate: 'cert', key: 'key', verification_mode: 'full' },
      compression: 'none',
    });

    expect((utils.getByTestId('kafkaSslKeySecretInput') as any).value).toEqual('key');

    fireEvent.click(utils.getByText('Save and apply settings'));

    await waitFor(() => {
      expect(mockSendPutOutput).toHaveBeenCalledWith(
        'outputK',
        expect.objectContaining({
          secrets: { ssl: { key: 'key' } },
          ssl: { certificate: 'cert', key: '', verification_mode: 'full' },
        })
      );
    });
  });

  it('should send dynamic kafka topic verbatim without wrapping on save', async () => {
    const { utils } = renderFlyout({
      type: 'kafka',
      name: 'kafka output',
      id: 'outputK',
      is_default: false,
      is_default_monitoring: false,
      hosts: ['kafka:443'],
      topic: '%{[data_stream.type]}-%{[data_stream.namespace]}',
      auth_type: 'none',
      version: '1.0.0',
      compression: 'none',
    });

    mockSendPutOutput.mockResolvedValue({ data: {} } as any);

    fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
      target: { value: 'kafka output updated' },
    });

    fireEvent.click(utils.getByText('Save and apply settings'));

    await waitFor(() => {
      expect(mockSendPutOutput).toHaveBeenCalledWith(
        'outputK',
        expect.objectContaining({
          topic: '%{[data_stream.type]}-%{[data_stream.namespace]}',
        })
      );
    });
  });

  it('should populate secret password input with plain text value when editing kafka output', async () => {
    jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({} as any);

    mockedUseFleetStatus.mockReturnValue({
      isLoading: false,
      isReady: true,
      isSecretsStorageEnabled: true,
    } as any);

    const { utils } = renderFlyout({
      type: 'kafka',
      name: 'kafka output',
      id: 'outputK',
      is_default: false,
      is_default_monitoring: false,
      hosts: ['kafka:443'],
      topic: 'topic',
      auth_type: 'user_pass',
      version: '1.0.0',
      username: 'user',
      password: 'pass',
      compression: 'none',
    });

    expect(
      (utils.getByTestId('settingsOutputsFlyout.kafkaPasswordSecretInput') as any).value
    ).toEqual('pass');

    fireEvent.click(utils.getByText('Save and apply settings'));

    await waitFor(() => {
      expect(mockSendPutOutput).toHaveBeenCalledWith(
        'outputK',
        expect.objectContaining({
          secrets: { password: 'pass' },
        })
      );
      expect((mockSendPutOutput.mock.calls[0][1] as any).password).toBeUndefined();
    });
  });

  it('should not render username and password inputs for an authentication method this form cannot edit', async () => {
    jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({} as any);

    mockedUseFleetStatus.mockReturnValue({
      isLoading: false,
      isReady: true,
      isSecretsStorageEnabled: true,
    } as any);

    const { utils } = renderFlyout({
      type: 'kafka',
      name: 'kafka output',
      id: 'outputK',
      is_default: false,
      is_default_monitoring: false,
      hosts: ['kafka:443'],
      topic: 'topic',
      // an authentication method the form has no inputs for, e.g. set through the API
      auth_type: 'unsupported_auth' as any,
      version: '1.0.0',
      compression: 'none',
    });

    expect(
      utils.getByTestId('settingsOutputsFlyout.kafkaAuthenticationManagedElsewhereCallout')
    ).toBeInTheDocument();
    expect(utils.queryByTestId('settingsOutputsFlyout.kafkaUsernameInput')).not.toBeInTheDocument();
    expect(
      utils.queryByTestId('settingsOutputsFlyout.kafkaPasswordSecretInput')
    ).not.toBeInTheDocument();

    mockSendPutOutput.mockResolvedValue({ data: {} } as any);

    fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
      target: { value: 'kafka output updated' },
    });

    fireEvent.click(utils.getByText('Save and apply settings'));

    await waitFor(() => {
      // the authentication settings of the output are kept as they are
      expect(mockSendPutOutput).toHaveBeenCalledWith(
        'outputK',
        expect.objectContaining({ auth_type: 'unsupported_auth' })
      );
      const payload = mockSendPutOutput.mock.calls[0][1] as any;
      expect(payload.username).toBeUndefined();
      expect(payload.password).toBeUndefined();
      expect(payload.secrets?.password).toBeUndefined();
    });
  });

  describe('kafka Kerberos authentication', () => {
    const kafkaOutput = {
      type: 'kafka',
      name: 'kafka output',
      id: 'outputK',
      is_default: false,
      is_default_monitoring: false,
      hosts: ['kafka:443'],
      topic: 'topic',
      version: '1.0.0',
      compression: 'none',
    } as any;

    const change = (
      utils: ReturnType<typeof renderFlyout>['utils'],
      testSubj: string,
      value: string
    ) =>
      fireEvent.change(utils.getByTestId(`settingsOutputsFlyout.${testSubj}`), {
        target: { value },
      });
    const save = (utils: ReturnType<typeof renderFlyout>['utils']) =>
      fireEvent.click(utils.getByText('Save and apply settings'));

    beforeEach(() => {
      jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({} as any);
      mockedUseFleetStatus.mockReturnValue({
        isLoading: false,
        isReady: true,
        isSecretsStorageEnabled: true,
      } as any);
      mockSendPutOutput.mockResolvedValue({ data: {} } as any);
      mockUseKafkaAuthMethods.mockReturnValue({ isOAuth2Enabled: false, isKerberosEnabled: true });
    });

    it('should not offer Kerberos when the feature flag is off', () => {
      mockUseKafkaAuthMethods.mockReturnValue({ isOAuth2Enabled: false, isKerberosEnabled: false });
      const { utils } = renderFlyout({ ...kafkaOutput, auth_type: 'none' });

      expect(utils.queryByTestId('kafkaAuthenticationKerberosRadioButton')).not.toBeInTheDocument();
    });

    it('should offer Kerberos when the feature flag is on', () => {
      const { utils } = renderFlyout({ ...kafkaOutput, auth_type: 'none' });

      expect(utils.getByTestId('kafkaAuthenticationKerberosRadioButton')).toBeInTheDocument();
    });

    it('should warn that Kerberos is not supported only in a FIPS environment', () => {
      mockedUseFleetStatus.mockReturnValue({
        isLoading: false,
        isReady: true,
        isSecretsStorageEnabled: true,
        isFipsEnabled: true,
      } as any);
      const { utils } = renderFlyout({ ...kafkaOutput, auth_type: 'none' });

      fireEvent.click(utils.getByRole('radio', { name: 'Kerberos' }));

      expect(
        utils.getByTestId('settingsOutputsFlyout.kafkaKerberosFipsCallout')
      ).toBeInTheDocument();
    });

    it('should save the keytab authentication, keeping the timeout', async () => {
      const { utils } = renderFlyout({ ...kafkaOutput, auth_type: 'none' });

      fireEvent.click(utils.getByRole('radio', { name: 'Kerberos' }));

      expect(utils.queryByTestId('settingsOutputsFlyout.kafkaKerberosFipsCallout')).toBeNull();
      expect(utils.queryByTestId('settingsOutputsFlyout.kafkaKerberosPasswordInput')).toBeNull();
      // Kerberos runs on the Beats runtime when the agent cannot translate the timeout
      expect(
        utils.getByTestId('settingsOutputsFlyout.kafkaBrokerTimeoutInput')
      ).toBeInTheDocument();

      change(utils, 'kafkaKerberosConfigPathInput', '/etc/krb5.conf');
      change(utils, 'kafkaKerberosRealmInput', 'EXAMPLE.COM');
      // the username is the principal to look up in the keytab
      expect(
        utils.getByTestId('settingsOutputsFlyout.kafkaKerberosUsernameInput')
      ).toBeInTheDocument();
      change(utils, 'kafkaKerberosKeytabInput', '/etc/kafka.keytab');
      change(utils, 'kafkaKerberosUsernameInput', 'kafka/host@EXAMPLE.COM');
      change(utils, 'kafkaKerberosServiceNameInput', 'kafka');
      save(utils);

      await waitFor(() => {
        expect(mockSendPutOutput).toHaveBeenCalledWith(
          'outputK',
          expect.objectContaining({
            auth_type: 'kerberos',
            kerberos: {
              auth_type: 'keytab',
              config_path: '/etc/krb5.conf',
              realm: 'EXAMPLE.COM',
              keytab: '/etc/kafka.keytab',
              username: 'kafka/host@EXAMPLE.COM',
              service_name: 'kafka',
            },
          })
        );
      });
      const payload = mockSendPutOutput.mock.calls[0][1] as any;
      expect(payload.secrets).toBeUndefined();
      expect(payload.timeout).toBeDefined();
      expect(payload.username).toBeUndefined();
      expect(payload.sasl).toBeUndefined();
    });

    it('should save the password authentication with the password as a secret', async () => {
      const { utils } = renderFlyout({ ...kafkaOutput, auth_type: 'none' });

      fireEvent.click(utils.getByRole('radio', { name: 'Kerberos' }));
      // the radio group of Kerberos, not the one of the authentication methods
      fireEvent.click(
        within(utils.getByTestId('settingsOutputsFlyout.kafkaKerberosAuthTypeInput')).getByRole(
          'radio',
          { name: 'Username / Password' }
        )
      );

      expect(utils.queryByTestId('settingsOutputsFlyout.kafkaKerberosKeytabInput')).toBeNull();

      change(utils, 'kafkaKerberosConfigPathInput', '/etc/krb5.conf');
      change(utils, 'kafkaKerberosRealmInput', 'EXAMPLE.COM');
      change(utils, 'kafkaKerberosUsernameInput', 'kafka');
      change(utils, 'kafkaKerberosPasswordInput', 'my-password');
      fireEvent.click(utils.getByTestId('settingsOutputsFlyout.kafkaKerberosEnableFastInput'));
      save(utils);

      await waitFor(() => {
        expect(mockSendPutOutput).toHaveBeenCalledWith(
          'outputK',
          expect.objectContaining({
            auth_type: 'kerberos',
            kerberos: {
              auth_type: 'password',
              config_path: '/etc/krb5.conf',
              realm: 'EXAMPLE.COM',
              username: 'kafka',
              enable_krb5_fast: true,
            },
            secrets: { kerberos: { password: 'my-password' } },
          })
        );
      });
    });

    it('should not save the output when the required Kerberos settings are missing', async () => {
      const { utils } = renderFlyout({ ...kafkaOutput, auth_type: 'none' });

      fireEvent.click(utils.getByRole('radio', { name: 'Kerberos' }));
      save(utils);

      await waitFor(() => {
        expect(utils.getByText('Kerberos configuration file is required')).toBeInTheDocument();
        expect(utils.getByText('Realm is required')).toBeInTheDocument();
        expect(utils.getByText('Keytab file is required')).toBeInTheDocument();
        expect(utils.getByText('Username is required')).toBeInTheDocument();
      });
      expect(mockSendPutOutput).not.toHaveBeenCalled();
    });

    it('should save an output set up before Kerberos had settings when Kerberos is not enabled', async () => {
      mockUseKafkaAuthMethods.mockReturnValue({ isOAuth2Enabled: false, isKerberosEnabled: false });
      // only the type and the advanced YAML, as an output created through the API before this form
      const { utils } = renderFlyout({
        ...kafkaOutput,
        auth_type: 'kerberos',
        config_yaml: 'kerberos:\n  enabled: true\n',
      });

      change(utils, 'nameInput', 'renamed kafka output');
      save(utils);

      await waitFor(() => {
        expect(mockSendPutOutput).toHaveBeenCalledWith(
          'outputK',
          expect.objectContaining({ auth_type: 'kerberos' })
        );
      });
      // there are no settings to send, the server keeps the output as it is
      expect((mockSendPutOutput.mock.calls[0][1] as any).kerberos).toBeUndefined();
    });

    describe('output set up before Kerberos had settings, with Kerberos enabled', () => {
      const legacyOutput = {
        ...kafkaOutput,
        auth_type: 'kerberos',
        config_yaml: 'kerberos:\n  enabled: true\n',
      };

      it('should show the Kerberos form without errors, and save the output as it is', async () => {
        const { utils } = renderFlyout(legacyOutput);

        expect(
          utils.getByTestId('settingsOutputsFlyout.kafkaKerberosConfigPathInput')
        ).toBeVisible();
        change(utils, 'nameInput', 'renamed kafka output');
        save(utils);

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputK',
            expect.objectContaining({ auth_type: 'kerberos' })
          );
        });
        expect(utils.queryByText('Realm is required')).not.toBeInTheDocument();
        expect((mockSendPutOutput.mock.calls[0][1] as any).kerberos).toBeUndefined();
        expect((mockSendPutOutput.mock.calls[0][1] as any).secrets).toBeUndefined();
      });

      it('should require every setting once one is entered', async () => {
        const { utils } = renderFlyout(legacyOutput);

        change(utils, 'kafkaKerberosConfigPathInput', '/etc/krb5.conf');
        save(utils);

        await waitFor(() => {
          expect(utils.getByText('Realm is required')).toBeInTheDocument();
          expect(utils.getByText('Keytab file is required')).toBeInTheDocument();
        });
        expect(mockSendPutOutput).not.toHaveBeenCalled();
      });
    });

    it('should send the saved Kerberos settings unchanged when Kerberos is not enabled', async () => {
      mockUseKafkaAuthMethods.mockReturnValue({ isOAuth2Enabled: false, isKerberosEnabled: false });
      const kerberos = {
        auth_type: 'keytab',
        config_path: '/etc/krb5.conf',
        keytab: '/etc/kafka.keytab',
        username: 'kafka',
        realm: 'EXAMPLE.COM',
      };
      const { utils } = renderFlyout({ ...kafkaOutput, auth_type: 'kerberos', kerberos });

      change(utils, 'nameInput', 'renamed kafka output');
      save(utils);

      await waitFor(() => {
        expect(mockSendPutOutput).toHaveBeenCalledWith(
          'outputK',
          expect.objectContaining({ auth_type: 'kerberos', kerberos })
        );
      });
    });

    it('should keep the saved settings of an output that does not allow Kerberos to be edited', () => {
      mockUseKafkaAuthMethods.mockReturnValue({ isOAuth2Enabled: false, isKerberosEnabled: false });
      const { utils } = renderFlyout({
        ...kafkaOutput,
        auth_type: 'kerberos',
        kerberos: {
          auth_type: 'keytab',
          config_path: '/etc/krb5.conf',
          keytab: '/etc/kafka.keytab',
          realm: 'EXAMPLE.COM',
        },
      });

      expect(
        utils.getByTestId('settingsOutputsFlyout.kafkaAuthenticationManagedElsewhereCallout')
      ).toBeInTheDocument();
    });
  });

  describe('kafka OAuth2 authentication', () => {
    const kafkaOutput = {
      type: 'kafka',
      name: 'kafka output',
      id: 'outputK',
      is_default: false,
      is_default_monitoring: false,
      hosts: ['kafka:443'],
      topic: 'topic',
      version: '1.0.0',
      compression: 'none',
    } as any;

    beforeEach(() => {
      jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({} as any);
      mockedUseFleetStatus.mockReturnValue({
        isLoading: false,
        isReady: true,
        isSecretsStorageEnabled: true,
      } as any);
      mockSendPutOutput.mockResolvedValue({ data: {} } as any);
    });

    it('should not offer OAuth2 when the feature flag is off', () => {
      const { utils } = renderFlyout({ ...kafkaOutput, auth_type: 'none' });

      expect(utils.queryByTestId('kafkaAuthenticationOAuth2RadioButton')).not.toBeInTheDocument();
    });

    it('should offer OAuth2 when the feature flag is on', () => {
      mockUseKafkaAuthMethods.mockReturnValue({ isOAuth2Enabled: true });
      const { utils } = renderFlyout({ ...kafkaOutput, auth_type: 'none' });

      expect(utils.getByTestId('kafkaAuthenticationOAuth2RadioButton')).toBeInTheDocument();
    });

    it('should save the OAuth2 settings, the client secret as a secret, and no timeout', async () => {
      mockUseKafkaAuthMethods.mockReturnValue({ isOAuth2Enabled: true });
      const { utils } = renderFlyout({ ...kafkaOutput, auth_type: 'none' });

      fireEvent.click(utils.getByRole('radio', { name: 'OAuth2' }));

      expect(
        utils.getByTestId('settingsOutputsFlyout.kafkaOAuth2VersionCallout')
      ).toBeInTheDocument();
      // the broker timeout is not supported with OAuth2
      expect(utils.queryByTestId('settingsOutputsFlyout.kafkaBrokerTimeoutInput')).toBeNull();

      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.kafkaOAuth2ClientIdInput'), {
        target: { value: 'my-client' },
      });
      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.kafkaOAuth2ClientSecretInput'), {
        target: { value: 'my-secret' },
      });
      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.kafkaOAuth2TokenUrlInput'), {
        target: { value: 'https://idp.example.com/oauth2/token' },
      });
      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.kafkaOAuth2EndpointParamName0'), {
        target: { value: 'audience' },
      });
      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.kafkaOAuth2EndpointParamValue0'), {
        target: { value: 'kafka' },
      });

      fireEvent.click(utils.getByText('Save and apply settings'));

      await waitFor(() => {
        expect(mockSendPutOutput).toHaveBeenCalledWith(
          'outputK',
          expect.objectContaining({
            auth_type: 'oauth2',
            oauth2: {
              client_id: 'my-client',
              token_url: 'https://idp.example.com/oauth2/token',
              endpoint_params: { audience: ['kafka'] },
            },
            secrets: { oauth2: { client_secret: 'my-secret' } },
          })
        );
      });
      const payload = mockSendPutOutput.mock.calls[0][1] as any;
      expect(payload.timeout).toBeUndefined();
      expect(payload.username).toBeUndefined();
      expect(payload.sasl).toBeUndefined();
    });

    it('should not save the output when the required OAuth2 settings are missing', async () => {
      mockUseKafkaAuthMethods.mockReturnValue({ isOAuth2Enabled: true });
      const { utils } = renderFlyout({ ...kafkaOutput, auth_type: 'none' });

      fireEvent.click(utils.getByRole('radio', { name: 'OAuth2' }));
      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.kafkaOAuth2TokenUrlInput'), {
        target: { value: 'ftp://idp.example.com' },
      });
      fireEvent.click(utils.getByText('Save and apply settings'));

      await waitFor(() => {
        expect(utils.getByText('Client ID is required')).toBeInTheDocument();
        expect(utils.getByText('Client secret is required')).toBeInTheDocument();
        expect(
          utils.getByText('Token URL must start with http:// or https://')
        ).toBeInTheDocument();
      });
      expect(mockSendPutOutput).not.toHaveBeenCalled();
    });

    it('should keep the JWT bearer settings of an output when it is saved', async () => {
      mockUseKafkaAuthMethods.mockReturnValue({ isOAuth2Enabled: true });
      const { utils } = renderFlyout({
        ...kafkaOutput,
        auth_type: 'oauth2',
        oauth2: {
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          client_id: 'my-client',
          client_certificate_key_file: '/etc/key.pem',
          token_url: 'https://idp.example.com/oauth2/token',
          tls: { ca_file: '/etc/ca.pem', insecure_skip_verify: true },
        },
        secrets: { oauth2: { client_certificate_key: { id: 'key-secret-id' } } },
      });

      // a jwt-bearer grant needs a private key, not a client secret
      expect(utils.queryByTestId('settingsOutputsFlyout.kafkaOAuth2ClientSecretInput')).toBeNull();
      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.kafkaOAuth2TlsCaFileInput'), {
        target: { value: '/etc/other-ca.pem' },
      });
      fireEvent.click(utils.getByText('Save and apply settings'));

      await waitFor(() => {
        expect(mockSendPutOutput).toHaveBeenCalledWith(
          'outputK',
          expect.objectContaining({
            auth_type: 'oauth2',
            oauth2: {
              grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
              client_id: 'my-client',
              client_certificate_key_file: '/etc/key.pem',
              token_url: 'https://idp.example.com/oauth2/token',
              tls: { ca_file: '/etc/other-ca.pem', insecure_skip_verify: true },
            },
            secrets: { oauth2: { client_certificate_key: { id: 'key-secret-id' } } },
          })
        );
      });
    });

    describe('JWT bearer grant, file paths and TLS settings', () => {
      const oauth2Fields = {
        client_id: 'my-client',
        token_url: 'https://idp.example.com/oauth2/token',
      };
      const change = (utils: any, testSubj: string, value: string) =>
        fireEvent.change(utils.getByTestId(`settingsOutputsFlyout.${testSubj}`), {
          target: { value },
        });
      const save = (utils: any) => fireEvent.click(utils.getByText('Save and apply settings'));

      beforeEach(() => {
        mockUseKafkaAuthMethods.mockReturnValue({ isOAuth2Enabled: true });
      });

      it('should save the JWT bearer grant with its private key as a secret and no client secret', async () => {
        const { utils } = renderFlyout({
          ...kafkaOutput,
          auth_type: 'oauth2',
          oauth2: oauth2Fields,
          secrets: { oauth2: { client_secret: { id: 'secret-id' } } },
        });

        fireEvent.click(utils.getByRole('radio', { name: 'JWT bearer' }));
        // the private key replaces the client secret
        expect(
          utils.queryByTestId('settingsOutputsFlyout.kafkaOAuth2ClientSecretInput')
        ).toBeNull();
        change(utils, 'kafkaOAuth2ClientCertificateKeyInput', '-----BEGIN PRIVATE KEY-----');
        change(utils, 'kafkaOAuth2ClientCertificateKeyIdInput', 'key-1');
        change(utils, 'kafkaOAuth2SignatureAlgorithmInput', 'RS512');
        change(utils, 'kafkaOAuth2IssInput', 'issuer');
        change(utils, 'kafkaOAuth2AudienceInput', 'audience');
        change(utils, 'kafkaOAuth2ClaimsInput', '{"sub": "my-client"}');
        save(utils);

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputK',
            expect.objectContaining({
              auth_type: 'oauth2',
              oauth2: {
                ...oauth2Fields,
                grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
                client_certificate_key_id: 'key-1',
                signature_algorithm: 'RS512',
                iss: 'issuer',
                audience: 'audience',
                claims: { sub: 'my-client' },
              },
              secrets: { oauth2: { client_certificate_key: '-----BEGIN PRIVATE KEY-----' } },
            })
          );
        });
      });

      it('should require the private key of the JWT bearer grant, and valid claims', async () => {
        const { utils } = renderFlyout({
          ...kafkaOutput,
          auth_type: 'oauth2',
          oauth2: { ...oauth2Fields, grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer' },
        });

        change(utils, 'kafkaOAuth2ClaimsInput', '["not", "an", "object"]');
        save(utils);

        await waitFor(() => {
          expect(utils.getByText('Private key is required')).toBeInTheDocument();
          expect(
            utils.getByText('The claims must be a JSON object, for example {"sub": "my-client"}')
          ).toBeInTheDocument();
        });
        expect(mockSendPutOutput).not.toHaveBeenCalled();
      });

      it('should accept the files of the client id and of the private key instead of the values', async () => {
        const { utils } = renderFlyout({
          ...kafkaOutput,
          auth_type: 'oauth2',
          oauth2: {
            token_url: oauth2Fields.token_url,
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          },
        });

        change(utils, 'kafkaOAuth2ClientIdFileInput', '/etc/client_id');
        change(utils, 'kafkaOAuth2ClientCertificateKeyFileInput', '/etc/key.pem');
        save(utils);

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputK',
            expect.objectContaining({
              oauth2: {
                token_url: oauth2Fields.token_url,
                grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
                client_id_file: '/etc/client_id',
                client_certificate_key_file: '/etc/key.pem',
              },
            })
          );
        });
        expect((mockSendPutOutput.mock.calls[0][1] as any).secrets).toBeUndefined();
      });

      it('should accept the files of the client id and of the client secret instead of the values', async () => {
        const { utils } = renderFlyout({
          ...kafkaOutput,
          auth_type: 'oauth2',
          oauth2: { token_url: oauth2Fields.token_url },
        });

        change(utils, 'kafkaOAuth2ClientIdFileInput', '/etc/client_id');
        change(utils, 'kafkaOAuth2ClientSecretFileInput', '/etc/client_secret');
        save(utils);

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputK',
            expect.objectContaining({
              oauth2: {
                token_url: oauth2Fields.token_url,
                client_id_file: '/etc/client_id',
                client_secret_file: '/etc/client_secret',
              },
            })
          );
        });
      });

      it('should save the TLS settings of the token endpoint', async () => {
        const { utils } = renderFlyout({
          ...kafkaOutput,
          auth_type: 'oauth2',
          oauth2: oauth2Fields,
          secrets: { oauth2: { client_secret: { id: 'secret-id' } } },
        });

        change(utils, 'kafkaOAuth2TlsCaFileInput', '/etc/ca.pem');
        change(utils, 'kafkaOAuth2TlsCertFileInput', '/etc/cert.pem');
        change(utils, 'kafkaOAuth2TlsKeyFileInput', '/etc/key.pem');
        change(utils, 'kafkaOAuth2TlsServerNameOverrideInput', 'idp.example.com');
        change(utils, 'kafkaOAuth2TlsMinVersionInput', '1.2');
        change(utils, 'kafkaOAuth2TlsMaxVersionInput', '1.3');
        fireEvent.click(
          utils.getByTestId('settingsOutputsFlyout.kafkaOAuth2TlsInsecureSkipVerifyInput')
        );
        save(utils);

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputK',
            expect.objectContaining({
              oauth2: {
                ...oauth2Fields,
                tls: {
                  ca_file: '/etc/ca.pem',
                  cert_file: '/etc/cert.pem',
                  key_file: '/etc/key.pem',
                  server_name_override: 'idp.example.com',
                  min_version: '1.2',
                  max_version: '1.3',
                  insecure_skip_verify: true,
                },
              },
              secrets: { oauth2: { client_secret: { id: 'secret-id' } } },
            })
          );
        });
      });

      it('should save the durations in seconds, and keep the ones already set', async () => {
        const { utils } = renderFlyout({
          ...kafkaOutput,
          auth_type: 'oauth2',
          oauth2: { ...oauth2Fields, timeout: 10 },
          secrets: { oauth2: { client_secret: { id: 'secret-id' } } },
        });

        expect(
          (utils.getByTestId('settingsOutputsFlyout.kafkaOAuth2TimeoutInput') as any).value
        ).toEqual('10');
        change(utils, 'kafkaOAuth2ExpiryBufferInput', '90.5');
        save(utils);

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputK',
            expect.objectContaining({
              oauth2: { ...oauth2Fields, timeout: 10, expiry_buffer: 90.5 },
            })
          );
        });
      });

      it('should leave a duration out when it is cleared, and not save an invalid one', async () => {
        const { utils } = renderFlyout({
          ...kafkaOutput,
          auth_type: 'oauth2',
          oauth2: { ...oauth2Fields, timeout: 10 },
          secrets: { oauth2: { client_secret: { id: 'secret-id' } } },
        });

        change(utils, 'kafkaOAuth2ExpiryBufferInput', '-5');
        save(utils);
        await waitFor(() => {
          expect(
            utils.getByText('Specify a number of seconds between 0 and 86400')
          ).toBeInTheDocument();
        });
        expect(mockSendPutOutput).not.toHaveBeenCalled();

        change(utils, 'kafkaOAuth2ExpiryBufferInput', '');
        change(utils, 'kafkaOAuth2TimeoutInput', '');
        save(utils);
        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputK',
            expect.objectContaining({ oauth2: oauth2Fields })
          );
        });
      });

      it('should accept names of endpoint parameters that are also properties of every object', async () => {
        const { utils } = renderFlyout({
          ...kafkaOutput,
          auth_type: 'oauth2',
          oauth2: oauth2Fields,
          secrets: { oauth2: { client_secret: { id: 'secret-id' } } },
        });

        change(utils, 'kafkaOAuth2EndpointParamName0', 'constructor');
        change(utils, 'kafkaOAuth2EndpointParamValue0', 'first');
        fireEvent.click(utils.getByTestId('settingsOutputsFlyout.kafkaOAuth2AddEndpointParam'));
        change(utils, 'kafkaOAuth2EndpointParamName1', 'constructor');
        change(utils, 'kafkaOAuth2EndpointParamValue1', 'second');
        save(utils);

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalled();
        });
        const { endpoint_params: endpointParams } = (mockSendPutOutput.mock.calls[0][1] as any)
          .oauth2;
        // own properties, not inherited ones
        expect(Object.keys(endpointParams)).toEqual(['constructor']);
        expect(endpointParams.constructor).toEqual(['first', 'second']);
      });

      it('should not save an endpoint parameter named __proto__ and explain why', async () => {
        const { utils } = renderFlyout({
          ...kafkaOutput,
          auth_type: 'oauth2',
          oauth2: oauth2Fields,
          secrets: { oauth2: { client_secret: { id: 'secret-id' } } },
        });

        change(utils, 'kafkaOAuth2EndpointParamName0', '__proto__');
        change(utils, 'kafkaOAuth2EndpointParamValue0', 'value');
        save(utils);

        await waitFor(() => {
          expect(
            utils.getByText('"__proto__" is a reserved name and cannot be used')
          ).toBeInTheDocument();
        });
        expect(mockSendPutOutput).not.toHaveBeenCalled();
      });

      it('should not parse claims left in the form after switching to client credentials', async () => {
        const { utils } = renderFlyout({
          ...kafkaOutput,
          auth_type: 'oauth2',
          oauth2: { ...oauth2Fields, grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer' },
          secrets: { oauth2: { client_certificate_key: { id: 'key-secret-id' } } },
        });

        // invalid claims under the JWT bearer grant, then another grant: the claims do not apply
        change(utils, 'kafkaOAuth2ClaimsInput', 'not json');
        fireEvent.click(utils.getByRole('radio', { name: 'Client credentials' }));
        change(utils, 'kafkaOAuth2ClientSecretInput', 'my-secret');
        save(utils);

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalled();
        });
        const payload = mockSendPutOutput.mock.calls[0][1] as any;
        expect(payload.oauth2.claims).toBeUndefined();
        expect(payload.secrets).toEqual({ oauth2: { client_secret: 'my-secret' } });
      });

      it('should drop the settings of the JWT bearer grant when the output goes back to client credentials', async () => {
        const { utils } = renderFlyout({
          ...kafkaOutput,
          auth_type: 'oauth2',
          oauth2: {
            ...oauth2Fields,
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            iss: 'issuer',
            claims: { sub: 'my-client' },
          },
          secrets: { oauth2: { client_certificate_key: { id: 'key-secret-id' } } },
        });

        fireEvent.click(utils.getByRole('radio', { name: 'Client credentials' }));
        change(utils, 'kafkaOAuth2ClientSecretInput', 'my-secret');
        save(utils);

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalled();
        });
        const payload = mockSendPutOutput.mock.calls[0][1] as any;
        expect(payload.oauth2).toEqual({
          ...oauth2Fields,
          // the grant was set before, so it stays explicit
          grant_type: 'client_credentials',
        });
        expect(payload.secrets).toEqual({ oauth2: { client_secret: 'my-secret' } });
      });
    });

    it('should keep the OAuth2 settings of an output when the feature flag is off', async () => {
      const { utils } = renderFlyout({
        ...kafkaOutput,
        auth_type: 'oauth2',
        oauth2: { client_id: 'my-client', token_url: 'https://idp.example.com/oauth2/token' },
        secrets: { oauth2: { client_secret: { id: 'secret-id' } } },
      });

      expect(
        utils.getByTestId('settingsOutputsFlyout.kafkaAuthenticationManagedElsewhereCallout')
      ).toBeInTheDocument();
      expect(utils.queryByTestId('settingsOutputsFlyout.kafkaOAuth2ClientIdInput')).toBeNull();

      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
        target: { value: 'kafka output updated' },
      });
      fireEvent.click(utils.getByText('Save and apply settings'));

      await waitFor(() => {
        expect(mockSendPutOutput).toHaveBeenCalledWith(
          'outputK',
          expect.objectContaining({
            auth_type: 'oauth2',
            oauth2: { client_id: 'my-client', token_url: 'https://idp.example.com/oauth2/token' },
            secrets: { oauth2: { client_secret: { id: 'secret-id' } } },
          })
        );
      });
    });
  });

  it('should render the username and password inputs for user_pass authentication', async () => {
    jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({} as any);

    const { utils } = renderFlyout({
      type: 'kafka',
      name: 'kafka output',
      id: 'outputK',
      is_default: false,
      is_default_monitoring: false,
      hosts: ['kafka:443'],
      topic: 'topic',
      auth_type: 'user_pass',
      version: '1.0.0',
      username: 'user',
      password: 'pass',
      compression: 'none',
    });

    expect(utils.getByTestId('settingsOutputsFlyout.kafkaUsernameInput')).toBeInTheDocument();
    expect(
      utils.queryByTestId('settingsOutputsFlyout.kafkaAuthenticationManagedElsewhereCallout')
    ).not.toBeInTheDocument();
  });

  it('should populate secret input with plain text value when editing logstash output', async () => {
    jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({} as any);

    mockedUseFleetStatus.mockReturnValue({
      isLoading: false,
      isReady: true,
      isSecretsStorageEnabled: true,
    } as any);

    const { utils } = renderFlyout({
      type: 'logstash',
      name: 'logstash output',
      id: 'outputL',
      is_default: false,
      is_default_monitoring: false,
      hosts: ['logstash'],
      ssl: { certificate: 'cert', key: 'key', certificate_authorities: [] },
    });

    expect((utils.getByTestId('sslKeySecretInput') as HTMLInputElement).value).toEqual('key');

    fireEvent.click(utils.getByText('Save and apply settings'));

    await waitFor(() => {
      expect(mockSendPutOutput).toHaveBeenCalledWith(
        'outputL',
        expect.objectContaining({
          secrets: { ssl: { key: 'key' } },
          ssl: { certificate: 'cert', certificate_authorities: [] },
        })
      );
    });
  });

  it('should save a logstash output with only server CA configured (no client cert or key)', async () => {
    // Regression test for https://github.com/elastic/kibana/issues/272243
    // Server-only TLS (one-way) must be saveable without a client certificate or key.
    jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({} as any);

    mockedUseFleetStatus.mockReturnValue({
      isLoading: false,
      isReady: true,
      isSecretsStorageEnabled: true,
    } as any);

    const { utils } = renderFlyout({
      type: 'logstash',
      name: 'logstash output',
      id: 'outputL',
      is_default: false,
      is_default_monitoring: false,
      hosts: ['logstash:5044'],
      ssl: {
        certificate: '',
        certificate_authorities: ['/etc/ssl/ca.pem'],
      },
    });

    // Trigger a change to mark the form as modified so the Save button becomes enabled
    fireEvent.change(utils.getByDisplayValue('logstash output'), {
      target: { value: 'logstash output updated' },
    });

    fireEvent.click(utils.getByText('Save and apply settings'));

    await waitFor(() => {
      expect(mockSendPutOutput).toHaveBeenCalledWith(
        'outputL',
        expect.objectContaining({
          ssl: expect.objectContaining({
            certificate_authorities: ['/etc/ssl/ca.pem'],
          }),
        })
      );
    });
  });

  it('should block saving a logstash output when client cert is set but key is missing', async () => {
    // Regression guard: cert without key must not save — mTLS requires both fields.
    jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({} as any);

    mockedUseFleetStatus.mockReturnValue({
      isLoading: false,
      isReady: true,
      isSecretsStorageEnabled: false,
    } as any);

    const { utils } = renderFlyout({
      type: 'logstash',
      name: 'logstash output',
      id: 'outputL',
      is_default: false,
      is_default_monitoring: false,
      hosts: ['logstash:5044'],
      ssl: {
        certificate: 'cert',
        certificate_authorities: [],
      },
    });

    fireEvent.change(utils.getByDisplayValue('logstash output'), {
      target: { value: 'logstash output updated' },
    });

    fireEvent.click(utils.getByText('Save and apply settings'));

    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(mockSendPutOutput).not.toHaveBeenCalled();
  });

  it('should block saving a logstash output when key is set but client cert is missing', async () => {
    jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({} as any);

    mockedUseFleetStatus.mockReturnValue({
      isLoading: false,
      isReady: true,
      isSecretsStorageEnabled: false,
    } as any);

    const { utils } = renderFlyout({
      type: 'logstash',
      name: 'logstash output',
      id: 'outputL',
      is_default: false,
      is_default_monitoring: false,
      hosts: ['logstash:5044'],
      ssl: {
        key: 'key',
        certificate_authorities: [],
      },
    });

    fireEvent.change(utils.getByDisplayValue('logstash output'), {
      target: { value: 'logstash output updated' },
    });

    fireEvent.click(utils.getByText('Save and apply settings'));

    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(mockSendPutOutput).not.toHaveBeenCalled();
  });

  it('should block saving an elasticsearch output when client cert is set but key is missing', async () => {
    jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({} as any);

    mockedUseFleetStatus.mockReturnValue({
      isLoading: false,
      isReady: true,
      isSecretsStorageEnabled: false,
    } as any);

    const { utils } = renderFlyout({
      type: 'elasticsearch',
      name: 'elasticsearch output',
      id: 'outputES',
      is_default: false,
      is_default_monitoring: false,
      hosts: ['http://localhost:9200'],
      ssl: {
        certificate: 'cert',
        certificate_authorities: [],
      },
    });

    fireEvent.change(utils.getByDisplayValue('elasticsearch output'), {
      target: { value: 'elasticsearch output updated' },
    });

    fireEvent.click(utils.getByText('Save and apply settings'));

    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(mockSendPutOutput).not.toHaveBeenCalled();
  });

  it('should remove the stored secret key of an elasticsearch output when the user clears it', async () => {
    // the API keeps a stored secret an update leaves out, so a cleared one is sent as null
    jest
      .spyOn(ExperimentalFeaturesService, 'get')
      .mockReturnValue({ enableSSLSecrets: true } as any);

    mockedUseFleetStatus.mockReturnValue({
      isLoading: false,
      isReady: true,
      isSecretsStorageEnabled: true,
    } as any);

    const { utils } = renderFlyout({
      type: 'elasticsearch',
      name: 'elasticsearch output',
      id: 'outputES',
      is_default: false,
      is_default_monitoring: false,
      hosts: ['http://localhost:9200'],
      ssl: { certificate: 'cert', certificate_authorities: [] },
      secrets: { ssl: { key: { id: 'stored-key-id' } } },
    });

    fireEvent.click(utils.getByText('Replace Client SSL certificate key'));
    fireEvent.change(utils.getByDisplayValue('cert'), { target: { value: '' } });

    fireEvent.click(utils.getByText('Save and apply settings'));

    await waitFor(() => {
      expect(mockSendPutOutput).toHaveBeenCalledWith(
        'outputES',
        expect.objectContaining({
          secrets: { ssl: { key: null } },
          ssl: { certificate: '', certificate_authorities: [] },
        })
      );
    });
  });

  it('should keep the stored secret key of an elasticsearch output the user does not change', async () => {
    jest
      .spyOn(ExperimentalFeaturesService, 'get')
      .mockReturnValue({ enableSSLSecrets: true } as any);

    mockedUseFleetStatus.mockReturnValue({
      isLoading: false,
      isReady: true,
      isSecretsStorageEnabled: true,
    } as any);

    const { utils } = renderFlyout({
      type: 'elasticsearch',
      name: 'elasticsearch output',
      id: 'outputES',
      is_default: false,
      is_default_monitoring: false,
      hosts: ['http://localhost:9200'],
      ssl: { certificate: 'cert', certificate_authorities: [] },
      secrets: { ssl: { key: { id: 'stored-key-id' } } },
    });

    fireEvent.change(utils.getByDisplayValue('elasticsearch output'), {
      target: { value: 'elasticsearch output updated' },
    });

    fireEvent.click(utils.getByText('Save and apply settings'));

    await waitFor(() => {
      expect(mockSendPutOutput).toHaveBeenCalledWith(
        'outputES',
        expect.objectContaining({
          secrets: { ssl: { key: { id: 'stored-key-id' } } },
        })
      );
    });
  });

  it('should show a callout in the flyout if the selected output is logstash and no encrypted key is set', async () => {
    mockedUseFleetStatus.mockReturnValue({
      missingOptionalFeatures: ['encrypted_saved_object_encryption_key_required'],
    } as any);
    const { utils } = renderFlyout({
      type: 'logstash',
      name: 'logstash output',
      id: 'output123',
      is_default: false,
      is_default_monitoring: false,
    });

    // Show logstash SSL inputs
    expect(utils.getByText('Additional setup required')).not.toBeNull();
  });

  it('should render the flyout if the output provided is a remote ES output and license is at least enterprise', async () => {
    jest
      .spyOn(ExperimentalFeaturesService, 'get')
      .mockReturnValue({ enableSyncIntegrationsOnRemote: true } as any);
    jest.spyOn(licenseService, 'isEnterprise').mockReturnValue(true);

    mockedUseFleetStatus.mockReturnValue({
      isLoading: false,
      isReady: true,
      isSecretsStorageEnabled: true,
    } as any);

    const { utils } = renderFlyout({
      type: 'remote_elasticsearch',
      name: 'remote es output',
      id: 'outputR',
      is_default: false,
      is_default_monitoring: false,
      kibana_url: 'http://localhost',
      sync_integrations: true,
    });

    remoteEsOutputLabels.forEach((label) => {
      expect(utils.queryByLabelText(label)).not.toBeNull();
    });
    expect(utils.queryByTestId('serviceTokenCallout')).not.toBeNull();

    expect(utils.queryByTestId('settingsOutputsFlyout.typeInput')?.textContent).toContain(
      'Remote Elasticsearch'
    );

    expect(utils.queryByTestId('serviceTokenSecretInput')).not.toBeNull();

    expect(utils.queryByTestId('remoteClusterConfigurationCallout')).not.toBeNull();
    expect(utils.queryByTestId('kibanaAPIKeyCallout')).not.toBeNull();
    expect(
      (utils.getByTestId('settingsOutputsFlyout.kibanaURLInput') as HTMLInputElement).value
    ).toEqual('http://localhost');

    expect(utils.queryByTestId('advancedSSLOptionsButton')).not.toBeNull();
    fireEvent.click(utils.getByTestId('advancedSSLOptionsButton'));

    await waitFor(() => {
      // Show SSL inputs
      sslInputsLabels.forEach((label) => {
        expect(utils.queryByLabelText(label)).not.toBeNull();
      });

      // Does not show kafka inputs nor sections
      kafkaInputsLabels.forEach((label) => {
        expect(utils.queryByLabelText(label)).toBeNull();
      });

      kafkaSectionsLabels.forEach((label) => {
        expect(utils.queryByText(label)).toBeNull();
      });
    });
  });

  it('should hide the output health callout after switching a remote ES output to another type', async () => {
    jest.spyOn(licenseService, 'isEnterprise').mockReturnValue(true);

    mockedUseFleetStatus.mockReturnValue({
      isLoading: false,
      isReady: true,
      isSecretsStorageEnabled: true,
    } as any);

    const { utils } = renderFlyout({
      type: 'remote_elasticsearch',
      name: 'remote es output',
      id: 'outputR',
      is_default: false,
      is_default_monitoring: false,
      hosts: ['https://remote-host:9200'],
    });

    expect(utils.queryByTestId('outputHealthMock')).not.toBeNull();

    fireEvent.change(utils.getByTestId('settingsOutputsFlyout.typeInput'), {
      target: { value: 'logstash' },
    });

    await waitFor(() => {
      expect(utils.queryByTestId('outputHealthMock')).toBeNull();
    });

    fireEvent.change(utils.getByTestId('settingsOutputsFlyout.typeInput'), {
      target: { value: 'remote_elasticsearch' },
    });

    await waitFor(() => {
      expect(utils.queryByTestId('outputHealthMock')).not.toBeNull();
    });
  });

  it('should not render the flyout if the output is a remote ES output and the license is not at least enterprise', async () => {
    jest
      .spyOn(ExperimentalFeaturesService, 'get')
      .mockReturnValue({ enableSyncIntegrationsOnRemote: true } as any);
    jest.spyOn(licenseService, 'isEnterprise').mockReturnValue(false);

    mockedUseFleetStatus.mockReturnValue({
      isLoading: false,
      isReady: true,
      isSecretsStorageEnabled: true,
    } as any);

    const { utils } = renderFlyout({
      type: 'remote_elasticsearch',
      name: 'remote es output',
      id: 'outputR',
      is_default: false,
      is_default_monitoring: false,
      kibana_url: 'http://localhost',
      sync_integrations: true,
    });

    remoteEsOutputLabels.forEach((label) => {
      expect(utils.queryByLabelText(label)).not.toBeNull();
    });
    expect(utils.queryByTestId('serviceTokenCallout')).not.toBeNull();

    expect(utils.queryByTestId('settingsOutputsFlyout.typeInput')?.textContent).toContain(
      'Remote Elasticsearch'
    );

    expect(utils.queryByTestId('serviceTokenSecretInput')).not.toBeNull();

    expect(utils.queryByTestId('remoteClusterConfigurationCallout')).not.toBeInTheDocument();
    expect(utils.queryByTestId('kibanaAPIKeyCallout')).not.toBeInTheDocument();
  });

  it('should populate secret service token input with plain text value when editing remote ES output', async () => {
    jest
      .spyOn(ExperimentalFeaturesService, 'get')
      .mockReturnValue({ enableSyncIntegrationsOnRemote: true } as any);
    jest.spyOn(licenseService, 'isEnterprise').mockReturnValue(true);

    mockedUseFleetStatus.mockReturnValue({
      isLoading: false,
      isReady: true,
      isSecretsStorageEnabled: true,
    } as any);

    const { utils } = renderFlyout({
      type: 'remote_elasticsearch',
      name: 'remote es output',
      id: 'outputR',
      is_default: false,
      is_default_monitoring: false,
      service_token: '1234',
      hosts: ['https://localhost:9200'],
      kibana_url: 'http://localhost:5601',
      kibana_api_key: 'key',
    });

    expect((utils.getByTestId('serviceTokenSecretInput') as HTMLInputElement).value).toEqual(
      '1234'
    );

    expect(utils.queryByTestId('settingsOutputsFlyout.kibanaURLInput')).toBeNull();

    fireEvent.click(utils.getByTestId('syncIntegrationsSwitch'));
    expect(
      (utils.getByTestId('settingsOutputsFlyout.kibanaURLInput') as HTMLInputElement).value
    ).toEqual('http://localhost:5601');

    fireEvent.click(utils.getByText('Save and apply settings'));

    await waitFor(() => {
      expect(mockSendPutOutput).toHaveBeenCalledWith(
        'outputR',
        expect.objectContaining({
          sync_integrations: true,
          secrets: { service_token: '1234' },
          service_token: undefined,
          kibana_api_key: 'key',
          kibana_url: 'http://localhost:5601',
        })
      );
    });
  });
  it('should not disable hosts input for remote ES output in serverless', async () => {
    mockStartServices(true);
    jest.spyOn(licenseService, 'isEnterprise').mockReturnValue(true);

    mockedUseFleetStatus.mockReturnValue({
      isLoading: false,
      isReady: true,
      isSecretsStorageEnabled: true,
    } as any);

    const { utils } = renderFlyout({
      type: 'remote_elasticsearch',
      name: 'remote es output',
      id: 'outputR',
      is_default: false,
      is_default_monitoring: false,
      hosts: ['https://remote-host:9200'],
    });

    await waitFor(() => {
      expect(utils.queryByDisplayValue('https://remote-host:9200')).not.toBeNull();
    });

    expect(utils.getByDisplayValue('https://remote-host:9200')).not.toBeDisabled();
  });

  it('should disable hosts input for ES output in serverless', async () => {
    mockStartServices(true);

    const { utils } = renderFlyout({
      type: 'elasticsearch',
      name: 'elasticsearch output',
      id: 'output123',
      is_default: false,
      is_default_monitoring: false,
      hosts: ['https://es-host:9200'],
    });

    await waitFor(() => {
      expect(utils.queryByDisplayValue('https://es-host:9200')).not.toBeNull();
    });

    expect(utils.getByDisplayValue('https://es-host:9200')).toBeDisabled();
  });

  it('should show default host when creating new ES output in serverless', async () => {
    mockStartServices(true);

    const { utils } = renderFlyout(undefined, {
      type: 'elasticsearch',
      name: 'default output',
      id: 'default-output',
      is_default: true,
      is_default_monitoring: true,
      hosts: ['https://default-es-host:443'],
    });

    await waitFor(() => {
      expect(utils.queryByDisplayValue('https://default-es-host:443')).not.toBeNull();
    });

    expect(utils.getByDisplayValue('https://default-es-host:443')).toBeDisabled();
  });

  it('should show default ES hosts when switching from remote ES to ES in serverless', async () => {
    mockStartServices(true);
    jest.spyOn(licenseService, 'isEnterprise').mockReturnValue(true);

    mockedUseFleetStatus.mockReturnValue({
      isLoading: false,
      isReady: true,
      isSecretsStorageEnabled: true,
    } as any);

    const { utils } = renderFlyout(
      {
        type: 'remote_elasticsearch',
        name: 'remote es output',
        id: 'outputR',
        is_default: false,
        is_default_monitoring: false,
        hosts: ['https://remote-host:9200'],
      },
      {
        type: 'elasticsearch',
        name: 'default output',
        id: 'default-output',
        is_default: true,
        is_default_monitoring: true,
        hosts: ['https://default-es-host:443'],
      }
    );

    await waitFor(() => {
      expect(utils.queryByDisplayValue('https://remote-host:9200')).not.toBeNull();
    });

    // Switch type from remote ES to ES
    const typeSelect = utils.getByTestId('settingsOutputsFlyout.typeInput');
    fireEvent.change(typeSelect, { target: { value: 'elasticsearch' } });

    await waitFor(() => {
      expect(utils.queryByDisplayValue('https://default-es-host:443')).not.toBeNull();
    });
  });

  it('should show empty hosts when switching from ES to remote ES in serverless', async () => {
    mockStartServices(true);
    jest.spyOn(licenseService, 'isEnterprise').mockReturnValue(true);

    mockedUseFleetStatus.mockReturnValue({
      isLoading: false,
      isReady: true,
      isSecretsStorageEnabled: true,
    } as any);

    const { utils } = renderFlyout(
      {
        type: 'elasticsearch',
        name: 'es output',
        id: 'output1',
        is_default: false,
        is_default_monitoring: false,
        hosts: ['https://es-host:9200'],
      },
      {
        type: 'elasticsearch',
        name: 'default output',
        id: 'default-output',
        is_default: true,
        is_default_monitoring: true,
        hosts: ['https://default-es-host:443'],
      }
    );

    await waitFor(() => {
      expect(utils.queryByDisplayValue('https://es-host:9200')).not.toBeNull();
    });

    // Switch type from ES to remote ES
    const typeSelect = utils.getByTestId('settingsOutputsFlyout.typeInput');
    fireEvent.change(typeSelect, { target: { value: 'remote_elasticsearch' } });

    // The old ES host should be gone — hosts should be empty for fresh remote ES entry
    await waitFor(() => {
      expect(utils.queryByDisplayValue('https://es-host:9200')).toBeNull();
    });
  });

  describe('OpenTelemetry Exporter section', () => {
    it('should show the OTel exporter configuration section for ES output', async () => {
      const { utils } = renderFlyout({
        type: 'elasticsearch',
        name: 'elasticsearch output',
        id: 'output123',
        is_default: false,
        is_default_monitoring: false,
      });

      expect(utils.queryByText('OpenTelemetry exporter')).not.toBeNull();

      // Expand the accordion to reveal the YAML editor
      fireEvent.click(utils.getByText('OpenTelemetry exporter'));
      expect(utils.queryByLabelText('Advanced YAML configuration')).not.toBeNull();
    });

    it('should not show the OTel exporter section for logstash output', async () => {
      const { utils } = renderFlyout({
        type: 'logstash',
        name: 'logstash output',
        id: 'output123',
        is_default: false,
        is_default_monitoring: false,
      });

      expect(utils.queryByText('OpenTelemetry exporter')).toBeNull();
      expect(utils.queryByLabelText('Advanced YAML Configuration')).toBeNull();
    });

    it('should not show the OTel exporter section for kafka output', async () => {
      const { utils } = renderFlyout({
        type: 'kafka',
        name: 'kafka output',
        id: 'output123',
        is_default: false,
        is_default_monitoring: false,
      });

      expect(utils.queryByText('OpenTelemetry exporter')).toBeNull();
      expect(utils.queryByLabelText('Advanced YAML Configuration')).toBeNull();
    });

    it('should show the OTel exporter configuration section for remote ES output', async () => {
      jest.spyOn(licenseService, 'isEnterprise').mockReturnValue(true);
      jest
        .spyOn(ExperimentalFeaturesService, 'get')
        .mockReturnValue({ enableSyncIntegrationsOnRemote: true } as any);

      const { utils } = renderFlyout({
        type: 'remote_elasticsearch',
        name: 'remote es output',
        id: 'outputR',
        is_default: false,
        is_default_monitoring: false,
      });

      expect(utils.queryByText('OpenTelemetry exporter')).not.toBeNull();

      fireEvent.click(utils.getByText('OpenTelemetry exporter'));
      expect(utils.queryByLabelText('Advanced YAML configuration')).not.toBeNull();
    });

    it('should include otel_exporter_config_yaml in the save payload when creating an ES output', async () => {
      jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({} as any);
      mockedUseFleetStatus.mockReturnValue({
        isLoading: false,
        isReady: true,
        isSecretsStorageEnabled: true,
      } as any);

      const { utils } = renderFlyout({
        type: 'elasticsearch',
        name: 'elasticsearch output',
        id: 'output123',
        is_default: false,
        is_default_monitoring: false,
        hosts: ['http://localhost:9200'],
        otel_exporter_config_yaml: 'flush_interval: 10s',
      });

      // Change a field so the Save button becomes enabled
      fireEvent.change(utils.getByDisplayValue('elasticsearch output'), {
        target: { value: 'updated output name' },
      });

      fireEvent.click(utils.getByText('Save and apply settings'));

      await waitFor(() => {
        expect(mockSendPutOutput).toHaveBeenCalledWith(
          'output123',
          expect.objectContaining({
            otel_exporter_config_yaml: 'flush_interval: 10s',
          })
        );
      });
    });

    it('should send null otel_exporter_config_yaml when the field is empty', async () => {
      jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({} as any);
      mockedUseFleetStatus.mockReturnValue({
        isLoading: false,
        isReady: true,
        isSecretsStorageEnabled: true,
      } as any);

      const { utils } = renderFlyout({
        type: 'elasticsearch',
        name: 'elasticsearch output',
        id: 'output123',
        is_default: false,
        is_default_monitoring: false,
        hosts: ['http://localhost:9200'],
      });

      // Change a field so the Save button becomes enabled
      fireEvent.change(utils.getByDisplayValue('elasticsearch output'), {
        target: { value: 'updated output name' },
      });

      fireEvent.click(utils.getByText('Save and apply settings'));

      await waitFor(() => {
        expect(mockSendPutOutput).toHaveBeenCalledWith(
          'output123',
          expect.objectContaining({
            otel_exporter_config_yaml: null,
          })
        );
      });
    });

    describe('otel_disable_beatsauth save payload', () => {
      const renderEsFlyout = (otelDisableBeatsauth?: boolean | null) => {
        jest.spyOn(ExperimentalFeaturesService, 'get').mockReturnValue({} as any);
        mockedUseFleetStatus.mockReturnValue({
          isLoading: false,
          isReady: true,
          isSecretsStorageEnabled: true,
        } as any);

        return renderFlyout({
          type: 'elasticsearch',
          name: 'elasticsearch output',
          id: 'output123',
          is_default: false,
          is_default_monitoring: false,
          hosts: ['http://localhost:9200'],
          ...(otelDisableBeatsauth !== undefined
            ? { otel_disable_beatsauth: otelDisableBeatsauth }
            : {}),
        }).utils;
      };

      const changeNameAndSave = (utils: ReturnType<typeof renderEsFlyout>) => {
        fireEvent.change(utils.getByDisplayValue('elasticsearch output'), {
          target: { value: 'updated output name' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));
      };

      it('should send null when the toggle was not touched and the output has it unset', async () => {
        const utils = renderEsFlyout();
        changeNameAndSave(utils);

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'output123',
            expect.objectContaining({ otel_disable_beatsauth: null })
          );
        });
      });

      it.each([true, false])(
        'should re-save the stored %s value when the toggle was not touched',
        async (stored) => {
          const utils = renderEsFlyout(stored);
          changeNameAndSave(utils);

          await waitFor(() => {
            expect(mockSendPutOutput).toHaveBeenCalledWith(
              'output123',
              expect.objectContaining({ otel_disable_beatsauth: stored })
            );
          });
        }
      );

      it('should send true when the toggle is turned on', async () => {
        const utils = renderEsFlyout();
        fireEvent.click(utils.getByText('OpenTelemetry exporter'));
        fireEvent.click(utils.getByTestId('settingsOutputsFlyout.otelDisableBeatsauthToggle'));
        changeNameAndSave(utils);

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'output123',
            expect.objectContaining({ otel_disable_beatsauth: true })
          );
        });
      });

      it('should send false when the toggle is turned on and then off', async () => {
        const utils = renderEsFlyout();
        fireEvent.click(utils.getByText('OpenTelemetry exporter'));
        const toggle = utils.getByTestId('settingsOutputsFlyout.otelDisableBeatsauthToggle');
        fireEvent.click(toggle);
        fireEvent.click(toggle);
        changeNameAndSave(utils);

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'output123',
            expect.objectContaining({ otel_disable_beatsauth: false })
          );
        });
      });
    });

    it.each([
      {
        type: 'elasticsearch' as const,
        outputId: 'outputE',
        outputName: 'elasticsearch output',
        extra: { hosts: ['http://localhost:9200'] },
      },
      {
        type: 'remote_elasticsearch' as const,
        outputId: 'outputR',
        outputName: 'remote es output',
        extra: { hosts: ['https://remote-es:9200'], service_token: 'remote-token' },
      },
    ])(
      'should block saving a $type output when otel_exporter_config_yaml is invalid YAML',
      async ({ type, outputId, outputName, extra }) => {
        jest.spyOn(licenseService, 'isEnterprise').mockReturnValue(true);
        jest
          .spyOn(ExperimentalFeaturesService, 'get')
          .mockReturnValue({ enableSyncIntegrationsOnRemote: true } as any);
        mockedUseFleetStatus.mockReturnValue({
          isLoading: false,
          isReady: true,
          isSecretsStorageEnabled: true,
        } as any);

        const { utils } = renderFlyout({
          type,
          name: outputName,
          id: outputId,
          is_default: false,
          is_default_monitoring: false,
          // Invalid YAML — unbalanced brackets cause the parser to throw
          otel_exporter_config_yaml: 'foo: [bar',
          ...extra,
        } as Output);

        // The yaml parser used by validators is loaded asynchronously via
        // useYaml — wait until it has been picked up so that
        // createValidateYamlConfig is wired to the real parser before save.
        await waitFor(() => {
          expect(utils.queryByText('OpenTelemetry exporter')).not.toBeNull();
        });
        await new Promise((resolve) => setTimeout(resolve, 50));

        fireEvent.change(utils.getByDisplayValue(outputName), {
          target: { value: `${outputName} updated` },
        });

        fireEvent.click(utils.getByText('Save and apply settings'));

        // Submit must NOT be called because invalid OTel exporter YAML must
        // block save for both ES and remote ES outputs.
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(mockSendPutOutput).not.toHaveBeenCalled();
      }
    );

    it('should include otel_exporter_config_yaml in the save payload when editing a remote ES output', async () => {
      jest.spyOn(licenseService, 'isEnterprise').mockReturnValue(true);
      jest
        .spyOn(ExperimentalFeaturesService, 'get')
        .mockReturnValue({ enableSyncIntegrationsOnRemote: true } as any);
      mockedUseFleetStatus.mockReturnValue({
        isLoading: false,
        isReady: true,
        isSecretsStorageEnabled: true,
      } as any);

      const { utils } = renderFlyout({
        type: 'remote_elasticsearch',
        name: 'remote es output',
        id: 'outputR',
        is_default: false,
        is_default_monitoring: false,
        hosts: ['https://remote-es:9200'],
        service_token: 'remote-token',
        otel_exporter_config_yaml: 'flush_interval: 10s',
      });

      // Change a field so the Save button becomes enabled
      fireEvent.change(utils.getByDisplayValue('remote es output'), {
        target: { value: 'updated remote output name' },
      });

      fireEvent.click(utils.getByText('Save and apply settings'));

      await waitFor(() => {
        expect(mockSendPutOutput).toHaveBeenCalledWith(
          'outputR',
          expect.objectContaining({
            otel_exporter_config_yaml: 'flush_interval: 10s',
          })
        );
      });
    });
  });

  describe('OTLP output', () => {
    const storedQueue = {
      enabled: true,
      num_consumers: 4,
      queue_size: 500,
      sizer: 'items' as const,
      wait_for_result: true,
      block_on_overflow: true,
      batch: {
        flush_timeout: '2s',
        min_size: 100,
        max_size: 200,
        sizer: 'items' as const,
        partition: { metadata_keys: ['tenant', 'env'] },
      },
    };
    const storedRetry = {
      enabled: true,
      initial_interval: '2s',
      randomization_factor: 0.3,
      multiplier: 2,
      max_interval: '1m',
      max_elapsed_time: '10m',
    };

    const otlpOutput: Output = {
      id: 'outputOtlp',
      name: 'otlp output',
      type: 'otlp',
      is_default: false,
      is_default_monitoring: false,
      otlp_exporter: {
        protocol: 'grpc',
        endpoint: 'collector.example.com:4317',
        compression: 'zstd',
        timeout: '10s',
        headers: { 'x-tenant': 'acme' },
        balancer_name: 'pick_first',
        keepalive: { time: '30s', timeout: '5s', permit_without_stream: true },
        read_buffer_size: 1024,
        write_buffer_size: 2048,
        wait_for_ready: true,
        user_agent: 'my-agent',
        authority: 'collector.internal',
        sending_queue: storedQueue,
        retry_on_failure: storedRetry,
      },
    };

    const selectOtlpType = (utils: ReturnType<typeof renderFlyout>['utils']) =>
      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.typeInput'), {
        target: { value: 'otlp' },
      });

    const clear = (utils: ReturnType<typeof renderFlyout>['utils'], testSubj: string) =>
      fireEvent.change(utils.getByTestId(`settingsOutputsFlyout.${testSubj}`), {
        target: { value: '' },
      });

    beforeEach(() => {
      mockUseOtlpOutputEnabled.mockReturnValue(true);
      mockSendPutOutput.mockResolvedValue({ data: {} } as any);
      mockSendPostOutput.mockResolvedValue({ data: {} } as any);
    });

    it('should not offer the OTLP type when the feature flag is off', () => {
      mockUseOtlpOutputEnabled.mockReturnValue(false);
      const { utils } = renderFlyout();

      expect(
        within(utils.getByTestId('settingsOutputsFlyout.typeInput')).queryByText('OTLP')
      ).toBeNull();
    });

    it('should offer the OTLP type when the feature flag is on', () => {
      const { utils } = renderFlyout();

      expect(
        within(utils.getByTestId('settingsOutputsFlyout.typeInput')).queryByText('OTLP')
      ).not.toBeNull();
    });

    it('should render the core and gRPC fields, without the beats or OpenTelemetry exporter settings', () => {
      const { utils } = renderFlyout();
      selectOtlpType(utils);

      [
        'otlpEndpointInput',
        'otlpCompressionInput',
        'otlpTimeoutInput',
        'otlpHeaderName0',
        'otlpBalancerNameInput',
        'otlpKeepaliveTimeInput',
        'otlpKeepaliveTimeoutInput',
        'otlpKeepalivePermitWithoutStreamInput',
        'otlpReadBufferSizeInput',
        'otlpWriteBufferSizeInput',
        'otlpWaitForReadyInput',
        'otlpUserAgentInput',
        'otlpAuthorityInput',
      ].forEach((testSubj) =>
        expect(utils.queryByTestId(`settingsOutputsFlyout.${testSubj}`)).not.toBeNull()
      );

      expect(utils.queryByText('OpenTelemetry exporter')).toBeNull();
      expect(utils.queryByTestId('settingsOutputsFlyout.proxyIdInput')).toBeNull();
      expect(utils.queryByTestId('settingsOutputsFlyout.yamlConfigInput')).toBeNull();
      expect(utils.queryByText(/Make this output the default for/)).toBeNull();
    });

    it('should show the OTel spec defaults, and link to the versioned specs once per section', () => {
      const { utils } = renderFlyout();
      selectOtlpType(utils);

      expect(utils.getByText('Timeout (optional)').closest('.euiFormRow')?.textContent).toContain(
        'Default: 5s.'
      );
      // the settings do not link to the spec one by one
      expect(
        utils.getByText('Timeout (optional)').closest('.euiFormRow')?.querySelector('a')
      ).toBeNull();

      [
        ['otlpExporter', '/exporter/otlpexporter/README.md'],
        ['otlpHttpExporter', '/exporter/otlphttpexporter/README.md'],
        ['exporterHelper', '/exporter/exporterhelper/README.md'],
        ['configGrpc', '/config/configgrpc/README.md'],
      ].forEach(([spec, path]) => {
        const links = utils.getAllByTestId(`settingsOutputsFlyout.otlpSpecLink.${spec}`);
        links.forEach((link) =>
          expect(link.getAttribute('href')).toBe(
            `https://github.com/open-telemetry/opentelemetry-collector/blob/v0.155.0${path}`
          )
        );
      });
      expect(utils.getAllByTestId('settingsOutputsFlyout.otlpSpecLink.configGrpc')).toHaveLength(1);
    });

    it('should require the endpoint', async () => {
      const { utils } = renderFlyout();
      selectOtlpType(utils);
      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
        target: { value: 'otlp' },
      });

      expect(utils.getByTestId('saveApplySettingsBtn')).toBeDisabled();
    });

    it('should validate a field when leaving it and disable saving while it is invalid', async () => {
      const { utils } = renderFlyout(otlpOutput);
      const saveButton = utils.getByTestId('saveApplySettingsBtn');
      const timeoutInput = utils.getByTestId('settingsOutputsFlyout.otlpTimeoutInput');

      fireEvent.change(timeoutInput, { target: { value: '5 seconds' } });
      fireEvent.blur(timeoutInput);

      expect(utils.getByText('Specify a duration such as 500ms, 5s, 1m30s')).toBeInTheDocument();
      expect(saveButton).toBeDisabled();

      fireEvent.change(timeoutInput, { target: { value: '5s' } });

      expect(utils.queryByText('Specify a duration such as 500ms, 5s, 1m30s')).toBeNull();
      expect(saveButton).not.toBeDisabled();

      const writeBufferSizeInput = utils.getByTestId(
        'settingsOutputsFlyout.otlpWriteBufferSizeInput'
      );
      fireEvent.change(writeBufferSizeInput, { target: { value: '-1' } });
      fireEvent.blur(writeBufferSizeInput);

      expect(utils.getByText('Specify a whole number of bytes, 0 or more')).toBeInTheDocument();
      expect(saveButton).toBeDisabled();
    });

    it('should validate durations and buffer sizes', async () => {
      const { utils } = renderFlyout(otlpOutput);
      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpTimeoutInput'), {
        target: { value: 'ten seconds' },
      });
      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpReadBufferSizeInput'), {
        target: { value: '-1' },
      });
      fireEvent.click(utils.getByText('Save and apply settings'));

      await waitFor(() => {
        expect(utils.getByText('Specify a duration such as 500ms, 5s, 1m30s')).toBeInTheDocument();
        expect(utils.getByText('Specify a whole number of bytes, 0 or more')).toBeInTheDocument();
      });
      expect(mockSendPutOutput).not.toHaveBeenCalled();
    });

    it('should create an OTLP output with the gRPC protocol', async () => {
      const { utils } = renderFlyout();
      selectOtlpType(utils);
      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
        target: { value: 'my otlp' },
      });
      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpEndpointInput'), {
        target: { value: ' collector.example.com:4317 ' },
      });
      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpHeaderName0'), {
        target: { value: 'x-tenant' },
      });
      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpHeaderValue0'), {
        target: { value: 'acme' },
      });
      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpKeepaliveTimeInput'), {
        target: { value: '30s' },
      });
      fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpKeepaliveTimeInput'));
      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpWriteBufferSizeInput'), {
        target: { value: '4096' },
      });
      fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpWriteBufferSizeInput'));
      fireEvent.click(utils.getByText('Save and apply settings'));

      await waitFor(() => {
        expect(mockSendPostOutput).toHaveBeenCalledWith({
          name: 'my otlp',
          type: 'otlp',
          is_default: false,
          is_default_monitoring: false,
          otlp_exporter: {
            protocol: 'grpc',
            endpoint: 'collector.example.com:4317',
            compression: 'gzip',
            timeout: null,
            headers: { 'x-tenant': 'acme' },
            balancer_name: null,
            keepalive: { time: '30s', timeout: null, permit_without_stream: false },
            read_buffer_size: null,
            write_buffer_size: 4096,
            wait_for_ready: false,
            user_agent: null,
            authority: null,
            retry_on_failure: null,
          },
        });
      });
    });

    it('should load the stored settings and send them back on update', async () => {
      const { utils } = renderFlyout(otlpOutput);
      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
        target: { value: 'otlp output updated' },
      });
      fireEvent.click(utils.getByText('Save and apply settings'));

      await waitFor(() => {
        expect(mockSendPutOutput).toHaveBeenCalledWith(
          'outputOtlp',
          expect.objectContaining({
            name: 'otlp output updated',
            otlp_exporter: otlpOutput.otlp_exporter,
          })
        );
      });
    });

    describe('authentication', () => {
      const otlpOutputWithAuth: Output = {
        ...otlpOutput,
        auth: { type: 'auth_header', scheme: 'bearer_token' },
        secrets: { auth: { credential: { id: 'credential-secret-id' } } },
      } as Output;

      it('should create an OTLP output with a custom header', async () => {
        const { utils } = renderFlyout();
        selectOtlpType(utils);
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
          target: { value: 'my otlp' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpEndpointInput'), {
          target: { value: 'collector.example.com:4317' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthTypeInput'), {
          target: { value: 'custom_header' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthHeaderNameInput'), {
          target: { value: 'x-api-key' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthCredentialInput'), {
          target: { value: 'my-key' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPostOutput).toHaveBeenCalledWith(
            expect.objectContaining({
              auth: { type: 'custom_header', name: 'x-api-key' },
              secrets: { auth: { credential: 'my-key' } },
            })
          );
        });
      });

      it('should trim the credential', async () => {
        const { utils } = renderFlyout();
        selectOtlpType(utils);
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
          target: { value: 'my otlp' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpEndpointInput'), {
          target: { value: 'collector.example.com:4317' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthTypeInput'), {
          target: { value: 'auth_header' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthCredentialInput'), {
          target: { value: ' my-token ' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPostOutput).toHaveBeenCalledWith(
            expect.objectContaining({ secrets: { auth: { credential: 'my-token' } } })
          );
        });
      });

      it('should show an error on a header that the authentication sets', async () => {
        const { utils } = renderFlyout();
        selectOtlpType(utils);
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
          target: { value: 'my otlp' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpEndpointInput'), {
          target: { value: 'collector.example.com:4317' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpHeaderName0'), {
          target: { value: 'X-Api-Key' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpHeaderValue0'), {
          target: { value: 'value' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthTypeInput'), {
          target: { value: 'custom_header' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthHeaderNameInput'), {
          target: { value: 'x-api-key' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthCredentialInput'), {
          target: { value: 'my-key' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(
            utils.getByText('The X-Api-Key header is set by the authentication')
          ).toBeInTheDocument();
        });
        expect(mockSendPostOutput).not.toHaveBeenCalled();
      });

      it('should require a credential', async () => {
        const { utils } = renderFlyout();
        selectOtlpType(utils);
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
          target: { value: 'my otlp' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpEndpointInput'), {
          target: { value: 'collector.example.com:4317' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthTypeInput'), {
          target: { value: 'auth_header' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(utils.getByText('Credential is required')).toBeInTheDocument();
        });
        expect(mockSendPostOutput).not.toHaveBeenCalled();
      });

      it('should keep the stored credential when it is not edited', async () => {
        const { utils } = renderFlyout(otlpOutputWithAuth);
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
          target: { value: 'otlp output updated' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalled();
        });
        const payload = mockSendPutOutput.mock.calls[0][1] as any;
        expect(payload.auth).toEqual({ type: 'auth_header', scheme: 'bearer_token' });
        expect(payload.secrets).toBeUndefined();
      });

      it('should keep Save disabled for an output that is not edited', () => {
        expect(
          renderFlyout(otlpOutputWithAuth).utils.getByTestId('saveApplySettingsBtn')
        ).toBeDisabled();
      });

      it('should keep Save disabled for an output without authentication that is not edited', () => {
        expect(renderFlyout(otlpOutput).utils.getByTestId('saveApplySettingsBtn')).toBeDisabled();
      });

      it('should require removing the authentication when a signal is sent to the managed OTLP endpoint', async () => {
        mockStartServices(false, 'https://managed-otlp.ingest.elastic.cloud');
        const { utils } = renderFlyoutAllowingManagedOtlp({
          ...otlpOutputWithAuth,
          otlp_exporter: {
            protocol: 'http/protobuf',
            endpoint: 'https://collector.example.com:4318',
          },
        } as Output);
        fireEvent.click(utils.getByTestId('settingsOutputsFlyout.otlpLogsEndpointToggle'));
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpLogsEndpointInput'), {
          target: { value: 'https://managed-otlp.ingest.elastic.cloud/v1/logs' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(
            utils.getByText(/The managed OTLP endpoint is authenticated by Fleet/)
          ).toBeInTheDocument();
        });
        expect(mockSendPutOutput).not.toHaveBeenCalled();

        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthTypeInput'), {
          target: { value: 'none' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalled();
        });
        expect((mockSendPutOutput.mock.calls[0][1] as any).auth).toBeNull();
      });

      it('should drop a replacement credential when the authentication is turned off and on', async () => {
        const { utils } = renderFlyout(otlpOutputWithAuth);
        fireEvent.click(utils.getByText('Replace Credential'));
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthCredentialInput'), {
          target: { value: 'unseen-credential' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthTypeInput'), {
          target: { value: 'none' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthTypeInput'), {
          target: { value: 'auth_header' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalled();
        });
        const payload = mockSendPutOutput.mock.calls[0][1] as any;
        expect(payload.auth).toEqual({ type: 'auth_header', scheme: 'bearer_token' });
        expect(payload.secrets).toBeUndefined();
      });

      it('should restore the saved credential when a blank replacement is discarded', async () => {
        const { utils } = renderFlyout(otlpOutputWithAuth);
        fireEvent.click(utils.getByText('Replace Credential'));
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthTypeInput'), {
          target: { value: 'none' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthTypeInput'), {
          target: { value: 'auth_header' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
          target: { value: 'otlp output updated' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalled();
        });
        const payload = mockSendPutOutput.mock.calls[0][1] as any;
        expect(payload.auth).toEqual({ type: 'auth_header', scheme: 'bearer_token' });
        expect(payload.secrets).toBeUndefined();
      });

      it('should reject a custom header that gRPC cannot send as metadata', async () => {
        const { utils } = renderFlyout(otlpOutputWithAuth);
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthTypeInput'), {
          target: { value: 'custom_header' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthHeaderNameInput'), {
          target: { value: 'x-api+key' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(
            utils.getByText(/With gRPC, the header name can only contain letters/)
          ).toBeInTheDocument();
        });
        expect(mockSendPutOutput).not.toHaveBeenCalled();
      });

      it('should remove the stored authentication when None is selected', async () => {
        const { utils } = renderFlyout(otlpOutputWithAuth);
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthTypeInput'), {
          target: { value: 'none' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalled();
        });
        const payload = mockSendPutOutput.mock.calls[0][1] as any;
        expect(payload.auth).toBeNull();
        expect(payload.secrets).toBeUndefined();
      });

      describe('Azure', () => {
        const httpExporter = {
          protocol: 'http/protobuf',
          endpoint: 'https://collector.example.com:4318',
        };
        const otlpOutputWithAzureAuth: Output = {
          ...otlpOutput,
          otlp_exporter: httpExporter,
          auth: {
            type: 'azure',
            azure_auth_method: 'service_principal',
            tenant_id: 'my-tenant',
            client_id: 'my-client',
            scopes: ['https://monitor.azure.com/.default'],
          },
          secrets: { auth: { azure_client_secret: { id: 'client-secret-id' } } },
        } as Output;

        const fillHttpOutput = (utils: ReturnType<typeof renderFlyout>['utils']) => {
          selectOtlpType(utils);
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
            target: { value: 'my otlp' },
          });
          fireEvent.click(utils.getByLabelText('HTTP/Protobuf'));
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpEndpointInput'), {
            target: { value: 'https://collector.example.com:4318' },
          });
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthTypeInput'), {
            target: { value: 'azure' },
          });
        };

        it('should create an OTLP output with a managed identity', async () => {
          const { utils } = renderFlyout();
          fillHttpOutput(utils);
          expect(
            utils.queryByTestId('settingsOutputsFlyout.otlpAzureTenantIdInput')
          ).not.toBeInTheDocument();
          expect(
            utils.queryByTestId('settingsOutputsFlyout.otlpAzureClientSecretInput')
          ).not.toBeInTheDocument();
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAzureClientIdInput'), {
            target: { value: ' my-identity ' },
          });
          fireEvent.click(utils.getByText('Save and apply settings'));

          await waitFor(() => {
            expect(mockSendPostOutput).toHaveBeenCalled();
          });
          const payload = mockSendPostOutput.mock.calls[0][0] as any;
          expect(payload.auth).toEqual({
            type: 'azure',
            azure_auth_method: 'managed_identity',
            client_id: 'my-identity',
          });
          expect(payload.secrets).toBeUndefined();
        });

        it('should create an OTLP output with a service principal', async () => {
          const { utils } = renderFlyout();
          fillHttpOutput(utils);
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAzureAuthMethodInput'), {
            target: { value: 'service_principal' },
          });
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAzureTenantIdInput'), {
            target: { value: 'my-tenant' },
          });
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAzureClientIdInput'), {
            target: { value: 'my-client' },
          });
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAzureClientSecretInput'), {
            target: { value: ' my-secret\n' },
          });
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAzureScopeInput'), {
            target: { value: 'https://monitor.azure.com/.default' },
          });
          fireEvent.click(utils.getByText('Save and apply settings'));

          await waitFor(() => {
            expect(mockSendPostOutput).toHaveBeenCalledWith(
              expect.objectContaining({
                auth: {
                  type: 'azure',
                  azure_auth_method: 'service_principal',
                  tenant_id: 'my-tenant',
                  client_id: 'my-client',
                  scopes: ['https://monitor.azure.com/.default'],
                },
                secrets: { auth: { azure_client_secret: 'my-secret' } },
              })
            );
          });
        });

        it('should require the settings of a service principal', async () => {
          const { utils } = renderFlyout();
          fillHttpOutput(utils);
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAzureAuthMethodInput'), {
            target: { value: 'service_principal' },
          });
          fireEvent.click(utils.getByText('Save and apply settings'));

          await waitFor(() => {
            expect(utils.getByText('Tenant ID is required')).toBeInTheDocument();
          });
          expect(utils.getByText('Client ID is required')).toBeInTheDocument();
          expect(utils.getByText('Client secret is required')).toBeInTheDocument();
          expect(mockSendPostOutput).not.toHaveBeenCalled();
        });

        it('should clear the settings when the method is changed', () => {
          const { utils } = renderFlyout(otlpOutputWithAzureAuth);
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAzureAuthMethodInput'), {
            target: { value: 'managed_identity' },
          });
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAzureAuthMethodInput'), {
            target: { value: 'service_principal' },
          });
          expect(utils.getByTestId('settingsOutputsFlyout.otlpAzureTenantIdInput')).toHaveValue('');
          expect(utils.getByTestId('settingsOutputsFlyout.otlpAzureClientIdInput')).toHaveValue('');
        });

        it('should not allow selecting Azure with gRPC', () => {
          const { utils } = renderFlyout();
          selectOtlpType(utils);
          expect(
            utils.getByRole('option', { name: 'Azure (requires HTTP/Protobuf)' })
          ).toBeDisabled();
        });

        it('should show an error when gRPC is selected with Azure', async () => {
          const { utils } = renderFlyout(otlpOutputWithAzureAuth);
          fireEvent.click(utils.getByLabelText('gRPC'));
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpEndpointInput'), {
            target: { value: 'collector.example.com:4317' },
          });

          expect(
            utils.getByText(/Azure authentication requires the HTTP\/Protobuf protocol/)
          ).toBeInTheDocument();
          fireEvent.click(utils.getByText('Save and apply settings'));
          // let the submit handler run before checking that it did not save
          await act(async () => {});
          expect(mockSendPutOutput).not.toHaveBeenCalled();

          // the same output saves once the protocol is HTTP/Protobuf again
          fireEvent.click(utils.getByLabelText('HTTP/Protobuf'));
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpEndpointInput'), {
            target: { value: 'https://collector.example.com:4318' },
          });
          fireEvent.click(utils.getByText('Save and apply settings'));
          await waitFor(() => {
            expect(mockSendPutOutput).toHaveBeenCalled();
          });
        });

        it('should drop a replacement client secret when another output type is selected', async () => {
          const { utils } = renderFlyout(otlpOutputWithAzureAuth);
          fireEvent.click(utils.getByText('Replace Client secret'));
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAzureClientSecretInput'), {
            target: { value: 'unseen-secret' },
          });
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.typeInput'), {
            target: { value: 'elasticsearch' },
          });
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.typeInput'), {
            target: { value: 'otlp' },
          });
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
            target: { value: 'otlp output updated' },
          });
          fireEvent.click(utils.getByText('Save and apply settings'));

          await waitFor(() => {
            expect(mockSendPutOutput).toHaveBeenCalled();
          });
          expect((mockSendPutOutput.mock.calls[0][1] as any).secrets).toBeUndefined();
        });

        it.each(['http://collector.example.com:4318', 'https://', 'https:/collector.example.com'])(
          'should show an error for the endpoint %s',
          (endpoint) => {
            const { utils } = renderFlyout(otlpOutputWithAzureAuth);
            fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpEndpointInput'), {
              target: { value: endpoint },
            });

            expect(
              utils.getByText(/Azure authentication requires https:\/\/ endpoints/)
            ).toBeInTheDocument();
          }
        );

        it('should ignore a blank signal endpoint, which is sent as unset', () => {
          const { utils } = renderFlyout(otlpOutputWithAzureAuth);
          fireEvent.click(utils.getByTestId('settingsOutputsFlyout.otlpLogsEndpointToggle'));
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpLogsEndpointInput'), {
            target: { value: '  ' },
          });

          expect(
            utils.queryByText(/Azure authentication requires https:\/\/ endpoints/)
          ).not.toBeInTheDocument();
        });

        it('should not save Azure while the server certificate is not verified', async () => {
          const { utils } = renderFlyout(otlpOutputWithAzureAuth);
          fireEvent.click(
            utils.getByTestId('settingsOutputsFlyout.otlpTlsInsecureSkipVerifyInput')
          );

          expect(
            utils.getByText(/Azure authentication requires the server certificate to be verified/)
          ).toBeInTheDocument();
          fireEvent.click(utils.getByText('Save and apply settings'));
          // let the submit handler run before checking that it did not save
          await act(async () => {});
          expect(mockSendPutOutput).not.toHaveBeenCalled();
        });

        it('should send a managed identity without the service principal settings', async () => {
          const { utils } = renderFlyout(otlpOutputWithAzureAuth);
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAzureAuthMethodInput'), {
            target: { value: 'managed_identity' },
          });
          fireEvent.click(utils.getByText('Save and apply settings'));

          await waitFor(() => {
            expect(mockSendPutOutput).toHaveBeenCalled();
          });
          const payload = mockSendPutOutput.mock.calls[0][1] as any;
          // the server removes the settings and the client secret that the update leaves out
          expect(payload.auth).toEqual({
            type: 'azure',
            azure_auth_method: 'managed_identity',
            scopes: ['https://monitor.azure.com/.default'],
          });
          expect(payload.secrets).toBeUndefined();
        });

        it('should not save a signal endpoint that is not https', async () => {
          const { utils } = renderFlyout(otlpOutputWithAzureAuth);
          fireEvent.click(utils.getByTestId('settingsOutputsFlyout.otlpTracesEndpointToggle'));
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpTracesEndpointInput'), {
            target: { value: 'http://collector.example.com:4318/v1/traces' },
          });

          expect(
            utils.getByText(/Change the Traces endpoint to an https:\/\/ URL/)
          ).toBeInTheDocument();
          fireEvent.click(utils.getByText('Save and apply settings'));
          // let the submit handler run before checking that it did not save
          await act(async () => {});
          expect(mockSendPutOutput).not.toHaveBeenCalled();
        });

        it('should show an error on an Authorization header, that Azure sets', async () => {
          const { utils } = renderFlyout(otlpOutputWithAzureAuth);
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpHeaderName0'), {
            target: { value: 'authorization' },
          });
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpHeaderValue0'), {
            target: { value: 'Bearer abc' },
          });
          fireEvent.click(utils.getByText('Save and apply settings'));

          await waitFor(() => {
            expect(
              utils.getByText('The authorization header is set by the authentication')
            ).toBeInTheDocument();
          });
          expect(mockSendPutOutput).not.toHaveBeenCalled();
        });

        it('should keep the stored client secret when it is not edited', async () => {
          const { utils } = renderFlyout(otlpOutputWithAzureAuth);
          expect(utils.getByTestId('settingsOutputsFlyout.otlpAzureTenantIdInput')).toHaveValue(
            'my-tenant'
          );
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
            target: { value: 'otlp output updated' },
          });
          fireEvent.click(utils.getByText('Save and apply settings'));

          await waitFor(() => {
            expect(mockSendPutOutput).toHaveBeenCalled();
          });
          const payload = mockSendPutOutput.mock.calls[0][1] as any;
          expect(payload.auth).toEqual((otlpOutputWithAzureAuth as any).auth);
          expect(payload.secrets).toBeUndefined();
        });

        it('should send the credential when switching from Azure to a header', async () => {
          const { utils } = renderFlyout(otlpOutputWithAzureAuth);
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthTypeInput'), {
            target: { value: 'auth_header' },
          });
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpAuthCredentialInput'), {
            target: { value: 'my-key' },
          });
          fireEvent.click(utils.getByText('Save and apply settings'));

          await waitFor(() => {
            expect(mockSendPutOutput).toHaveBeenCalled();
          });
          const payload = mockSendPutOutput.mock.calls[0][1] as any;
          expect(payload.auth).toEqual({ type: 'auth_header', scheme: 'api_key' });
          expect(payload.secrets).toEqual({ auth: { credential: 'my-key' } });
        });
      });
    });

    it('should send null for the cleared settings so the stored values are unset', async () => {
      const { utils } = renderFlyout(otlpOutput);
      [
        'otlpTimeoutInput',
        'otlpBalancerNameInput',
        'otlpKeepaliveTimeInput',
        'otlpKeepaliveTimeoutInput',
        'otlpReadBufferSizeInput',
        'otlpWriteBufferSizeInput',
        'otlpUserAgentInput',
        'otlpAuthorityInput',
        'otlpHeaderName0',
        'otlpHeaderValue0',
      ].forEach((testSubj) => clear(utils, testSubj));
      fireEvent.click(
        utils.getByTestId('settingsOutputsFlyout.otlpKeepalivePermitWithoutStreamInput')
      );
      fireEvent.click(utils.getByText('Save and apply settings'));

      await waitFor(() => {
        expect(mockSendPutOutput).toHaveBeenCalledWith(
          'outputOtlp',
          expect.objectContaining({
            otlp_exporter: {
              protocol: 'grpc',
              endpoint: 'collector.example.com:4317',
              compression: 'zstd',
              timeout: null,
              headers: null,
              balancer_name: null,
              keepalive: null,
              read_buffer_size: null,
              write_buffer_size: null,
              wait_for_ready: true,
              user_agent: null,
              authority: null,
              sending_queue: storedQueue,
              retry_on_failure: storedRetry,
            },
          })
        );
      });
    });

    it('should keep the keepalive block while one of its settings is set', async () => {
      const { utils } = renderFlyout(otlpOutput);
      clear(utils, 'otlpKeepaliveTimeInput');
      fireEvent.click(utils.getByText('Save and apply settings'));

      await waitFor(() => {
        expect(mockSendPutOutput).toHaveBeenCalledWith(
          'outputOtlp',
          expect.objectContaining({
            otlp_exporter: expect.objectContaining({
              keepalive: { time: null, timeout: '5s', permit_without_stream: true },
            }),
          })
        );
      });
    });

    describe('sending queue and retry', () => {
      const QUEUE_TEXT_FIELDS = [
        'otlpQueueNumConsumersInput',
        'otlpQueueSizeInput',
        'otlpBatchFlushTimeoutInput',
        'otlpBatchMinSizeInput',
        'otlpBatchMaxSizeInput',
        'otlpBatchMetadataKeysInput',
      ];
      const RETRY_TEXT_FIELDS = [
        'otlpRetryInitialIntervalInput',
        'otlpRetryRandomizationFactorInput',
        'otlpRetryMultiplierInput',
        'otlpRetryMaxIntervalInput',
        'otlpRetryMaxElapsedTimeInput',
      ];

      const isExpanded = (utils: ReturnType<typeof renderFlyout>['utils'], testSubj: string) =>
        utils
          .getByTestId(`settingsOutputsFlyout.${testSubj}`)
          .querySelector('button[aria-expanded]')
          ?.getAttribute('aria-expanded') === 'true';

      const value = (utils: ReturnType<typeof renderFlyout>['utils'], testSubj: string) =>
        (utils.getByTestId(`settingsOutputsFlyout.${testSubj}`) as HTMLInputElement).value;

      const setValue = (
        utils: ReturnType<typeof renderFlyout>['utils'],
        testSubj: string,
        newValue: string
      ) =>
        fireEvent.change(utils.getByTestId(`settingsOutputsFlyout.${testSubj}`), {
          target: { value: newValue },
        });

      const click = (utils: ReturnType<typeof renderFlyout>['utils'], testSubj: string) =>
        fireEvent.click(utils.getByTestId(`settingsOutputsFlyout.${testSubj}`));

      it('should render both sections collapsed for a new output', () => {
        const { utils } = renderFlyout();
        selectOtlpType(utils);

        expect(isExpanded(utils, 'otlpSendingQueueSettings')).toBe(false);
        expect(isExpanded(utils, 'otlpRetrySettings')).toBe(false);
      });

      it('should expand the sections of an output that has stored settings', () => {
        const { utils } = renderFlyout(otlpOutput);

        expect(isExpanded(utils, 'otlpSendingQueueSettings')).toBe(true);
        expect(isExpanded(utils, 'otlpRetrySettings')).toBe(true);
      });

      it('should keep the sections collapsed for an output without queue and retry settings', () => {
        const { utils } = renderFlyout({
          ...otlpOutput,
          otlp_exporter: {
            protocol: 'grpc',
            endpoint: 'collector.example.com:4317',
          },
        } as Output);

        expect(isExpanded(utils, 'otlpSendingQueueSettings')).toBe(false);
        expect(isExpanded(utils, 'otlpRetrySettings')).toBe(false);
        expect(value(utils, 'otlpQueueSizeInput')).toBe('');
      });

      it('should leave the settings of a new output empty, with batching off', () => {
        const { utils } = renderFlyout();
        selectOtlpType(utils);

        // the batch settings are hidden while batching is off
        ['otlpQueueNumConsumersInput', 'otlpQueueSizeInput'].forEach((testSubj) =>
          expect(value(utils, testSubj)).toBe('')
        );
        expect(value(utils, 'otlpQueueSizerInput')).toBe('requests');
        expect(utils.getByTestId('settingsOutputsFlyout.otlpQueueEnabledInput')).toBeChecked();
        expect(
          utils.getByTestId('settingsOutputsFlyout.otlpQueueBlockOnOverflowInput')
        ).not.toBeChecked();
        expect(utils.getByTestId('settingsOutputsFlyout.otlpBatchEnabledInput')).not.toBeChecked();
        RETRY_TEXT_FIELDS.forEach((testSubj) => expect(value(utils, testSubj)).toBe(''));
        expect(utils.getByTestId('settingsOutputsFlyout.otlpRetryEnabledInput')).toBeChecked();
        expect(isExpanded(utils, 'otlpSendingQueueSettings')).toBe(false);
      });

      describe('managed OTLP endpoint is unsupported', () => {
        const MANAGED_URL = 'https://managed.example.com';
        const UNSUPPORTED = /The managed OTLP endpoint is currently unsupported/;

        it('should not save a new output with the managed endpoint', async () => {
          mockStartServices(false, MANAGED_URL);
          const { utils } = renderFlyout();
          selectOtlpType(utils);
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
            target: { value: 'managed otlp' },
          });
          setValue(utils, 'otlpEndpointInput', 'managed.example.com:443');
          fireEvent.click(utils.getByText('Save and apply settings'));

          await waitFor(() => expect(utils.getByText(UNSUPPORTED)).toBeInTheDocument());
          expect(mockSendPostOutput).not.toHaveBeenCalled();
        });

        it('should save an output with an endpoint that is not the managed one', async () => {
          mockStartServices(false, MANAGED_URL);
          const { utils } = renderFlyout();
          selectOtlpType(utils);
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
            target: { value: 'my gateway' },
          });
          setValue(utils, 'otlpEndpointInput', 'gateway.example.com:4317');
          fireEvent.click(utils.getByText('Save and apply settings'));

          await waitFor(() => expect(mockSendPostOutput).toHaveBeenCalled());
          expect(utils.queryByText(UNSUPPORTED)).not.toBeInTheDocument();
        });

        it('should not save an output that sends a signal to the managed endpoint', async () => {
          mockStartServices(false, MANAGED_URL);
          const { utils } = renderFlyout({
            ...otlpOutput,
            otlp_exporter: {
              protocol: 'http/protobuf',
              endpoint: 'https://collector.example.com:4318',
            },
          } as Output);
          fireEvent.click(utils.getByTestId('settingsOutputsFlyout.otlpMetricsEndpointToggle'));
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpMetricsEndpointInput'), {
            target: { value: 'https://managed.example.com/v1/metrics' },
          });
          fireEvent.click(utils.getByText('Save and apply settings'));

          await waitFor(() => expect(utils.getByText(UNSUPPORTED)).toBeInTheDocument());
          expect(mockSendPutOutput).not.toHaveBeenCalled();
        });

        it('should keep the error of the managed endpoint when the protocol changes', async () => {
          mockStartServices(false, MANAGED_URL);
          const { utils } = renderFlyout();
          selectOtlpType(utils);
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
            target: { value: 'managed otlp' },
          });
          setValue(utils, 'otlpEndpointInput', 'https://managed.example.com:4317');
          fireEvent.click(utils.getByText('Save and apply settings'));
          await waitFor(() => expect(utils.getByText(UNSUPPORTED)).toBeInTheDocument());

          fireEvent.click(utils.getByLabelText('HTTP/Protobuf'));

          expect(utils.getByText(UNSUPPORTED)).toBeInTheDocument();
          expect(mockSendPostOutput).not.toHaveBeenCalled();
        });

        it('should check the endpoint of a preconfigured output whose exporter can be edited', async () => {
          // the server only exempts the preconfiguration of Fleet, not an edit by a user
          mockStartServices(false, MANAGED_URL);
          const { utils } = renderFlyout({
            ...otlpOutput,
            is_preconfigured: true,
            allow_edit: ['otlp_exporter'],
          } as Output);
          setValue(utils, 'otlpEndpointInput', 'managed.example.com:443');
          fireEvent.click(utils.getByText('Save and apply settings'));

          await waitFor(() => expect(utils.getByText(UNSUPPORTED)).toBeInTheDocument());
          expect(mockSendPutOutput).not.toHaveBeenCalled();
        });

        it('should accept any endpoint when there is no managed OTLP endpoint', async () => {
          mockStartServices(false);
          const { utils } = renderFlyout();
          selectOtlpType(utils);
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
            target: { value: 'otlp' },
          });
          setValue(utils, 'otlpEndpointInput', 'managed.example.com:443');
          fireEvent.click(utils.getByText('Save and apply settings'));

          await waitFor(() => expect(mockSendPostOutput).toHaveBeenCalled());
        });
      });

      describe('defaults of the managed endpoint', () => {
        const MANAGED_URL = 'https://managed.example.com';
        const queueSettings = (utils: ReturnType<typeof renderFlyout>['utils']) =>
          utils.getByTestId('settingsOutputsFlyout.otlpSendingQueueSettings');

        it('should show the spec defaults for an endpoint that is not managed', () => {
          mockStartServices(false, MANAGED_URL);
          const { utils } = renderFlyout();
          selectOtlpType(utils);
          setValue(utils, 'otlpEndpointInput', 'collector.example.com:4317');
          click(utils, 'otlpBatchEnabledInput');

          const queue = within(queueSettings(utils));
          ['1000', 'requests', 'false', '200ms', '8192'].forEach((defaultValue) =>
            expect(queue.getAllByText(defaultValue).length).toBeGreaterThan(0)
          );
        });

        it('should show the defaults that the server applies on the managed endpoint', async () => {
          mockStartServices(false, MANAGED_URL);
          const { utils } = renderFlyout();
          selectOtlpType(utils);
          expect(
            utils.getByTestId('settingsOutputsFlyout.otlpBatchEnabledInput')
          ).not.toBeChecked();
          setValue(utils, 'otlpEndpointInput', 'managed.example.com:443');

          await waitFor(() => {
            expect(value(utils, 'otlpQueueSizerInput')).toBe('bytes');
          });
          expect(
            utils.getByTestId('settingsOutputsFlyout.otlpQueueBlockOnOverflowInput')
          ).toBeChecked();
          // the managed endpoint batches by default
          expect(utils.getByTestId('settingsOutputsFlyout.otlpBatchEnabledInput')).toBeChecked();
          const queue = within(queueSettings(utils));
          ['50000000', '1s', '1000000', '4000000'].forEach((defaultValue) =>
            expect(queue.getByText(defaultValue)).toBeInTheDocument()
          );
          expect(queue.getByText('Default (bytes)')).toBeInTheDocument();
          QUEUE_TEXT_FIELDS.forEach((testSubj) => expect(value(utils, testSubj)).toBe(''));
        });

        it('should show the Elastic queue size only for a queue of the managed endpoint that counts bytes', async () => {
          mockStartServices(false, MANAGED_URL);
          const { utils } = renderFlyout();
          selectOtlpType(utils);
          setValue(utils, 'otlpEndpointInput', 'managed.example.com:443');
          setValue(utils, 'otlpQueueSizerInput', 'items');
          setValue(utils, 'otlpBatchSizerInput', 'items');

          // the Elastic queue size is in bytes: a queue that counts items keeps the spec default
          await waitFor(() => {
            expect(utils.getByTestId('settingsOutputsFlyout.otlpQueueSizeInput')).toHaveAttribute(
              'placeholder',
              '1000'
            );
          });
          expect(utils.getByTestId('settingsOutputsFlyout.otlpBatchMinSizeInput')).toHaveAttribute(
            'placeholder',
            '1000000'
          );
        });

        it('should send the empty settings of the managed endpoint as null for the server to fill', async () => {
          mockStartServices(false, MANAGED_URL);
          const { utils } = renderFlyoutAllowingManagedOtlp();
          selectOtlpType(utils);
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
            target: { value: 'managed otlp' },
          });
          setValue(utils, 'otlpEndpointInput', 'managed.example.com:443');
          fireEvent.click(utils.getByText('Save and apply settings'));

          await waitFor(() => {
            expect(mockSendPostOutput).toHaveBeenCalledWith(
              expect.objectContaining({
                otlp_exporter: expect.objectContaining({
                  sending_queue: {
                    enabled: true,
                    num_consumers: null,
                    queue_size: null,
                    sizer: 'bytes',
                    wait_for_result: false,
                    block_on_overflow: true,
                    batch: { flush_timeout: null, min_size: null, max_size: null, partition: null },
                  },
                }),
              })
            );
          });
        });

        it('should keep a switch that was switched when the endpoint changes', async () => {
          mockStartServices(false, MANAGED_URL);
          const { utils } = renderFlyout();
          selectOtlpType(utils);
          const blockOnOverflow = () =>
            utils.getByTestId('settingsOutputsFlyout.otlpQueueBlockOnOverflowInput');
          setValue(utils, 'otlpEndpointInput', 'managed.example.com:443');
          await waitFor(() => expect(blockOnOverflow()).toBeChecked());

          // turned off where it defaults to on, then through an endpoint where it defaults to off
          click(utils, 'otlpQueueBlockOnOverflowInput');
          setValue(utils, 'otlpEndpointInput', 'collector.example.com:4317');
          await waitFor(() => expect(value(utils, 'otlpQueueSizerInput')).toBe('requests'));
          setValue(utils, 'otlpEndpointInput', 'managed.example.com:443');
          await waitFor(() => expect(value(utils, 'otlpQueueSizerInput')).toBe('bytes'));

          expect(blockOnOverflow()).not.toBeChecked();
        });

        it('should load the settings that a stored queue leaves out as the defaults of the endpoint', () => {
          mockStartServices(false, MANAGED_URL);
          const { utils } = renderFlyout({
            ...otlpOutput,
            otlp_exporter: {
              protocol: 'grpc',
              endpoint: 'managed.example.com:443',
              sending_queue: { batch: null },
            },
          } as Output);

          expect(value(utils, 'otlpQueueSizerInput')).toBe('bytes');
          expect(utils.getByTestId('settingsOutputsFlyout.otlpQueueEnabledInput')).toBeChecked();
          expect(
            utils.getByTestId('settingsOutputsFlyout.otlpQueueBlockOnOverflowInput')
          ).toBeChecked();
        });

        it('should keep a stored queue that opts out of the defaults of the managed endpoint', async () => {
          mockStartServices(false, MANAGED_URL);
          const { utils } = renderFlyoutAllowingManagedOtlp({
            ...otlpOutput,
            otlp_exporter: {
              protocol: 'grpc',
              endpoint: 'managed.example.com:443',
              sending_queue: null,
            },
          } as Output);
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
            target: { value: 'renamed' },
          });
          fireEvent.click(utils.getByText('Save and apply settings'));

          // the stored opt-out is sent back
          await waitFor(() => expect(mockSendPutOutput).toHaveBeenCalled());
          expect(
            (mockSendPutOutput.mock.calls[0][1] as any).otlp_exporter.sending_queue
          ).toBeNull();
        });

        it('should apply the defaults of the managed endpoint to an output saved without a queue', async () => {
          mockStartServices(false, MANAGED_URL);
          const { utils } = renderFlyoutAllowingManagedOtlp({
            ...otlpOutput,
            otlp_exporter: { protocol: 'grpc', endpoint: 'collector.example.com:4317' },
          } as Output);
          expect(
            utils.getByTestId('settingsOutputsFlyout.otlpBatchEnabledInput')
          ).not.toBeChecked();

          setValue(utils, 'otlpEndpointInput', 'managed.example.com:443');

          await waitFor(() =>
            expect(utils.getByTestId('settingsOutputsFlyout.otlpBatchEnabledInput')).toBeChecked()
          );
          expect(value(utils, 'otlpQueueSizerInput')).toBe('bytes');
          fireEvent.click(utils.getByText('Save and apply settings'));
          await waitFor(() => expect(mockSendPutOutput).toHaveBeenCalled());
          expect((mockSendPutOutput.mock.calls[0][1] as any).otlp_exporter.sending_queue).toEqual(
            expect.objectContaining({
              sizer: 'bytes',
              block_on_overflow: true,
              batch: expect.objectContaining({ flush_timeout: null }),
            })
          );
        });

        it('should opt out of the defaults of the managed endpoint for a queue set to the spec defaults', async () => {
          mockStartServices(false, MANAGED_URL);
          const { utils } = renderFlyoutAllowingManagedOtlp();
          selectOtlpType(utils);
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
            target: { value: 'otlp' },
          });
          setValue(utils, 'otlpEndpointInput', 'managed.example.com:443');
          await waitFor(() =>
            expect(utils.getByTestId('settingsOutputsFlyout.otlpBatchEnabledInput')).toBeChecked()
          );
          setValue(utils, 'otlpQueueSizerInput', 'requests');
          click(utils, 'otlpQueueBlockOnOverflowInput');
          click(utils, 'otlpBatchEnabledInput');
          fireEvent.click(utils.getByText('Save and apply settings'));

          await waitFor(() => expect(mockSendPostOutput).toHaveBeenCalled());
          expect(
            (mockSendPostOutput.mock.calls[0][0] as any).otlp_exporter.sending_queue
          ).toBeNull();
        });

        it('should leave out the untouched queue of a new output that is not on the managed endpoint', async () => {
          const { utils } = renderFlyout();
          selectOtlpType(utils);
          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
            target: { value: 'otlp' },
          });
          setValue(utils, 'otlpEndpointInput', 'collector.example.com:4317');
          fireEvent.click(utils.getByText('Save and apply settings'));

          await waitFor(() => expect(mockSendPostOutput).toHaveBeenCalled());
          expect(
            (mockSendPostOutput.mock.calls[0][0] as any).otlp_exporter.sending_queue
          ).toBeUndefined();
        });

        it('should compare a minimum batch size with the recommended maximum', async () => {
          mockStartServices(false, MANAGED_URL);
          const { utils } = renderFlyout();
          selectOtlpType(utils);
          setValue(utils, 'otlpEndpointInput', 'managed.example.com:443');
          setValue(utils, 'otlpBatchMinSizeInput', '5000000');
          fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpBatchMaxSizeInput'));

          await waitFor(() => {
            expect(
              utils.getByText(/can not be less than the minimum size \(5000000\)/)
            ).toBeInTheDocument();
          });
        });
      });

      it('should show the stored settings', () => {
        const { utils } = renderFlyout(otlpOutput);

        expect(value(utils, 'otlpQueueNumConsumersInput')).toBe('4');
        expect(value(utils, 'otlpQueueSizeInput')).toBe('500');
        expect(value(utils, 'otlpQueueSizerInput')).toBe('items');
        expect(value(utils, 'otlpBatchMetadataKeysInput')).toBe('tenant, env');
        expect(value(utils, 'otlpRetryInitialIntervalInput')).toBe('2s');
        expect(value(utils, 'otlpRetryRandomizationFactorInput')).toBe('0.3');
        expect(value(utils, 'otlpRetryMaxElapsedTimeInput')).toBe('10m');
      });

      it('should show the settings for the HTTP protocol too', () => {
        const { utils } = renderFlyout({
          ...otlpOutput,
          otlp_exporter: {
            protocol: 'http/protobuf',
            endpoint: 'https://collector.example.com:4318',
            sending_queue: storedQueue,
            retry_on_failure: storedRetry,
          },
        } as Output);

        expect(value(utils, 'otlpQueueSizeInput')).toBe('500');
        expect(value(utils, 'otlpRetryMultiplierInput')).toBe('2');
      });

      it('should link the spec of the exporter helper once in each section', () => {
        const { utils } = renderFlyout(otlpOutput);

        ['otlpSendingQueueSettings', 'otlpRetrySettings'].forEach((section) => {
          const links = within(
            utils.getByTestId(`settingsOutputsFlyout.${section}`)
          ).getAllByTestId('settingsOutputsFlyout.otlpSpecLink.exporterHelper');
          expect(links).toHaveLength(1);
          expect(links[0]).toHaveAttribute(
            'href',
            expect.stringContaining('/v0.155.0/exporter/exporterhelper/README.md')
          );
        });
      });

      it('should show the spec defaults in the hints', () => {
        const { utils } = renderFlyout(otlpOutput);

        ['10', '1000', '200ms', '8192', '5s', '0.5', '1.5', '30s', '5m'].forEach((spec) =>
          expect(utils.getAllByText(spec).length).toBeGreaterThan(0)
        );
      });

      it('should send null for both sections when everything is cleared', async () => {
        const { utils } = renderFlyout(otlpOutput);
        [...QUEUE_TEXT_FIELDS, ...RETRY_TEXT_FIELDS].forEach((testSubj) => clear(utils, testSubj));
        setValue(utils, 'otlpQueueSizerInput', 'requests');
        click(utils, 'otlpBatchEnabledInput');
        click(utils, 'otlpQueueWaitForResultInput');
        click(utils, 'otlpQueueBlockOnOverflowInput');
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputOtlp',
            expect.objectContaining({
              otlp_exporter: expect.objectContaining({
                sending_queue: null,
                retry_on_failure: null,
              }),
            })
          );
        });
      });

      it('should send the batch as null when batching is turned off', async () => {
        const { utils } = renderFlyout(otlpOutput);
        click(utils, 'otlpBatchEnabledInput');
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputOtlp',
            expect.objectContaining({
              otlp_exporter: expect.objectContaining({
                sending_queue: { ...storedQueue, batch: null },
              }),
            })
          );
        });
      });

      it('should keep a stored empty batch, which enables batching with the defaults', async () => {
        const { utils } = renderFlyout({
          ...otlpOutput,
          otlp_exporter: {
            protocol: 'grpc',
            endpoint: 'collector.example.com:4317',
            sending_queue: { enabled: true, sizer: 'bytes', queue_size: 50000000, batch: {} },
          },
        } as Output);
        expect(utils.getByTestId('settingsOutputsFlyout.otlpBatchEnabledInput')).toBeChecked();
        expect(value(utils, 'otlpBatchSizerInput')).toBe('');
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
          target: { value: 'renamed' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputOtlp',
            expect.objectContaining({
              otlp_exporter: expect.objectContaining({
                // no unit: the batch keeps the unit of the queue
                sending_queue: expect.objectContaining({
                  batch: { flush_timeout: null, min_size: null, max_size: null, partition: null },
                }),
              }),
            })
          );
        });
      });

      it('should show the batch settings only while batching is on', () => {
        const { utils } = renderFlyout(otlpOutput);
        expect(utils.queryByTestId('settingsOutputsFlyout.otlpBatchMinSizeInput')).not.toBeNull();

        click(utils, 'otlpBatchEnabledInput');

        expect(utils.queryByTestId('settingsOutputsFlyout.otlpBatchMinSizeInput')).toBeNull();
      });

      it('should send null for a cleared setting of a section that still has settings', async () => {
        const { utils } = renderFlyout(otlpOutput);
        clear(utils, 'otlpQueueNumConsumersInput');
        clear(utils, 'otlpBatchMetadataKeysInput');
        clear(utils, 'otlpRetryMaxElapsedTimeInput');
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputOtlp',
            expect.objectContaining({
              otlp_exporter: expect.objectContaining({
                sending_queue: {
                  ...storedQueue,
                  num_consumers: null,
                  batch: { ...storedQueue.batch, partition: null },
                },
                retry_on_failure: { ...storedRetry, max_elapsed_time: null },
              }),
            })
          );
        });
      });

      it('should send the disabled queue and retry rather than null', async () => {
        const { utils } = renderFlyout(otlpOutput);
        [...QUEUE_TEXT_FIELDS, ...RETRY_TEXT_FIELDS].forEach((testSubj) => clear(utils, testSubj));
        setValue(utils, 'otlpQueueSizerInput', 'requests');
        setValue(utils, 'otlpBatchSizerInput', 'items');
        click(utils, 'otlpQueueWaitForResultInput');
        click(utils, 'otlpQueueBlockOnOverflowInput');
        click(utils, 'otlpQueueEnabledInput');
        click(utils, 'otlpRetryEnabledInput');
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputOtlp',
            expect.objectContaining({
              otlp_exporter: expect.objectContaining({
                sending_queue: expect.objectContaining({ enabled: false }),
                retry_on_failure: expect.objectContaining({ enabled: false }),
              }),
            })
          );
        });
      });

      it('should send the metadata keys as a list', async () => {
        const { utils } = renderFlyout(otlpOutput);
        setValue(utils, 'otlpBatchMetadataKeysInput', ' a , b,c ');
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputOtlp',
            expect.objectContaining({
              otlp_exporter: expect.objectContaining({
                sending_queue: expect.objectContaining({
                  batch: expect.objectContaining({
                    partition: { metadata_keys: ['a', 'b', 'c'] },
                  }),
                }),
              }),
            })
          );
        });
      });

      it('should validate the settings on blur', () => {
        const { utils } = renderFlyout(otlpOutput);
        setValue(utils, 'otlpBatchFlushTimeoutInput', 'soon');
        fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpBatchFlushTimeoutInput'));
        setValue(utils, 'otlpQueueSizeInput', '0');
        fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpQueueSizeInput'));
        setValue(utils, 'otlpRetryMultiplierInput', 'fast');
        fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpRetryMultiplierInput'));

        expect(utils.getByText(/Specify a duration such as/)).toBeInTheDocument();
        expect(utils.getByText('Specify a whole number, 1 or more')).toBeInTheDocument();
        expect(utils.getByText('Specify a number, 0 or more')).toBeInTheDocument();
      });

      it('should require a flush timeout longer than zero, and consumers of at least 1', () => {
        const { utils } = renderFlyout(otlpOutput);
        setValue(utils, 'otlpBatchFlushTimeoutInput', '0s');
        fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpBatchFlushTimeoutInput'));
        setValue(utils, 'otlpQueueNumConsumersInput', '0');
        fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpQueueNumConsumersInput'));

        expect(utils.getByText(/Specify a duration longer than zero, such as/)).toBeInTheDocument();
        expect(utils.getByText('Specify a whole number, 1 or more')).toBeInTheDocument();
      });

      it('should require a randomization factor from 0 to 1', () => {
        const { utils } = renderFlyout(otlpOutput);
        setValue(utils, 'otlpRetryRandomizationFactorInput', '1.5');
        fireEvent.blur(
          utils.getByTestId('settingsOutputsFlyout.otlpRetryRandomizationFactorInput')
        );

        expect(utils.getByText('Specify a number from 0 to 1')).toBeInTheDocument();
      });

      it('should accept the exponent notation of a small number that was saved', () => {
        const { utils } = renderFlyout({
          ...otlpOutput,
          otlp_exporter: {
            ...otlpOutput.otlp_exporter,
            retry_on_failure: { ...storedRetry, randomization_factor: 1e-7 },
          },
        } as Output);
        expect(value(utils, 'otlpRetryRandomizationFactorInput')).toBe('1e-7');
        fireEvent.blur(
          utils.getByTestId('settingsOutputsFlyout.otlpRetryRandomizationFactorInput')
        );

        expect(utils.queryByText('Specify a number, 0 or more')).toBeNull();
      });

      it('should require unique metadata keys, whatever their case', () => {
        const { utils } = renderFlyout(otlpOutput);
        setValue(utils, 'otlpBatchMetadataKeysInput', 'tenant, Tenant');
        fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpBatchMetadataKeysInput'));

        expect(
          utils.getByText('Metadata keys must be unique, whatever their case')
        ).toBeInTheDocument();
      });

      it('should require a maximum elapsed time of at least the longest retry interval', async () => {
        const { utils } = renderFlyout({
          ...otlpOutput,
          otlp_exporter: {
            ...otlpOutput.otlp_exporter,
            retry_on_failure: { enabled: true },
          },
        } as Output);
        setValue(utils, 'otlpRetryMaxElapsedTimeInput', '10s');
        fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpRetryMaxElapsedTimeInput'));

        // the maximum interval is blank: the default is 30s
        expect(
          utils.getByText(/can not be less than the longest retry interval \(30s\)/)
        ).toBeInTheDocument();

        setValue(utils, 'otlpRetryMaxIntervalInput', '5s');
        await waitFor(() => {
          expect(utils.queryByText(/can not be less than the longest retry interval/)).toBeNull();
        });

        setValue(utils, 'otlpRetryMaxElapsedTimeInput', '0');
        fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpRetryMaxElapsedTimeInput'));
        expect(utils.queryByText(/can not be less than the longest retry interval/)).toBeNull();
      });

      it('should require a minimum batch size that fits in the queue when both use the same unit', async () => {
        const { utils } = renderFlyout();
        selectOtlpType(utils);
        click(utils, 'otlpBatchEnabledInput');
        setValue(utils, 'otlpQueueSizerInput', 'bytes');
        setValue(utils, 'otlpQueueSizeInput', '5000');
        fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpQueueSizeInput'));
        fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpBatchMinSizeInput'));

        // 8192 bytes of the default minimum do not fit in 5000 bytes
        expect(utils.getByText(/can not be more than the queue size \(5000\)/)).toBeInTheDocument();

        // another unit for the batch is not compared
        setValue(utils, 'otlpBatchSizerInput', 'items');
        await waitFor(() => {
          expect(utils.queryByText(/can not be more than the queue size/)).toBeNull();
        });
      });

      it('should not save when the maximum batch size is below the minimum', async () => {
        const { utils } = renderFlyout(otlpOutput);
        setValue(utils, 'otlpBatchMinSizeInput', '1000');
        setValue(utils, 'otlpBatchMaxSizeInput', '10');
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(
            utils.getByText(
              'The maximum size can not be less than the minimum size (1000), unless it is 0'
            )
          ).toBeInTheDocument();
        });
        expect(mockSendPutOutput).not.toHaveBeenCalled();
      });

      it('should clear the maximum batch size error when the minimum is lowered', async () => {
        const { utils } = renderFlyout(otlpOutput);
        setValue(utils, 'otlpBatchMinSizeInput', '1000');
        setValue(utils, 'otlpBatchMaxSizeInput', '10');
        fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpBatchMaxSizeInput'));
        expect(
          utils.getByText(/The maximum size can not be less than the minimum size/)
        ).toBeInTheDocument();

        setValue(utils, 'otlpBatchMinSizeInput', '5');

        await waitFor(() => {
          expect(
            utils.queryByText(/The maximum size can not be less than the minimum size/)
          ).toBeNull();
        });
      });

      it('should compare the maximum batch size with the default minimum when the minimum is blank', () => {
        const { utils } = renderFlyout(otlpOutput);
        clear(utils, 'otlpBatchMinSizeInput');
        setValue(utils, 'otlpBatchMaxSizeInput', '200');
        fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpBatchMaxSizeInput'));

        expect(utils.getByText(/minimum size \(8192\)/)).toBeInTheDocument();
      });

      it('should not offer the unit of the queue for a batch whose unit is stored', () => {
        const { utils } = renderFlyout(otlpOutput);

        expect(
          within(utils.getByTestId('settingsOutputsFlyout.otlpBatchSizerInput')).queryByText(
            'Same as the queue'
          )
        ).toBeNull();
      });

      it('should offer the unit of the queue for a new batch', () => {
        const { utils } = renderFlyout();
        selectOtlpType(utils);
        click(utils, 'otlpBatchEnabledInput');
        setValue(utils, 'otlpQueueSizerInput', 'bytes');

        expect(
          within(utils.getByTestId('settingsOutputsFlyout.otlpBatchSizerInput')).getByText(
            'Same as the queue'
          )
        ).toBeInTheDocument();
      });

      it('should not let the batch use the requests of the queue as its unit', () => {
        const { utils } = renderFlyout();
        selectOtlpType(utils);
        click(utils, 'otlpBatchEnabledInput');
        setValue(utils, 'otlpBatchSizerInput', '');
        setValue(utils, 'otlpQueueSizerInput', 'requests');

        const sizer = utils.getByTestId('settingsOutputsFlyout.otlpBatchSizerInput');
        expect(within(sizer).queryByText('Same as the queue')).toBeNull();
        expect(value(utils, 'otlpBatchSizerInput')).toBe('items');
      });

      it('should not mark an output as changed because its queue counts requests', () => {
        const { utils } = renderFlyout({
          ...otlpOutput,
          otlp_exporter: {
            protocol: 'grpc',
            endpoint: 'collector.example.com:4317',
            sending_queue: { enabled: true, batch: {} },
          },
        } as Output);

        expect(utils.getByText('Save and apply settings').closest('button')).toBeDisabled();
      });

      it('should send the items unit for a batch under a queue that counts requests', async () => {
        const { utils } = renderFlyout({
          ...otlpOutput,
          otlp_exporter: {
            protocol: 'grpc',
            endpoint: 'collector.example.com:4317',
            sending_queue: { enabled: true, batch: {} },
          },
        } as Output);
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
          target: { value: 'renamed' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputOtlp',
            expect.objectContaining({
              otlp_exporter: expect.objectContaining({
                sending_queue: expect.objectContaining({
                  batch: expect.objectContaining({ sizer: 'items' }),
                }),
              }),
            })
          );
        });
      });

      it('should keep a batch unit inherited from the queue after the queue unit was changed back', async () => {
        const { utils } = renderFlyout({
          ...otlpOutput,
          otlp_exporter: {
            protocol: 'grpc',
            endpoint: 'collector.example.com:4317',
            sending_queue: { enabled: true, sizer: 'bytes', queue_size: 50000000, batch: {} },
          },
        } as Output);
        setValue(utils, 'otlpQueueSizerInput', 'requests');
        setValue(utils, 'otlpQueueSizerInput', 'bytes');
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
          target: { value: 'renamed' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputOtlp',
            expect.objectContaining({
              otlp_exporter: expect.objectContaining({
                sending_queue: expect.objectContaining({
                  batch: { flush_timeout: null, min_size: null, max_size: null, partition: null },
                }),
              }),
            })
          );
        });
      });

      describe('minimum batch size of a batch without a unit', () => {
        const itemsQueue = (endpoint: string) =>
          ({
            ...otlpOutput,
            otlp_exporter: {
              protocol: 'grpc',
              endpoint,
              sending_queue: { enabled: true, sizer: 'items', queue_size: 1000, batch: {} },
            },
          }) as Output;

        it('should compare it with the queue size on an endpoint that is not managed', () => {
          mockStartServices(false, 'https://managed.example.com');
          const { utils } = renderFlyout(itemsQueue('collector.example.com:4317'));
          fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpBatchMinSizeInput'));

          // the batch inherits the unit of the queue: 8192 items do not fit in 1000 items
          expect(utils.getByText(/minimum size \(8192\) can not be more than/)).toBeInTheDocument();
        });

        it('should not compare it on the managed endpoint, where the unit is bytes', () => {
          mockStartServices(false, 'https://managed.example.com');
          const { utils } = renderFlyout(itemsQueue('managed.example.com:443'));
          fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpBatchMinSizeInput'));

          expect(utils.queryByText(/minimum size \(8192\) can not be more than/)).toBeNull();
        });

        it('should compare it on the managed endpoint when the batch counts items', () => {
          mockStartServices(false, 'https://managed.example.com');
          const { utils } = renderFlyout({
            ...itemsQueue('managed.example.com:443'),
            otlp_exporter: {
              protocol: 'grpc',
              endpoint: 'managed.example.com:443',
              sending_queue: {
                enabled: true,
                sizer: 'items',
                queue_size: 1000,
                batch: { sizer: 'items' },
              },
            },
          } as Output);
          fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpBatchMinSizeInput'));

          expect(
            utils.getByText(/minimum size \(1000000\) can not be more than/)
          ).toBeInTheDocument();
        });

        it('should clear the error and enable Save when the endpoint becomes the managed one', async () => {
          mockStartServices(false, 'https://managed.example.com');
          const { utils } = renderFlyout(itemsQueue('collector.example.com:4317'));
          fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpBatchMinSizeInput'));
          expect(utils.getByText(/minimum size \(8192\) can not be more than/)).toBeInTheDocument();

          fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpEndpointInput'), {
            target: { value: 'managed.example.com:443' },
          });

          await waitFor(() => {
            expect(utils.queryByText(/minimum size \(8192\) can not be more than/)).toBeNull();
            expect(utils.getByText('Save and apply settings').closest('button')).toBeEnabled();
          });
        });
      });

      it('should save a queue that is off with a size of 0', async () => {
        const { utils } = renderFlyout({
          ...otlpOutput,
          otlp_exporter: {
            ...otlpOutput.otlp_exporter,
            sending_queue: { enabled: false, queue_size: 0 },
          },
        } as Output);
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
          target: { value: 'renamed' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalled();
        });
      });

      it('should clear the queue size error when the queue is turned off', async () => {
        const { utils } = renderFlyout(otlpOutput);
        setValue(utils, 'otlpQueueSizeInput', '0');
        fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpQueueSizeInput'));
        expect(utils.getByText('Specify a whole number, 1 or more')).toBeInTheDocument();

        click(utils, 'otlpQueueEnabledInput');

        await waitFor(() => {
          expect(utils.queryByText('Specify a whole number, 1 or more')).toBeNull();
        });
      });

      it('should compare the default minimum batch size with the queue size', () => {
        const { utils } = renderFlyout(otlpOutput);
        setValue(utils, 'otlpQueueSizeInput', '1000');
        clear(utils, 'otlpBatchMinSizeInput');
        clear(utils, 'otlpBatchMaxSizeInput');
        fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpBatchMinSizeInput'));

        // the queue and the batch both count items
        expect(
          utils.getByText(/minimum size \(8192\) can not be more than the queue size \(1000\)/)
        ).toBeInTheDocument();
      });

      it('should not check the maximum elapsed time while retry is off', async () => {
        const { utils } = renderFlyout({
          ...otlpOutput,
          otlp_exporter: {
            ...otlpOutput.otlp_exporter,
            retry_on_failure: { enabled: true },
          },
        } as Output);
        setValue(utils, 'otlpRetryMaxElapsedTimeInput', '10s');
        fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpRetryMaxElapsedTimeInput'));
        expect(utils.getByText(/longest retry interval/)).toBeInTheDocument();

        click(utils, 'otlpRetryEnabledInput');

        await waitFor(() => {
          expect(utils.queryByText(/longest retry interval/)).toBeNull();
        });
        fireEvent.click(utils.getByText('Save and apply settings'));
        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalled();
        });
      });

      it('should use the default maximum elapsed time when it is blank', async () => {
        const { utils } = renderFlyout({
          ...otlpOutput,
          otlp_exporter: {
            ...otlpOutput.otlp_exporter,
            retry_on_failure: { enabled: true, max_interval: '10m' },
          },
        } as Output);
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
          target: { value: 'renamed' },
        });
        // the default is 5m: it is less than the 10m interval
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(utils.getByText(/longest retry interval \(10m\)/)).toBeInTheDocument();
        });
        expect(mockSendPutOutput).not.toHaveBeenCalled();
      });

      it('should accept a maximum batch size of 0, which has no limit', async () => {
        const { utils } = renderFlyout(otlpOutput);
        setValue(utils, 'otlpBatchMaxSizeInput', '0');
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalled();
        });
      });
    });

    describe('protocol', () => {
      const httpOutput: Output = {
        ...otlpOutput,
        otlp_exporter: {
          protocol: 'http/protobuf',
          endpoint: 'https://collector.example.com:4318',
          compression: 'none',
          timeout: '10s',
          headers: { 'x-tenant': 'acme' },
          encoding: 'json',
          traces_endpoint: 'https://traces.example.com:4318/v1/traces',
          metrics_endpoint: 'https://metrics.example.com:4318/v1/metrics',
          logs_endpoint: 'https://logs.example.com:4318/v1/logs',
          profiles_endpoint: 'https://profiles.example.com:4318/v1development/profiles',
          read_buffer_size: 1024,
          write_buffer_size: 2048,
          proxy_url: 'http://proxy.example.com:3128',
          max_idle_conns: 50,
          max_idle_conns_per_host: 5,
          max_conns_per_host: 10,
          idle_conn_timeout: '60s',
          disable_keep_alives: true,
          http2_read_idle_timeout: '20s',
          http2_ping_timeout: '5s',
          force_attempt_http2: false,
          compression_params: { level: 9 },
          cookies: { enabled: true },
          sending_queue: storedQueue,
          retry_on_failure: storedRetry,
        },
      };

      const GRPC_FIELDS = [
        'otlpBalancerNameInput',
        'otlpKeepaliveTimeInput',
        'otlpKeepaliveTimeoutInput',
        'otlpKeepalivePermitWithoutStreamInput',
        'otlpReadBufferSizeInput',
        'otlpWriteBufferSizeInput',
        'otlpWaitForReadyInput',
        'otlpUserAgentInput',
        'otlpAuthorityInput',
      ];

      const HTTP_FIELDS = [
        'otlpEncodingInput',
        'otlpSignalEndpoints',
        'otlpProxyUrlInput',
        'otlpHttpReadBufferSizeInput',
        'otlpHttpWriteBufferSizeInput',
        'otlpMaxIdleConnsInput',
        'otlpMaxIdleConnsPerHostInput',
        'otlpMaxConnsPerHostInput',
        'otlpIdleConnTimeoutInput',
        'otlpDisableKeepAlivesInput',
        'otlpForceAttemptHttp2Input',
        'otlpHttp2ReadIdleTimeoutInput',
        'otlpHttp2PingTimeoutInput',
        'otlpCompressionLevelInput',
        'otlpCookiesEnabledInput',
      ];

      const selectProtocol = (
        utils: ReturnType<typeof renderFlyout>['utils'],
        protocol: 'gRPC' | 'HTTP/Protobuf'
      ) => fireEvent.click(utils.getByLabelText(protocol));

      const expectFields = (
        utils: ReturnType<typeof renderFlyout>['utils'],
        testSubjs: string[],
        rendered: boolean
      ) =>
        testSubjs.forEach((testSubj) => {
          const field = utils.queryByTestId(`settingsOutputsFlyout.${testSubj}`);
          if (rendered) {
            expect(field).not.toBeNull();
          } else {
            expect(field).toBeNull();
          }
        });

      it('should select gRPC by default and show the fields of the selected protocol', () => {
        const { utils } = renderFlyout();
        selectOtlpType(utils);

        expect(utils.getByLabelText('gRPC')).toBeChecked();
        expectFields(utils, GRPC_FIELDS, true);
        expectFields(utils, HTTP_FIELDS, false);

        selectProtocol(utils, 'HTTP/Protobuf');

        expect(utils.getByLabelText('HTTP/Protobuf')).toBeChecked();
        expectFields(utils, GRPC_FIELDS, false);
        expectFields(utils, HTTP_FIELDS, true);

        selectProtocol(utils, 'gRPC');

        expectFields(utils, GRPC_FIELDS, true);
        expectFields(utils, HTTP_FIELDS, false);
      });

      it('should show the HTTP defaults with a link to the versioned spec', () => {
        const { utils } = renderFlyout();
        selectOtlpType(utils);
        selectProtocol(utils, 'HTTP/Protobuf');

        expect(
          utils.getByTestId('settingsOutputsFlyout.otlpSpecLink.configHttp').getAttribute('href')
        ).toBe(
          'https://github.com/open-telemetry/opentelemetry-collector/blob/v0.155.0/config/confighttp/README.md'
        );
        expect(
          utils.getByText('Proxy URL (optional)').closest('.euiFormRow')?.textContent
        ).toContain('Default: none, requests are sent directly.');
        expect(utils.getByText('Timeout (optional)').closest('.euiFormRow')?.textContent).toContain(
          'Default: 30s'
        );
      });

      it('should create an OTLP output with the HTTP protocol', async () => {
        const { utils } = renderFlyout();
        selectOtlpType(utils);
        selectProtocol(utils, 'HTTP/Protobuf');
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
          target: { value: 'my otlp http' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpEndpointInput'), {
          target: { value: 'https://collector.example.com:4318' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpEncodingInput'), {
          target: { value: 'json' },
        });
        fireEvent.click(utils.getByTestId('settingsOutputsFlyout.otlpTracesEndpointToggle'));
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpTracesEndpointInput'), {
          target: { value: ' https://traces.example.com:4318/v1/traces ' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpMaxIdleConnsInput'), {
          target: { value: '50' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpIdleConnTimeoutInput'), {
          target: { value: '60s' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpCompressionLevelInput'), {
          target: { value: '-1' },
        });
        fireEvent.click(utils.getByTestId('settingsOutputsFlyout.otlpCookiesEnabledInput'));
        fireEvent.click(utils.getByTestId('settingsOutputsFlyout.otlpForceAttemptHttp2Input'));
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPostOutput).toHaveBeenCalledWith({
            name: 'my otlp http',
            type: 'otlp',
            is_default: false,
            is_default_monitoring: false,
            otlp_exporter: {
              protocol: 'http/protobuf',
              endpoint: 'https://collector.example.com:4318',
              compression: 'gzip',
              timeout: null,
              headers: null,
              encoding: 'json',
              traces_endpoint: 'https://traces.example.com:4318/v1/traces',
              metrics_endpoint: null,
              logs_endpoint: null,
              profiles_endpoint: null,
              read_buffer_size: null,
              write_buffer_size: null,
              proxy_url: null,
              max_idle_conns: 50,
              max_idle_conns_per_host: null,
              max_conns_per_host: null,
              idle_conn_timeout: '60s',
              disable_keep_alives: false,
              http2_read_idle_timeout: null,
              http2_ping_timeout: null,
              force_attempt_http2: false,
              compression_params: { level: -1 },
              cookies: { enabled: true },
              retry_on_failure: null,
            },
          });
        });
      });

      it('should show the field of a signal endpoint once the signal is selected', async () => {
        const { utils } = renderFlyout({
          ...httpOutput,
          otlp_exporter: {
            protocol: 'http/protobuf',
            endpoint: 'https://collector.example.com:4318',
            logs_endpoint: 'https://logs.example.com:4318/v1/logs',
          },
        });

        // a stored signal endpoint is selected
        expect(utils.getByTestId('settingsOutputsFlyout.otlpLogsEndpointInput')).toHaveValue(
          'https://logs.example.com:4318/v1/logs'
        );
        expect(utils.queryByTestId('settingsOutputsFlyout.otlpTracesEndpointInput')).toBeNull();

        fireEvent.click(utils.getByTestId('settingsOutputsFlyout.otlpTracesEndpointToggle'));
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpTracesEndpointInput'), {
          target: { value: 'https://traces.example.com:4318/v1/traces' },
        });
        // a signal that is no longer selected is sent to the endpoint
        fireEvent.click(utils.getByTestId('settingsOutputsFlyout.otlpLogsEndpointToggle'));

        expect(utils.queryByTestId('settingsOutputsFlyout.otlpLogsEndpointInput')).toBeNull();

        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputOtlp',
            expect.objectContaining({
              otlp_exporter: expect.objectContaining({
                traces_endpoint: 'https://traces.example.com:4318/v1/traces',
                logs_endpoint: null,
              }),
            })
          );
        });
      });

      it('should load the stored HTTP settings and send them back on update', async () => {
        const { utils } = renderFlyout(httpOutput);

        expect(utils.getByLabelText('HTTP/Protobuf')).toBeChecked();
        expect(utils.queryByTestId('settingsOutputsFlyout.otlpGrpcSettings')).toBeNull();

        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
          target: { value: 'http output' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputOtlp',
            expect.objectContaining({
              name: 'http output',
              otlp_exporter: httpOutput.otlp_exporter,
            })
          );
        });
      });

      it('should send null for the cleared HTTP settings so the stored values are unset', async () => {
        const { utils } = renderFlyout(httpOutput);
        [
          'otlpTracesEndpointInput',
          'otlpMetricsEndpointInput',
          'otlpLogsEndpointInput',
          'otlpProfilesEndpointInput',
          'otlpProxyUrlInput',
          'otlpHttpReadBufferSizeInput',
          'otlpHttpWriteBufferSizeInput',
          'otlpMaxIdleConnsInput',
          'otlpMaxIdleConnsPerHostInput',
          'otlpMaxConnsPerHostInput',
          'otlpIdleConnTimeoutInput',
          'otlpHttp2ReadIdleTimeoutInput',
          'otlpHttp2PingTimeoutInput',
          'otlpCompressionLevelInput',
        ].forEach((testSubj) => clear(utils, testSubj));
        fireEvent.click(utils.getByTestId('settingsOutputsFlyout.otlpCookiesEnabledInput'));
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputOtlp',
            expect.objectContaining({
              otlp_exporter: expect.objectContaining({
                protocol: 'http/protobuf',
                traces_endpoint: null,
                metrics_endpoint: null,
                logs_endpoint: null,
                profiles_endpoint: null,
                proxy_url: null,
                read_buffer_size: null,
                write_buffer_size: null,
                max_idle_conns: null,
                max_idle_conns_per_host: null,
                max_conns_per_host: null,
                idle_conn_timeout: null,
                http2_read_idle_timeout: null,
                http2_ping_timeout: null,
                compression_params: null,
                cookies: null,
                sending_queue: storedQueue,
                retry_on_failure: storedRetry,
              }),
            })
          );
        });
      });

      it('should validate the HTTP settings', async () => {
        const { utils } = renderFlyout(httpOutput);
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpTracesEndpointInput'), {
          target: { value: 'not a url' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpMaxConnsPerHostInput'), {
          target: { value: '-1' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpCompressionLevelInput'), {
          target: { value: '12' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpHttp2PingTimeoutInput'), {
          target: { value: 'soon' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(
            utils.getByText('Specify a URL such as https://collector.example.com:4318')
          ).toBeInTheDocument();
          expect(utils.getByText('Specify a whole number, 0 or more')).toBeInTheDocument();
          expect(utils.getByText('Specify a whole number from -2 to 9')).toBeInTheDocument();
          expect(
            utils.getByText('Specify a duration such as 500ms, 5s, 1m30s')
          ).toBeInTheDocument();
        });
        expect(mockSendPutOutput).not.toHaveBeenCalled();
      });

      it('should clear the settings of the previous protocol when switching protocol', () => {
        const { utils } = renderFlyout(otlpOutput);

        selectProtocol(utils, 'HTTP/Protobuf');

        // snappy and zstd are gRPC only
        expect(utils.getByTestId('settingsOutputsFlyout.otlpCompressionInput')).toHaveValue('gzip');
        // the settings shared by both protocols are kept
        expect(utils.getByTestId('settingsOutputsFlyout.otlpEndpointInput')).toHaveValue(
          'collector.example.com:4317'
        );
        expect(utils.getByTestId('settingsOutputsFlyout.otlpTimeoutInput')).toHaveValue('10s');
        expect(utils.getByTestId('settingsOutputsFlyout.otlpHeaderName0')).toHaveValue('x-tenant');

        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpProxyUrlInput'), {
          target: { value: 'http://proxy.example.com:3128' },
        });
        selectProtocol(utils, 'gRPC');

        [
          'otlpBalancerNameInput',
          'otlpKeepaliveTimeInput',
          'otlpKeepaliveTimeoutInput',
          'otlpReadBufferSizeInput',
          'otlpWriteBufferSizeInput',
          'otlpUserAgentInput',
          'otlpAuthorityInput',
        ].forEach((testSubj) =>
          expect(utils.getByTestId(`settingsOutputsFlyout.${testSubj}`)).toHaveValue('')
        );
        expect(
          utils.getByTestId('settingsOutputsFlyout.otlpKeepalivePermitWithoutStreamInput')
        ).not.toBeChecked();
        expect(utils.getByTestId('settingsOutputsFlyout.otlpWaitForReadyInput')).not.toBeChecked();

        selectProtocol(utils, 'HTTP/Protobuf');

        expect(utils.getByTestId('settingsOutputsFlyout.otlpProxyUrlInput')).toHaveValue('');
      });

      it('should not keep the errors of the settings of the previous protocol', () => {
        const { utils } = renderFlyout(otlpOutput);
        const writeBufferSizeInput = utils.getByTestId(
          'settingsOutputsFlyout.otlpWriteBufferSizeInput'
        );
        fireEvent.change(writeBufferSizeInput, { target: { value: '-1' } });
        fireEvent.blur(writeBufferSizeInput);

        expect(utils.getByTestId('saveApplySettingsBtn')).toBeDisabled();

        selectProtocol(utils, 'HTTP/Protobuf');

        expect(utils.getByTestId('saveApplySettingsBtn')).not.toBeDisabled();
      });

      it('should require an HTTP endpoint after switching from gRPC to HTTP', async () => {
        const { utils } = renderFlyout(otlpOutput);
        selectProtocol(utils, 'HTTP/Protobuf');
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(
            utils.getByText('Specify a URL such as https://collector.example.com:4318')
          ).toBeInTheDocument();
        });
        expect(mockSendPutOutput).not.toHaveBeenCalled();

        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpEndpointInput'), {
          target: { value: 'https://collector.example.com:4318' },
        });

        expect(
          utils.queryByText('Specify a URL such as https://collector.example.com:4318')
        ).toBeNull();
      });

      it('should clear the HTTP endpoint error when switching back to gRPC', async () => {
        const { utils } = renderFlyout(otlpOutput);
        selectProtocol(utils, 'HTTP/Protobuf');
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(
            utils.getByText('Specify a URL such as https://collector.example.com:4318')
          ).toBeInTheDocument();
        });

        selectProtocol(utils, 'gRPC');

        expect(
          utils.queryByText('Specify a URL such as https://collector.example.com:4318')
        ).toBeNull();
        expect(utils.getByTestId('saveApplySettingsBtn')).not.toBeDisabled();
      });

      it('should send only the settings of the new protocol when switching from gRPC to HTTP', async () => {
        const { utils } = renderFlyout(otlpOutput);
        selectProtocol(utils, 'HTTP/Protobuf');
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpEndpointInput'), {
          target: { value: 'https://collector.example.com:4318' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputOtlp',
            expect.objectContaining({
              otlp_exporter: {
                protocol: 'http/protobuf',
                endpoint: 'https://collector.example.com:4318',
                compression: 'gzip',
                timeout: '10s',
                headers: { 'x-tenant': 'acme' },
                encoding: 'proto',
                traces_endpoint: null,
                metrics_endpoint: null,
                logs_endpoint: null,
                profiles_endpoint: null,
                read_buffer_size: null,
                write_buffer_size: null,
                proxy_url: null,
                max_idle_conns: null,
                max_idle_conns_per_host: null,
                max_conns_per_host: null,
                idle_conn_timeout: null,
                disable_keep_alives: false,
                http2_read_idle_timeout: null,
                http2_ping_timeout: null,
                force_attempt_http2: true,
                compression_params: null,
                cookies: null,
                sending_queue: storedQueue,
                retry_on_failure: storedRetry,
              },
            })
          );
        });
      });

      it('should send only the settings of the new protocol when switching from HTTP to gRPC', async () => {
        const { utils } = renderFlyout(httpOutput);
        selectProtocol(utils, 'gRPC');
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpEndpointInput'), {
          target: { value: 'collector.example.com:4317' },
        });
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalledWith(
            'outputOtlp',
            expect.objectContaining({
              otlp_exporter: {
                protocol: 'grpc',
                endpoint: 'collector.example.com:4317',
                compression: 'none',
                timeout: '10s',
                headers: { 'x-tenant': 'acme' },
                balancer_name: null,
                keepalive: null,
                read_buffer_size: null,
                write_buffer_size: null,
                wait_for_ready: false,
                user_agent: null,
                authority: null,
                sending_queue: storedQueue,
                retry_on_failure: storedRetry,
              },
            })
          );
        });
      });
    });

    describe('TLS', () => {
      const pem = (label: string) => `-----BEGIN ${label}-----\nMIIB\n-----END ${label}-----`;
      const CA_PEM = pem('CERTIFICATE');
      const CERT_PEM = pem('CERTIFICATE');
      const KEY_PEM = pem('PRIVATE KEY');

      const storedTls = {
        ca_pem: CA_PEM,
        cert_pem: CERT_PEM,
        min_version: '1.2',
        cipher_suites: ['TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256'],
      };
      const otlpOutputWithTls: Output = {
        ...otlpOutput,
        otlp_exporter: { ...otlpOutput.otlp_exporter, tls: storedTls },
        secrets: { otlp_exporter: { tls: { key_pem: { id: 'key-pem-secret-id' } } } },
      } as Output;

      const fillNewOtlpOutput = (utils: ReturnType<typeof renderFlyout>['utils']) => {
        selectOtlpType(utils);
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
          target: { value: 'my otlp' },
        });
        fireEvent.change(utils.getByTestId('settingsOutputsFlyout.otlpEndpointInput'), {
          target: { value: 'collector.example.com:4317' },
        });
      };

      const change = (
        utils: ReturnType<typeof renderFlyout>['utils'],
        testSubj: string,
        value: string
      ) =>
        fireEvent.change(utils.getByTestId(`settingsOutputsFlyout.${testSubj}`), {
          target: { value },
        });

      const getTlsToggle = (utils: ReturnType<typeof renderFlyout>['utils']) =>
        within(utils.getByTestId('settingsOutputsFlyout.otlpTlsSettings')).getByRole('button', {
          name: /^TLS/,
        });

      const isTlsSectionOpen = (utils: ReturnType<typeof renderFlyout>['utils']) =>
        getTlsToggle(utils).getAttribute('aria-expanded');

      const createdPayload = async () => {
        await waitFor(() => {
          expect(mockSendPostOutput).toHaveBeenCalled();
        });
        return mockSendPostOutput.mock.calls[0][0] as any;
      };

      const updatedPayload = async () => {
        await waitFor(() => {
          expect(mockSendPutOutput).toHaveBeenCalled();
        });
        return mockSendPutOutput.mock.calls[0][1] as any;
      };

      it('should be collapsed by default, and link to the versioned TLS spec', () => {
        const { utils } = renderFlyout();
        selectOtlpType(utils);

        expect(isTlsSectionOpen(utils)).toBe('false');
        expect(
          utils.getByTestId('settingsOutputsFlyout.otlpSpecLink.configTls').getAttribute('href')
        ).toBe(
          'https://github.com/open-telemetry/opentelemetry-collector/blob/v0.155.0/config/configtls/README.md'
        );
      });

      it('should be open when the output has TLS settings, and show them', () => {
        const { utils } = renderFlyout(otlpOutputWithTls);

        expect(isTlsSectionOpen(utils)).toBe('true');
        expect(utils.getByTestId('settingsOutputsFlyout.otlpTlsCaPemInput')).toHaveValue(CA_PEM);
        expect(utils.getByTestId('settingsOutputsFlyout.otlpTlsMinVersionInput')).toHaveValue(
          '1.2'
        );
        expect(utils.getByText('Replace Client key, PEM')).toBeInTheDocument();
      });

      it('should leave TLS out of a new output without TLS settings', async () => {
        const { utils } = renderFlyout();
        fillNewOtlpOutput(utils);
        fireEvent.click(utils.getByText('Save and apply settings'));

        const payload = await createdPayload();
        expect(payload.otlp_exporter.tls).toBeUndefined();
        expect(payload.secrets).toBeUndefined();
      });

      it('should create an output with TLS settings and the client key as a secret', async () => {
        const { utils } = renderFlyout();
        fillNewOtlpOutput(utils);
        fireEvent.click(getTlsToggle(utils));
        expect(isTlsSectionOpen(utils)).toBe('true');

        change(utils, 'otlpTlsCaPemInput', `${CA_PEM}\n`);
        change(utils, 'otlpTlsCertPemInput', CERT_PEM);
        change(utils, 'otlpTlsKeyPemInput', KEY_PEM);
        change(utils, 'otlpTlsMaxVersionInput', '1.3');
        fireEvent.click(utils.getByTestId('settingsOutputsFlyout.otlpTlsInsecureSkipVerifyInput'));
        fireEvent.click(utils.getByText('Save and apply settings'));

        const payload = await createdPayload();
        // the switches that are off and were never set are left out
        expect(payload.otlp_exporter.tls).toEqual({
          insecure_skip_verify: true,
          server_name_override: null,
          ca_pem: CA_PEM,
          ca_file: null,
          cert_pem: CERT_PEM,
          cert_file: null,
          key_file: null,
          min_version: null,
          max_version: '1.3',
          cipher_suites: null,
          curve_preferences: null,
          reload_interval: null,
        });
        expect(payload.otlp_exporter.tls).not.toHaveProperty('key_pem');
        expect(payload.secrets).toEqual({ otlp_exporter: { tls: { key_pem: KEY_PEM } } });
      });

      it('should create an output with a cipher suite picked from the list', async () => {
        const { utils } = renderFlyout();
        fillNewOtlpOutput(utils);
        fireEvent.click(getTlsToggle(utils));

        const cipherSuitesInput = within(
          utils.getByTestId('settingsOutputsFlyout.otlpTlsCipherSuitesInput')
        ).getByTestId('comboBoxSearchInput');
        fireEvent.change(cipherSuitesInput, {
          target: { value: 'TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384' },
        });
        const optionsList = await utils.findByTestId(
          /settingsOutputsFlyout\.otlpTlsCipherSuitesInput-optionsList/
        );
        fireEvent.click(
          within(optionsList).getByRole('option', {
            name: 'TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384',
          })
        );
        fireEvent.click(utils.getByText('Save and apply settings'));

        const payload = await createdPayload();
        expect(payload.otlp_exporter.tls).toEqual(
          expect.objectContaining({ cipher_suites: ['TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384'] })
        );
        expect(payload.secrets).toBeUndefined();
      });

      it('should send the authentication credential and the client key together', async () => {
        const { utils } = renderFlyout();
        fillNewOtlpOutput(utils);
        change(utils, 'otlpAuthTypeInput', 'auth_header');
        change(utils, 'otlpAuthCredentialInput', 'my-credential');
        change(utils, 'otlpTlsCertFileInput', '/etc/cert.pem');
        change(utils, 'otlpTlsKeyPemInput', KEY_PEM);
        fireEvent.click(utils.getByText('Save and apply settings'));

        const payload = await createdPayload();
        expect(payload.secrets).toEqual({
          auth: { credential: 'my-credential' },
          otlp_exporter: { tls: { key_pem: KEY_PEM } },
        });
      });

      it('should keep the stored client key, and send cleared settings as null', async () => {
        const { utils } = renderFlyout(otlpOutputWithTls);
        clear(utils, 'otlpTlsCaPemInput');
        fireEvent.click(utils.getByText('Save and apply settings'));

        const payload = await updatedPayload();
        expect(payload.otlp_exporter.tls).toEqual(
          expect.objectContaining({
            ca_pem: null,
            cert_pem: CERT_PEM,
            min_version: '1.2',
            cipher_suites: ['TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256'],
          })
        );
        expect(payload.secrets).toBeUndefined();
      });

      it('should remove the stored client key with the Remove action', async () => {
        const { utils } = renderFlyout(otlpOutputWithTls);
        fireEvent.click(utils.getByText('Remove Client key, PEM'));
        expect(
          utils.getByText('The saved Client key, PEM is removed when you save.')
        ).toBeInTheDocument();
        change(utils, 'otlpTlsKeyFileInput', '/etc/key.pem');
        fireEvent.click(utils.getByText('Save and apply settings'));

        const payload = await updatedPayload();
        expect(payload.otlp_exporter.tls).toEqual(
          expect.objectContaining({ key_file: '/etc/key.pem' })
        );
        expect(payload.secrets).toEqual({ otlp_exporter: { tls: { key_pem: null } } });
      });

      it('should keep the stored client key when its removal is cancelled', async () => {
        const { utils } = renderFlyout(otlpOutputWithTls);
        fireEvent.click(utils.getByText('Remove Client key, PEM'));
        fireEvent.click(utils.getByText('Cancel Client key, PEM removal'));
        expect(utils.getByText('Replace Client key, PEM')).toBeInTheDocument();
        change(utils, 'nameInput', 'renamed otlp output');
        fireEvent.click(utils.getByText('Save and apply settings'));

        const payload = await updatedPayload();
        expect(payload.secrets).toBeUndefined();
      });

      it('should not save an empty replacement of the stored client key', async () => {
        const { utils } = renderFlyout(otlpOutputWithTls);
        fireEvent.click(utils.getByText('Replace Client key, PEM'));
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(
            utils.getByText('Enter the new client key, or cancel the change')
          ).toBeInTheDocument();
        });
        expect(mockSendPutOutput).not.toHaveBeenCalled();
      });

      it('should send tls: null when all the TLS settings are cleared', async () => {
        const { utils } = renderFlyout(otlpOutputWithTls);
        clear(utils, 'otlpTlsCaPemInput');
        clear(utils, 'otlpTlsCertPemInput');
        change(utils, 'otlpTlsMinVersionInput', '');
        fireEvent.click(
          within(utils.getByTestId('settingsOutputsFlyout.otlpTlsCipherSuitesInput')).getByRole(
            'button',
            { name: /Clear input/ }
          )
        );
        fireEvent.click(utils.getByText('Remove Client key, PEM'));
        fireEvent.click(utils.getByText('Save and apply settings'));

        const payload = await updatedPayload();
        expect(payload.otlp_exporter.tls).toBeNull();
        expect(payload.secrets).toEqual({ otlp_exporter: { tls: { key_pem: null } } });
      });

      it('should not remove the TPM secrets set with the API when the settings are cleared', async () => {
        const { utils } = renderFlyout({
          ...otlpOutput,
          otlp_exporter: { ...otlpOutput.otlp_exporter, tls: { ca_pem: CA_PEM } },
          secrets: {
            otlp_exporter: { tls: { tpm: { owner_auth: { id: 'owner-auth-secret-id' } } } },
          },
        } as Output);
        clear(utils, 'otlpTlsCaPemInput');
        fireEvent.click(utils.getByText('Save and apply settings'));

        const payload = await updatedPayload();
        expect(payload.otlp_exporter.tls).toEqual(expect.objectContaining({ ca_pem: null }));
        // neither `tls` nor `tpm` is null, which would remove the TPM secret
        expect(payload.otlp_exporter.tls).not.toHaveProperty('tpm');
        expect(payload.secrets).toBeUndefined();
      });

      it('should not send TLS settings for an output whose only TLS data are TPM secrets', async () => {
        const { utils } = renderFlyout({
          ...otlpOutput,
          secrets: {
            otlp_exporter: { tls: { tpm: { owner_auth: { id: 'owner-auth-secret-id' } } } },
          },
        } as Output);
        change(utils, 'nameInput', 'renamed otlp output');
        fireEvent.click(utils.getByText('Save and apply settings'));

        const payload = await updatedPayload();
        expect(payload.otlp_exporter).not.toHaveProperty('tls');
      });

      it('should show the errors of settings that cannot be set together, and disable saving', () => {
        const { utils } = renderFlyout(otlpOutputWithTls);
        const saveButton = utils.getByTestId('saveApplySettingsBtn');

        change(utils, 'otlpTlsCaFileInput', '/etc/ca.pem');
        expect(
          utils.getByText('Specify the certificate authority either as PEM or as a file, not both')
        ).toBeInTheDocument();
        expect(saveButton).toBeDisabled();

        clear(utils, 'otlpTlsCaPemInput');
        expect(
          utils.queryByText(
            'Specify the certificate authority either as PEM or as a file, not both'
          )
        ).toBeNull();
        expect(saveButton).not.toBeDisabled();

        change(utils, 'otlpTlsMaxVersionInput', '1.1');
        expect(utils.getByText(/cannot be lower than the minimum TLS version/)).toBeInTheDocument();
        expect(saveButton).toBeDisabled();
      });

      it('should require the client key of a client certificate', async () => {
        const { utils } = renderFlyout();
        fillNewOtlpOutput(utils);
        change(utils, 'otlpTlsCertPemInput', CERT_PEM);

        expect(
          utils.getByText(/Specify the client key of the client certificate/)
        ).toBeInTheDocument();
        expect(utils.getByTestId('saveApplySettingsBtn')).toBeDisabled();
      });

      it('should keep the TLS settings when the protocol changes', async () => {
        const { utils } = renderFlyout(otlpOutputWithTls);
        fireEvent.click(utils.getByLabelText('HTTP/Protobuf'));
        change(utils, 'otlpEndpointInput', 'https://collector.example.com:4318');
        fireEvent.click(utils.getByText('Save and apply settings'));

        const payload = await updatedPayload();
        expect(payload.otlp_exporter.protocol).toBe('http/protobuf');
        expect(payload.otlp_exporter.tls).toEqual(expect.objectContaining({ ca_pem: CA_PEM }));
      });

      it('should keep the section open while a setting shows an error, and say why', () => {
        const { utils } = renderFlyout(otlpOutputWithTls);
        change(utils, 'otlpTlsCaFileInput', '/etc/ca.pem');

        expect(getTlsToggle(utils)).toBeDisabled();
        expect(getTlsToggle(utils)).toHaveTextContent(
          'Fix the errors in this section to collapse it'
        );
        expect(isTlsSectionOpen(utils)).toBe('true');

        clear(utils, 'otlpTlsCaFileInput');

        expect(getTlsToggle(utils)).not.toBeDisabled();
        expect(
          utils.queryByTestId('settingsOutputsFlyout.otlpTlsSettingsErrors')
        ).not.toBeInTheDocument();
        fireEvent.click(getTlsToggle(utils));
        expect(isTlsSectionOpen(utils)).toBe('false');
      });

      it('should keep the section open once an error that opened it is fixed', async () => {
        const { utils } = renderFlyout(otlpOutputWithTls);
        fireEvent.click(utils.getByText('Replace Client key, PEM'));
        fireEvent.click(getTlsToggle(utils));
        expect(isTlsSectionOpen(utils)).toBe('false');

        fireEvent.click(utils.getByText('Save and apply settings'));
        await waitFor(() => {
          expect(isTlsSectionOpen(utils)).toBe('true');
        });

        change(utils, 'otlpTlsKeyPemInput', KEY_PEM);

        expect(
          utils.queryByTestId('settingsOutputsFlyout.otlpTlsSettingsErrors')
        ).not.toBeInTheDocument();
        expect(isTlsSectionOpen(utils)).toBe('true');
      });

      it('should reject a value that is not PEM in a PEM setting', async () => {
        const { utils } = renderFlyout(otlpOutputWithTls);
        change(utils, 'otlpTlsCaPemInput', '/etc/ssl/ca.pem');
        fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpTlsCaPemInput'));

        expect(utils.getByText(/Paste the PEM content/)).toBeInTheDocument();
        expect(utils.getByTestId('saveApplySettingsBtn')).toBeDisabled();
      });

      it('should show a stored TLS version that the collector does not support, and reject it', async () => {
        const { utils } = renderFlyout({
          ...otlpOutputWithTls,
          otlp_exporter: {
            ...otlpOutput.otlp_exporter,
            tls: { ...storedTls, min_version: '1.2.0' },
          },
        } as Output);

        expect(utils.getByTestId('settingsOutputsFlyout.otlpTlsMinVersionInput')).toHaveValue(
          '1.2.0'
        );
        change(utils, 'nameInput', 'renamed otlp output');
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(utils.getByText(/"1.2.0" is not a TLS version/)).toBeInTheDocument();
        });
        expect(mockSendPutOutput).not.toHaveBeenCalled();
      });

      it('should reject unknown cipher suites, and insecure ones that are not allowed', async () => {
        const { utils } = renderFlyout({
          ...otlpOutputWithTls,
          otlp_exporter: {
            ...otlpOutput.otlp_exporter,
            tls: { ...storedTls, cipher_suites: ['TLS_TYPO', 'TLS_RSA_WITH_RC4_128_SHA'] },
          },
        } as Output);

        expect(
          utils.getByText(/to use the insecure cipher suite TLS_RSA_WITH_RC4_128_SHA/)
        ).toBeInTheDocument();
        fireEvent.click(
          utils.getByTestId('settingsOutputsFlyout.otlpTlsIncludeInsecureCipherSuitesInput')
        );
        fireEvent.click(utils.getByText('Save and apply settings'));

        await waitFor(() => {
          expect(
            utils.getByText('"TLS_TYPO" is not a cipher suite that the collector supports')
          ).toBeInTheDocument();
        });
        expect(mockSendPutOutput).not.toHaveBeenCalled();
      });

      it('should show the Fleet Server version that OTLP outputs require on their secrets', () => {
        const { utils } = renderFlyout();
        fillNewOtlpOutput(utils);
        change(utils, 'otlpAuthTypeInput', 'auth_header');

        expect(
          utils.getAllByText(
            'This field uses secret storage and requires Fleet Server v9.6.0 and above.'
          )
        ).toHaveLength(2);
      });

      it('should rename a preconfigured output whose read-only TLS settings would not be valid', async () => {
        const { utils } = renderFlyout({
          ...otlpOutput,
          is_preconfigured: true,
          allow_edit: ['name'],
          otlp_exporter: {
            ...otlpOutput.otlp_exporter,
            tls: { ca_pem: 'not pem', ca_file: '/etc/ca.pem', reload_interval: '+1h' },
          },
        } as Output);
        change(utils, 'nameInput', 'renamed otlp output');

        expect(utils.queryByText(/either as PEM or as a file/)).toBeNull();
        fireEvent.click(utils.getByText('Save and apply settings'));

        const payload = await updatedPayload();
        expect(payload.name).toBe('renamed otlp output');
        expect(payload.otlp_exporter).toBeUndefined();
      });

      it('should replace the client key of a preconfigured output that only allows editing secrets', async () => {
        const { utils } = renderFlyout({
          ...otlpOutputWithTls,
          is_preconfigured: true,
          allow_edit: ['secrets'],
        } as Output);

        expect(utils.getByTestId('settingsOutputsFlyout.otlpTlsCaPemInput')).toBeDisabled();
        // removing the key would leave the read-only client certificate without its key
        expect(utils.queryByText('Remove Client key, PEM')).toBeNull();

        fireEvent.click(utils.getByText('Replace Client key, PEM'));
        change(utils, 'otlpTlsKeyPemInput', KEY_PEM);
        fireEvent.click(utils.getByText('Save and apply settings'));

        const payload = await updatedPayload();
        expect(payload.otlp_exporter).toBeUndefined();
        expect(payload.secrets).toEqual({ otlp_exporter: { tls: { key_pem: KEY_PEM } } });
      });

      it('should reject a private key pasted in the client certificate', () => {
        const { utils } = renderFlyout(otlpOutputWithTls);
        change(utils, 'otlpTlsCertPemInput', `${CERT_PEM}\n${KEY_PEM}`);
        fireEvent.blur(utils.getByTestId('settingsOutputsFlyout.otlpTlsCertPemInput'));

        expect(
          utils.getByText(/Remove the private key: this setting is saved in plain text/)
        ).toBeInTheDocument();
        expect(utils.getByTestId('saveApplySettingsBtn')).toBeDisabled();
      });

      it('should add the first client key of a read-only client certificate that needs one', async () => {
        const { utils } = renderFlyout({
          ...otlpOutput,
          is_preconfigured: true,
          allow_edit: ['secrets'],
          otlp_exporter: { ...otlpOutput.otlp_exporter, tls: storedTls },
        } as Output);

        change(utils, 'otlpTlsKeyPemInput', KEY_PEM);
        fireEvent.click(utils.getByText('Save and apply settings'));

        const payload = await updatedPayload();
        expect(payload.otlp_exporter).toBeUndefined();
        expect(payload.secrets).toEqual({ otlp_exporter: { tls: { key_pem: KEY_PEM } } });
      });

      it.each([
        ['no client certificate', { ca_pem: CA_PEM }],
        ['a key file', { cert_file: '/etc/cert.pem', key_file: '/etc/key.pem' }],
        [
          'a client certificate set both as PEM and as a file',
          { cert_pem: CERT_PEM, cert_file: '/etc/cert.pem' },
        ],
      ])('should not offer to add a client key to read-only TLS settings with %s', (_name, tls) => {
        const { utils } = renderFlyout({
          ...otlpOutput,
          is_preconfigured: true,
          allow_edit: ['secrets'],
          otlp_exporter: { ...otlpOutput.otlp_exporter, tls },
        } as Output);

        // a key would make the read-only settings invalid, and they cannot be changed
        expect(utils.getByTestId('settingsOutputsFlyout.otlpTlsKeyPemInput')).toBeDisabled();
      });

      it('should not offer to change the client key of a preconfigured output that does not allow editing secrets', async () => {
        const { utils } = renderFlyout({
          ...otlpOutputWithTls,
          is_preconfigured: true,
          allow_edit: ['otlp_exporter'],
        } as Output);

        expect(utils.getByText('The saved Client key, PEM is hidden.')).toBeInTheDocument();
        expect(utils.queryByText('Replace Client key, PEM')).toBeNull();
        expect(utils.queryByText('Remove Client key, PEM')).toBeNull();

        change(utils, 'otlpTlsCaFileInput', '/etc/ca.pem');
        clear(utils, 'otlpTlsCaPemInput');
        fireEvent.click(utils.getByText('Save and apply settings'));

        const payload = await updatedPayload();
        expect(payload.otlp_exporter.tls).toEqual(
          expect.objectContaining({ ca_pem: null, ca_file: '/etc/ca.pem' })
        );
        expect(payload.secrets).toBeUndefined();
      });

      it('should send neither TLS settings nor secrets for a preconfigured output that only allows renaming', async () => {
        const { utils } = renderFlyout({
          ...otlpOutputWithTls,
          is_preconfigured: true,
          allow_edit: ['name'],
        });
        change(utils, 'nameInput', 'renamed otlp output');
        fireEvent.click(utils.getByText('Save and apply settings'));

        const payload = await updatedPayload();
        expect(payload.otlp_exporter).toBeUndefined();
        expect(payload.secrets).toBeUndefined();
      });
    });

    it('should rename a preconfigured output whose locked queue the form would reject', async () => {
      const { utils } = renderFlyout({
        ...otlpOutput,
        is_preconfigured: true,
        allow_edit: ['name'],
        otlp_exporter: {
          ...otlpOutput.otlp_exporter,
          sending_queue: { queue_size: 0 },
        },
      } as any);

      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
        target: { value: 'renamed otlp output' },
      });
      fireEvent.click(utils.getByText('Save and apply settings'));

      await waitFor(() => {
        expect(mockSendPutOutput).toHaveBeenCalledWith('outputOtlp', {
          name: 'renamed otlp output',
          type: 'otlp',
          is_default: false,
          is_default_monitoring: false,
        });
      });
    });

    it('should not send the exporter of a preconfigured output that only allows renaming', async () => {
      const { utils } = renderFlyout({
        ...otlpOutput,
        is_preconfigured: true,
        allow_edit: ['name'],
      });

      expect(utils.getByTestId('settingsOutputsFlyout.otlpEndpointInput')).toBeDisabled();

      fireEvent.change(utils.getByTestId('settingsOutputsFlyout.nameInput'), {
        target: { value: 'renamed otlp output' },
      });
      fireEvent.click(utils.getByText('Save and apply settings'));

      await waitFor(() => {
        expect(mockSendPutOutput).toHaveBeenCalledWith('outputOtlp', {
          name: 'renamed otlp output',
          type: 'otlp',
          is_default: false,
          is_default_monitoring: false,
        });
      });
    });
  });
});
