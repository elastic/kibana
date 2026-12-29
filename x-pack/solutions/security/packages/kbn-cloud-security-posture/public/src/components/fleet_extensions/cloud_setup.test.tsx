/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type {
  NewPackagePolicy,
  NewPackagePolicyInput,
  PackageInfo,
  RegistryVarsEntry,
} from '@kbn/fleet-plugin/common';
import { SetupTechnology } from '@kbn/fleet-plugin/public';
import type { CloudSetup as ICloudSetup } from '@kbn/cloud-plugin/public';
import type { IUiSettingsClient } from '@kbn/core/public';
import type { PackagePolicyValidationResults } from '@kbn/fleet-plugin/common/services';
import {
  ADVANCED_OPTION_ACCORDION_TEST_SUBJ,
  NAMESPACE_INPUT_TEST_SUBJ,
} from '@kbn/cloud-security-posture-common';
import { CloudSetup } from './cloud_setup';
import {
  AWS_PROVIDER,
  AWS_REGIONS_FIELD_TEST_SUBJ,
  AWS_REGIONS_VAR_NAME,
  AZURE_PROVIDER,
  GCP_PROVIDER,
} from './constants';
import type { CloudProviders, CloudSetupConfig } from './types';
import { useCloudSetup } from './hooks/use_cloud_setup_context';
import { useLoadCloudSetup } from './hooks/use_load_cloud_setup';
import { createCloudSetupMock } from './test/cloud_setup_mocks';

jest.mock('@kbn/fleet-plugin/public', () => ({
  ...jest.requireActual('@kbn/fleet-plugin/public'),
  NamespaceComboBox: ({ 'data-test-subj': dataTestSubj }: { 'data-test-subj': string }) => (
    <div data-test-subj={dataTestSubj} />
  ),
  SetupTechnologySelector: () => null,
  LazyPackagePolicyInputVarField: ({
    varDef,
    errors,
  }: {
    varDef: RegistryVarsEntry;
    errors?: string[] | null;
  }) => (
    <>
      <span>{varDef.title}</span>
      {errors?.map((error) => (
        <span key={error}>{error}</span>
      ))}
    </>
  ),
}));

jest.mock('./cloud_setup_context', () => ({
  CloudSetupProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('./hooks/use_cloud_setup_context');
jest.mock('./hooks/use_load_cloud_setup');

// Child components have their own tests.
jest.mock('./provider_selector', () => ({ ProviderSelector: () => null }));
jest.mock('./integration_settings', () => ({ IntegrationSettings: () => null }));
jest.mock('./aws_credentials_form/aws_account_type_selector', () => ({
  AwsAccountTypeSelect: () => null,
}));
jest.mock('./gcp_credentials_form/gcp_account_type_selector', () => ({
  GcpAccountTypeSelect: () => null,
}));
jest.mock('./azure_credentials_form/azure_account_type_selector', () => ({
  AzureAccountTypeSelect: () => null,
}));
jest.mock('./aws_credentials_form/aws_credentials_form', () => ({
  AwsCredentialsForm: () => null,
}));
jest.mock('./aws_credentials_form/aws_credentials_form_agentless', () => ({
  AwsCredentialsFormAgentless: () => null,
}));
jest.mock('./gcp_credentials_form/gcp_credential_form', () => ({ GcpCredentialsForm: () => null }));
jest.mock('./gcp_credentials_form/gcp_credentials_form_agentless', () => ({
  GcpCredentialsFormAgentless: () => null,
}));
jest.mock('./azure_credentials_form/azure_credentials_form', () => ({
  AzureCredentialsForm: () => null,
}));
jest.mock('./azure_credentials_form/azure_credentials_form_agentless', () => ({
  AzureCredentialsFormAgentless: () => null,
}));

const mockUseCloudSetup = useCloudSetup as jest.Mock;
const mockUseLoadCloudSetup = useLoadCloudSetup as jest.Mock;

const REGIONS_TITLE = 'Regions to scan';

const packageInfoWithoutRegions = {
  name: 'cloud_security_posture',
  version: '3.0.0',
  data_streams: [
    {
      streams: [
        {
          input: 'cloudbeat/cis_aws',
          vars: [{ name: 'aws.account_type', type: 'text', title: 'Account type' }],
        },
      ],
    },
  ],
} as unknown as PackageInfo;

const packageInfoWithRegions = {
  ...packageInfoWithoutRegions,
  data_streams: [
    {
      streams: [
        {
          input: 'cloudbeat/cis_aws',
          vars: [
            { name: 'aws.account_type', type: 'text', title: 'Account type' },
            {
              name: AWS_REGIONS_VAR_NAME,
              type: 'text',
              title: REGIONS_TITLE,
              multi: true,
              required: false,
            },
          ],
        },
      ],
    },
  ],
} as unknown as PackageInfo;

const input: NewPackagePolicyInput = {
  type: 'cloudbeat/cis_aws',
  policy_template: 'cspm',
  enabled: true,
  streams: [
    {
      enabled: true,
      data_stream: { type: 'logs', dataset: 'cloud_security_posture.findings' },
      vars: {},
    },
  ],
};

const newPolicy: NewPackagePolicy = {
  name: 'cspm-1',
  namespace: 'default',
  enabled: true,
  policy_id: 'agent-policy-1',
  policy_ids: ['agent-policy-1'],
  inputs: [input],
};

const renderCloudSetup = ({
  provider,
  namespaceSupportEnabled,
  packageInfo,
  validationResults,
}: {
  provider: CloudProviders;
  namespaceSupportEnabled: boolean;
  packageInfo: PackageInfo;
  validationResults?: PackagePolicyValidationResults;
}) => {
  const config = { namespaceSupportEnabled } as CloudSetupConfig;
  mockUseCloudSetup.mockReturnValue(createCloudSetupMock({ config }));
  mockUseLoadCloudSetup.mockReturnValue({
    input,
    selectedProvider: provider,
    setEnabledPolicyInput: jest.fn(),
    setupTechnology: SetupTechnology.AGENT_BASED,
    updateSetupTechnology: jest.fn(),
    shouldRenderAgentlessSelector: false,
    hasInvalidRequiredVars: false,
  });

  return render(
    <I18nProvider>
      <CloudSetup
        configuration={config}
        cloud={{} as ICloudSetup}
        uiSettings={{} as IUiSettingsClient}
        isEditPage={false}
        isValid={true}
        newPolicy={newPolicy}
        updatePolicy={jest.fn()}
        packageInfo={packageInfo}
        validationResults={validationResults}
      />
    </I18nProvider>
  );
};

describe('CloudSetup Advanced options', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows the accordion and the regions field for AWS when the package declares aws.regions', async () => {
    renderCloudSetup({
      provider: AWS_PROVIDER,
      namespaceSupportEnabled: false,
      packageInfo: packageInfoWithRegions,
    });

    expect(screen.getByTestId(ADVANCED_OPTION_ACCORDION_TEST_SUBJ)).toBeInTheDocument();
    expect(await screen.findByTestId(AWS_REGIONS_FIELD_TEST_SUBJ)).toBeInTheDocument();
    expect(screen.getByText(REGIONS_TITLE)).toBeInTheDocument();
    expect(screen.queryByTestId(NAMESPACE_INPUT_TEST_SUBJ)).not.toBeInTheDocument();
  });

  it('shows the namespace field and the regions field for AWS when both apply', async () => {
    renderCloudSetup({
      provider: AWS_PROVIDER,
      namespaceSupportEnabled: true,
      packageInfo: packageInfoWithRegions,
    });

    expect(screen.getByTestId(ADVANCED_OPTION_ACCORDION_TEST_SUBJ)).toBeInTheDocument();
    expect(screen.getByTestId(NAMESPACE_INPUT_TEST_SUBJ)).toBeInTheDocument();
    expect(await screen.findByTestId(AWS_REGIONS_FIELD_TEST_SUBJ)).toBeInTheDocument();
  });

  it("passes Fleet's validation errors for aws.regions to the regions field", async () => {
    const regionsError =
      'Strings starting with special YAML characters like * or & need to be enclosed in double quotes.';
    renderCloudSetup({
      provider: AWS_PROVIDER,
      namespaceSupportEnabled: false,
      packageInfo: packageInfoWithRegions,
      validationResults: {
        name: null,
        description: null,
        namespace: null,
        additional_datastreams_permissions: null,
        condition: null,
        // This test package has a single policy template, so Fleet keys the input by its type.
        inputs: {
          'cloudbeat/cis_aws': {
            streams: {
              'cloud_security_posture.findings': {
                vars: { [AWS_REGIONS_VAR_NAME]: [regionsError] },
              },
            },
          },
        },
      },
    });

    expect(await screen.findByText(regionsError)).toBeInTheDocument();
  });

  it('hides the accordion for AWS when the package does not declare aws.regions and namespaces are off', () => {
    renderCloudSetup({
      provider: AWS_PROVIDER,
      namespaceSupportEnabled: false,
      packageInfo: packageInfoWithoutRegions,
    });

    expect(screen.queryByTestId(ADVANCED_OPTION_ACCORDION_TEST_SUBJ)).not.toBeInTheDocument();
    expect(screen.queryByTestId(AWS_REGIONS_FIELD_TEST_SUBJ)).not.toBeInTheDocument();
  });

  it('shows only the namespace field for AWS when the package does not declare aws.regions', () => {
    renderCloudSetup({
      provider: AWS_PROVIDER,
      namespaceSupportEnabled: true,
      packageInfo: packageInfoWithoutRegions,
    });

    expect(screen.getByTestId(ADVANCED_OPTION_ACCORDION_TEST_SUBJ)).toBeInTheDocument();
    expect(screen.getByTestId(NAMESPACE_INPUT_TEST_SUBJ)).toBeInTheDocument();
    expect(screen.queryByTestId(AWS_REGIONS_FIELD_TEST_SUBJ)).not.toBeInTheDocument();
  });

  it.each<CloudProviders>([GCP_PROVIDER, AZURE_PROVIDER])(
    'shows the namespace field but not the regions field for %s',
    (provider) => {
      renderCloudSetup({
        provider,
        namespaceSupportEnabled: true,
        packageInfo: packageInfoWithRegions,
      });

      expect(screen.getByTestId(ADVANCED_OPTION_ACCORDION_TEST_SUBJ)).toBeInTheDocument();
      expect(screen.getByTestId(NAMESPACE_INPUT_TEST_SUBJ)).toBeInTheDocument();
      expect(screen.queryByTestId(AWS_REGIONS_FIELD_TEST_SUBJ)).not.toBeInTheDocument();
    }
  );

  it.each<CloudProviders>([GCP_PROVIDER, AZURE_PROVIDER])(
    'hides the accordion for %s when namespaces are off, even if the package declares aws.regions',
    (provider) => {
      renderCloudSetup({
        provider,
        namespaceSupportEnabled: false,
        packageInfo: packageInfoWithRegions,
      });

      expect(screen.queryByTestId(ADVANCED_OPTION_ACCORDION_TEST_SUBJ)).not.toBeInTheDocument();
      expect(screen.queryByTestId(AWS_REGIONS_FIELD_TEST_SUBJ)).not.toBeInTheDocument();
    }
  );
});
