/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import type { RegistryVarsEntry } from '../../../../../common/types/models/epm';
import { I18nProvider } from '@kbn/i18n-react';

jest.mock('../../onboarding_flow_context', () => ({ useOnboardingFlow: jest.fn() }));
jest.mock('./use_service_settings', () => ({ useServiceSettings: jest.fn() }));
jest.mock('./service_settings_flyout', () => ({ ServiceSettingsFlyout: () => null }));
jest.mock('./duplicate_service_modal', () => ({
  DuplicateServiceModal: ({ suggestedName }: { suggestedName: string }) => (
    <div data-test-subj="duplicate-modal">{suggestedName}</div>
  ),
}));
jest.mock('../service_search_filter', () => ({ ServiceSearchFilter: () => null }));
jest.mock('./duplicate_name', () => ({
  ...jest.requireActual('./duplicate_name'),
  buildDuplicateName: (base: string) => `${base} [Duplicate]`,
}));
jest.mock('@kbn/ui-callout', () => ({ KbnWarningCallout: () => null }));
// Only the agent-based method renders it, and none of these tests look at it.
jest.mock('./output_field', () => ({ OutputField: () => null }));
jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => ({
    services: {
      docLinks: { links: { fleet: { datastreams: 'https://example.com/datastreams' } } },
    },
  }),
}));

import { useOnboardingFlow } from '../../onboarding_flow_context';
import { useServiceSettings } from './use_service_settings';
import type { AwsServiceMatrixEntry } from '../../aws_service_matrix';
import type { ServiceInstance } from './use_service_settings';
import { ServiceSettingsStep } from '.';

function makeService(
  id: string,
  deploymentMethods: AwsServiceMatrixEntry['deploymentMethods']
): AwsServiceMatrixEntry {
  return {
    id,
    name: `Service ${id}`,
    signalTypes: ['logs'],
    dataStreams: [],
    packageName: 'aws',
    deploymentMethods,
    inputs: [],
    defaultEnabled: true,
    defaultEnabledInputs: [],
    showInUI: true,
    isManifestLoaded: true,
    isManifestError: false,
    isStaticAgentBasedOnly: false,
  };
}

function makeVarDef(name: string): RegistryVarsEntry {
  return { name, type: 'text', title: name, required: true, show_user: true } as RegistryVarsEntry;
}

// The flow context stamps `settingsScope: 'ecf'` on entries showing the ECF-minimal view.
const ECF_SVC: AwsServiceMatrixEntry = {
  ...makeService('ecf_svc', [{ method: 'ecf' }]),
  settingsScope: 'ecf',
};
const AGENTLESS_SVC = makeService('agentless_svc', [
  { method: 'managed_integration', preferred: true },
]);
const BOTH_SVC = makeService('both_svc', [
  { method: 'managed_integration', preferred: true },
  { method: 'ecf' },
]);
const ECF_CONFIGURABLE_SVC: AwsServiceMatrixEntry = {
  ...makeService('ecf_configurable_svc', [{ method: 'ecf' }]),
  settingsScope: 'ecf',
  dataStreams: ['cloudtrail'],
  inputs: ['aws-s3', 'aws-cloudwatch'],
  requiredConfig: ['bucket_arn', 'log_group_arn'],
  varDefsByInput: {
    'aws-s3': { bucket_arn: makeVarDef('bucket_arn') },
    'aws-cloudwatch': { log_group_arn: makeVarDef('log_group_arn') },
  },
};

function makeInstance(
  instanceId: string,
  serviceId: string,
  name: string,
  isDuplicate: boolean
): ServiceInstance {
  return { instanceId, serviceId, name, isDuplicate };
}

function renderStep(
  instances: ServiceInstance[],
  servicesMap: Map<string, AwsServiceMatrixEntry>,
  overrides: Record<string, unknown> = {},
  flowOverrides: Record<string, unknown> = {}
) {
  (useOnboardingFlow as jest.Mock).mockReturnValue({
    agentBasedDeployment: { agentHostsMode: 'existing' },
    ...flowOverrides,
    awsServicesMap: servicesMap,
    detectAndReviewStep: { policyIdsByInstance: {}, serviceStatuses: {} },
    servicesStep: { selectedServiceIds: instances.map((i) => i.serviceId) },
    refetchAwsServiceMatrix: jest.fn(),
  });
  (useServiceSettings as jest.Mock).mockReturnValue({
    globalRegion: 'us-east-1',
    integrationName: 'my-aws',
    setIntegrationName: jest.fn(),
    integrationNameError: undefined,
    description: '',
    setDescription: jest.fn(),
    descriptionError: undefined,
    hasPolicyServices: true,
    setGlobalRegion: jest.fn(),
    instances,
    filteredInstances: instances,
    incompleteInstances: [],
    incompleteInstanceIds: new Set(),
    searchQuery: '',
    setSearchQuery: jest.fn(),
    signalFilter: 'all',
    setSignalFilter: jest.fn(),
    getServiceVars: jest.fn().mockReturnValue({ enabledDataStreams: [], varsByDataStream: {} }),
    setServiceFieldsAndInputs: jest.fn(),
    addDuplicate: jest.fn(),
    removeInstance: jest.fn(),
    allInstanceNames: instances.map((i) => i.name),
    namespace: '',
    setNamespace: jest.fn(),
    namespaceError: undefined,
    policySettings: {},
    setPolicySetting: jest.fn(),
    globalRegionTouched: false,
    setGlobalRegionTouched: jest.fn(),
    isReady: true,
    handleNext: jest.fn(),
    ...overrides,
  });
  render(
    <I18nProvider>
      <ServiceSettingsStep onContinue={jest.fn()} />
    </I18nProvider>
  );
}

describe('ServiceSettingsStep — actions column', () => {
  it('renders no ⋮ button for an ECF-only non-duplicate instance', () => {
    const inst = makeInstance('ecf_svc', 'ecf_svc', 'ECF Service', false);
    renderStep([inst], new Map([['ecf_svc', ECF_SVC]]));
    expect(
      screen.queryByTestId('serviceSettingsStep-actionsButton-ecf_svc')
    ).not.toBeInTheDocument();
  });

  it('shows Duplicate in ⋮ menu for an agentless service and opens the modal on click', () => {
    const inst = makeInstance('agentless_svc', 'agentless_svc', 'Agentless Service', false);
    renderStep([inst], new Map([['agentless_svc', AGENTLESS_SVC]]));

    fireEvent.click(screen.getByTestId('serviceSettingsStep-actionsButton-agentless_svc'));
    expect(
      screen.getByTestId('serviceSettingsStep-duplicateAction-agentless_svc')
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('serviceSettingsStep-duplicateAction-agentless_svc'));
    expect(screen.getByTestId('duplicate-modal')).toBeInTheDocument();
  });

  it('suggests the policy name in the global namespace, where the duplicate starts', () => {
    const inst = makeInstance('agentless_svc', 'agentless_svc', 'Agentless Service', false);
    renderStep([inst], new Map([['agentless_svc', AGENTLESS_SVC]]), { namespace: 'prod' });

    fireEvent.click(screen.getByTestId('serviceSettingsStep-actionsButton-agentless_svc'));
    fireEvent.click(screen.getByTestId('serviceSettingsStep-duplicateAction-agentless_svc'));

    expect(screen.getByTestId('duplicate-modal')).toHaveTextContent('my-aws-prod [Duplicate]');
  });

  it('suggests a name from the service name when there is no integration name', () => {
    const inst = makeInstance('agentless_svc', 'agentless_svc', 'Agentless Service', false);
    renderStep([inst], new Map([['agentless_svc', AGENTLESS_SVC]]), { integrationName: '  ' });

    fireEvent.click(screen.getByTestId('serviceSettingsStep-actionsButton-agentless_svc'));
    fireEvent.click(screen.getByTestId('serviceSettingsStep-duplicateAction-agentless_svc'));

    expect(screen.getByTestId('duplicate-modal')).toHaveTextContent(
      'Service agentless_svc [Duplicate]'
    );
  });

  it('shows Duplicate in ⋮ menu for a service with both managed_integration and ecf methods', () => {
    const inst = makeInstance('both_svc', 'both_svc', 'Both Methods Service', false);
    renderStep([inst], new Map([['both_svc', BOTH_SVC]]));

    fireEvent.click(screen.getByTestId('serviceSettingsStep-actionsButton-both_svc'));
    expect(screen.getByTestId('serviceSettingsStep-duplicateAction-both_svc')).toBeInTheDocument();
  });

  it('shows only Remove in ⋮ menu for a pre-existing ECF duplicate', () => {
    const inst = makeInstance('ecf_dup', 'ecf_svc', 'ECF Duplicate', true);
    renderStep([inst], new Map([['ecf_svc', ECF_SVC]]));

    fireEvent.click(screen.getByTestId('serviceSettingsStep-actionsButton-ecf_dup'));
    expect(
      screen.queryByTestId('serviceSettingsStep-duplicateAction-ecf_dup')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('serviceSettingsStep-removeAction-ecf_dup')).toBeInTheDocument();
  });

  it('keeps ECF-only configurable services editable while hiding the ⋮ duplicate action', () => {
    const inst = makeInstance(
      'ecf_configurable_svc',
      'ecf_configurable_svc',
      'ECF Configurable Service',
      false
    );
    renderStep([inst], new Map([['ecf_configurable_svc', ECF_CONFIGURABLE_SVC]]));

    expect(screen.getByTestId('serviceSettingsStep-editButton-ecf_configurable_svc')).toBeVisible();
    expect(
      screen.queryByTestId('serviceSettingsStep-actionsButton-ecf_configurable_svc')
    ).not.toBeInTheDocument();
  });
});

describe('ServiceSettingsStep — global region lock', () => {
  function renderWithDeployState(detectAndReviewStep: {
    policyIdsByInstance?: Record<string, string>;
    serviceStatuses?: Record<string, string>;
  }) {
    (useOnboardingFlow as jest.Mock).mockReturnValue({
      awsServicesMap: new Map(),
      detectAndReviewStep: {
        policyIdsByInstance: detectAndReviewStep.policyIdsByInstance ?? {},
        serviceStatuses: detectAndReviewStep.serviceStatuses ?? {},
      },
      servicesStep: { selectedServiceIds: [] },
      refetchAwsServiceMatrix: jest.fn(),
    });
    (useServiceSettings as jest.Mock).mockReturnValue({
      globalRegion: 'us-east-1',
      integrationName: 'my-aws',
      setIntegrationName: jest.fn(),
      integrationNameError: undefined,
      description: '',
      setDescription: jest.fn(),
      descriptionError: undefined,
      hasPolicyServices: true,
      setGlobalRegion: jest.fn(),
      instances: [],
      filteredInstances: [],
      incompleteInstances: [],
      incompleteInstanceIds: new Set(),
      searchQuery: '',
      setSearchQuery: jest.fn(),
      signalFilter: 'all',
      setSignalFilter: jest.fn(),
      getServiceVars: jest.fn().mockReturnValue({ enabledDataStreams: [], varsByDataStream: {} }),
      setServiceFieldsAndInputs: jest.fn(),
      addDuplicate: jest.fn(),
      removeInstance: jest.fn(),
      allInstanceNames: [],
      namespace: '',
      setNamespace: jest.fn(),
      namespaceError: undefined,
      globalRegionTouched: false,
      setGlobalRegionTouched: jest.fn(),
      isReady: true,
      handleNext: jest.fn(),
    });
    render(
      <I18nProvider>
        <ServiceSettingsStep onContinue={jest.fn()} />
      </I18nProvider>
    );
  }

  it('disables the region combo box when policyIdsByInstance is non-empty', () => {
    renderWithDeployState({ policyIdsByInstance: { cloudtrail: 'policy-id-1' } });
    expect(screen.getByRole('combobox')).toBeDisabled();
  });

  it('disables the region combo box when a service status is in-progress', () => {
    renderWithDeployState({ serviceStatuses: { cloudtrail: 'receiving' } });
    expect(screen.getByRole('combobox')).toBeDisabled();
  });

  it('leaves the region combo box enabled when all statuses are error or timeout and policyIdsByInstance is empty', () => {
    renderWithDeployState({
      policyIdsByInstance: {},
      serviceStatuses: { cloudtrail: 'error', waf: 'timeout' },
    });
    expect(screen.getByRole('combobox')).not.toBeDisabled();
  });
});

describe('ServiceSettingsStep — manifest loading gate', () => {
  const PENDING_SVC: AwsServiceMatrixEntry = {
    ...makeService('pending_svc', [{ method: 'managed_integration', preferred: true }]),
    isManifestLoaded: false,
    isManifestError: false,
  };
  const LOADED_SVC = makeService('loaded_svc', [
    { method: 'managed_integration', preferred: true },
  ]);

  function renderWithManifestState(
    servicesMap: Map<string, AwsServiceMatrixEntry>,
    selectedServiceIds: string[]
  ) {
    (useOnboardingFlow as jest.Mock).mockReturnValue({
      awsServicesMap: servicesMap,
      detectAndReviewStep: { policyIdsByInstance: {}, serviceStatuses: {} },
      servicesStep: { selectedServiceIds },
      refetchAwsServiceMatrix: jest.fn(),
    });
    (useServiceSettings as jest.Mock).mockReturnValue({
      globalRegion: 'us-east-1',
      integrationName: 'my-aws',
      setIntegrationName: jest.fn(),
      integrationNameError: undefined,
      description: '',
      setDescription: jest.fn(),
      descriptionError: undefined,
      hasPolicyServices: true,
      setGlobalRegion: jest.fn(),
      instances: [],
      filteredInstances: [],
      incompleteInstances: [],
      incompleteInstanceIds: new Set(),
      searchQuery: '',
      setSearchQuery: jest.fn(),
      signalFilter: 'all',
      setSignalFilter: jest.fn(),
      getServiceVars: jest.fn().mockReturnValue({ enabledDataStreams: [], varsByDataStream: {} }),
      setServiceFieldsAndInputs: jest.fn(),
      addDuplicate: jest.fn(),
      removeInstance: jest.fn(),
      allInstanceNames: [],
      namespace: '',
      setNamespace: jest.fn(),
      namespaceError: undefined,
      globalRegionTouched: false,
      setGlobalRegionTouched: jest.fn(),
      isReady: true,
      handleNext: jest.fn(),
    });
    render(
      <I18nProvider>
        <ServiceSettingsStep onContinue={jest.fn()} />
      </I18nProvider>
    );
  }

  it('disables Next and shows a spinner while a selected service manifest is loading', () => {
    renderWithManifestState(new Map([['pending_svc', PENDING_SVC]]), ['pending_svc']);
    const btn = screen.getByTestId('serviceSettingsStep-continueButton');
    expect(btn).toBeDisabled();
    expect(btn.querySelector('[role="progressbar"]')).not.toBeNull();
  });

  it('enables Next once the manifest has loaded', () => {
    renderWithManifestState(new Map([['loaded_svc', LOADED_SVC]]), ['loaded_svc']);
    expect(screen.getByTestId('serviceSettingsStep-continueButton')).not.toBeDisabled();
  });

  it('disables Next and shows an error callout with retry when a selected manifest has errored', () => {
    const mockRefetch = jest.fn();
    (useOnboardingFlow as jest.Mock).mockReturnValue({
      awsServicesMap: new Map([['pending_svc', { ...PENDING_SVC, isManifestError: true }]]),
      detectAndReviewStep: { policyIdsByInstance: {}, serviceStatuses: {} },
      servicesStep: { selectedServiceIds: ['pending_svc'] },
      refetchAwsServiceMatrix: mockRefetch,
    });
    (useServiceSettings as jest.Mock).mockReturnValue({
      globalRegion: 'us-east-1',
      integrationName: 'my-aws',
      setIntegrationName: jest.fn(),
      integrationNameError: undefined,
      description: '',
      setDescription: jest.fn(),
      descriptionError: undefined,
      hasPolicyServices: true,
      setGlobalRegion: jest.fn(),
      instances: [],
      filteredInstances: [],
      incompleteInstances: [],
      incompleteInstanceIds: new Set(),
      searchQuery: '',
      setSearchQuery: jest.fn(),
      signalFilter: 'all',
      setSignalFilter: jest.fn(),
      getServiceVars: jest.fn().mockReturnValue({ enabledDataStreams: [], varsByDataStream: {} }),
      setServiceFieldsAndInputs: jest.fn(),
      addDuplicate: jest.fn(),
      removeInstance: jest.fn(),
      allInstanceNames: [],
      namespace: '',
      setNamespace: jest.fn(),
      namespaceError: undefined,
      globalRegionTouched: false,
      setGlobalRegionTouched: jest.fn(),
      isReady: true,
      handleNext: jest.fn(),
    });
    render(
      <I18nProvider>
        <ServiceSettingsStep onContinue={jest.fn()} />
      </I18nProvider>
    );
    expect(screen.getByTestId('serviceSettingsStep-continueButton')).toBeDisabled();
    expect(screen.getByTestId('serviceSettingsStep-manifestErrorCallout')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('serviceSettingsStep-manifestRetryButton'));
    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });
});

describe('ServiceSettingsStep — dedicated index templates switch availability', () => {
  const UNAVAILABLE = 'sharedSettingsDedicatedNamespaceTemplates-unavailable';

  it('is unavailable when only ECF services are selected and the deployment is managed', () => {
    const inst = makeInstance('ecf_svc', 'ecf_svc', 'ECF Service', false);
    renderStep(
      [inst],
      new Map([['ecf_svc', ECF_SVC]]),
      {},
      { deploymentMethod: 'managed_integration' }
    );

    expect(screen.getByTestId(UNAVAILABLE)).toBeInTheDocument();
  });

  it('stays available for an ECF-only service when the deployment is agent-based', () => {
    // Agent-based deploys every service as a policy, ECF-only ones included.
    const inst = makeInstance('ecf_svc', 'ecf_svc', 'ECF Service', false);
    renderStep([inst], new Map([['ecf_svc', ECF_SVC]]), {}, { deploymentMethod: 'agent_based' });

    expect(screen.queryByTestId(UNAVAILABLE)).not.toBeInTheDocument();
  });

  it('is available when a selected service deploys as a policy', () => {
    const ecf = makeInstance('ecf_svc', 'ecf_svc', 'ECF Service', false);
    const agentless = makeInstance('agentless_svc', 'agentless_svc', 'Agentless Service', false);
    renderStep(
      [ecf, agentless],
      new Map([
        ['ecf_svc', ECF_SVC],
        ['agentless_svc', AGENTLESS_SVC],
      ]),
      {},
      { deploymentMethod: 'managed_integration' }
    );

    expect(screen.queryByTestId(UNAVAILABLE)).not.toBeInTheDocument();
  });
});
