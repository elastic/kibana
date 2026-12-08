/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { i18n } from '@kbn/i18n';
import { isEqual, pick } from 'lodash';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { FormattedMessage } from '@kbn/i18n-react';
import { EuiLink } from '@elastic/eui';

import { validateAgentConditionExpression } from '@kbn/elastic-agent-condition-language';

import { toNewAgentlessPolicy } from '../../../../../../../../common/services';

import { sendCreateAgentlessPolicy } from '../../../../../../../hooks/use_request/agentless_policy';
import type { CloudConnectorIacPersistOptions } from '../../../../../../../hooks/use_request/pending_cloud_connector_iac';
import { IAC_TEMPLATE_WRITE_FAILED_TOAST } from '../../../../../../../components/cloud_connector/constants';

import {
  AgentlessAgentCreateFleetUnreachableError,
  AgentlessAgentCreateOverProvisionedError,
} from '../../../../../../../../common/errors';
import { useSpaceSettingsContext } from '../../../../../../../hooks/use_space_settings_context';
import type { CloudProvider } from '../../../../../types';
import {
  type AgentPolicy,
  type NewPackagePolicy,
  type NewAgentPolicy,
  type CreatePackagePolicyRequest,
  type PackageInfo,
  SetupTechnology,
} from '../../../../../types';
import {
  useStartServices,
  sendCreateAgentPolicy,
  sendBulkInstallPackages,
  sendGetPackagePolicies,
  useMultipleAgentPolicies,
  useFleetStatus,
  sendCreatePackagePolicyForRq,
} from '../../../../../hooks';
import {
  getAgentVersionBlockFromError,
  isVerificationError,
  packageToPackagePolicy,
} from '../../../../../services';
import {
  FLEET_ELASTIC_AGENT_PACKAGE,
  FLEET_SYSTEM_PACKAGE,
  PACKAGE_POLICY_SAVED_OBJECT_TYPE,
  SO_SEARCH_LIMIT,
} from '../../../../../../../../common';
import type { AgentVersionBlock } from '../../../../../../../../common/types';
import { getMaxPackageName } from '../../../../../../../../common/services';
import { isInputAllowedForDeploymentMode } from '../../../../../../../../common/services/agentless_policy_helper';
import { useConfirmForceInstall } from '../../../../../../integrations/hooks';
import {
  getSysMonitoringPackageName,
  useIsOtlpDataOutput,
} from '../../../components/agent_policy_system_monitoring_field';
import { AWS_CLOUD_PROVIDER } from '../../../../../../../../common/types/models/cloud_connector';
import {
  detectTargetCsp,
  getCloudConnectorOption,
} from '../../../../../../../../common/services/cloud_connectors';
import {
  validatePackagePolicy,
  validationHasErrors,
  isInputVisibleForVarGroupSelections,
} from '../../services';
import type { PackagePolicyValidationResults } from '../../services';
import { getHiddenVarGroupOptionsForPolicyTemplate } from '../../services/var_group_helpers';
import { usePackagePolicyVarGroups } from '../../components/steps/components/hooks';
import type {
  IacRenderedTemplate,
  IacTemplateLaunchedFor,
} from '../../../../../../../components/cloud_connector/components/iac_key_check';

import {
  getIdentityFederationIntegrations,
  persistRecordedIacTemplate,
  toRecordedIacTemplate,
  type RecordedIacTemplate,
} from './recorded_iac_template';
import type { PackagePolicyFormState, SavedPolicyResult } from '../../types';
import type { RegistryVarGroup } from '../../../../../types';
import { SelectedPolicyTab } from '../../components';
import { useOnSaveNavigate } from '../../hooks';
import { prepareInputPackagePolicyDataset } from '../../services/prepare_input_pkg_policy_dataset';
import {
  getAzureArmPropsFromPackagePolicy,
  getCloudFormationPropsFromPackagePolicy,
  getCloudShellUrlFromPackagePolicy,
} from '../../../../../../../components/cloud_security_posture/services';
import { ensurePackageKibanaAssetsInstalled } from '../../../../../services/ensure_kibana_assets_installed';
import { useYaml } from '../../../../../../../services';

import { useAgentless, useSetupTechnology } from './setup_technology';
import { useAwsOnboardingTelemetry } from './aws_onboarding_telemetry';

const DEFAULT_AGENTLESS_LIMIT = 50;

export async function createAgentPolicy({
  packagePolicy,
  newAgentPolicy,
  withSysMonitoring,
  isOtlpDataOutput = false,
}: {
  packagePolicy: NewPackagePolicy;
  newAgentPolicy: NewAgentPolicy;
  withSysMonitoring: boolean;
  isOtlpDataOutput?: boolean;
}): Promise<AgentPolicy> {
  // do not create agent policy with system monitoring if the package policy is already for the
  // system monitoring package (`system`, or the OTel host metrics package with an OTLP data output)
  const packagePolicyIsSysMonitoring =
    packagePolicy?.package?.name === getSysMonitoringPackageName(isOtlpDataOutput);
  const resp = await sendCreateAgentPolicy(newAgentPolicy, {
    withSysMonitoring: withSysMonitoring && !packagePolicyIsSysMonitoring,
  });
  if (resp.error) {
    throw resp.error;
  }
  if (!resp.data) {
    throw new Error('Invalid agent policy creation no data');
  }
  return resp.data.item;
}

export const createAgentPolicyIfNeeded = async ({
  selectedPolicyTab,
  withSysMonitoring,
  newAgentPolicy,
  packagePolicy,
  packageInfo,
  isOtlpDataOutput = false,
}: {
  selectedPolicyTab: SelectedPolicyTab;
  withSysMonitoring: boolean;
  newAgentPolicy: NewAgentPolicy;
  packagePolicy: NewPackagePolicy;
  packageInfo?: PackageInfo;
  /** With an OTLP data output, Fleet adds the OTel host metrics package instead of `system`. */
  isOtlpDataOutput?: boolean;
}): Promise<AgentPolicy | undefined> => {
  if (selectedPolicyTab === SelectedPolicyTab.NEW) {
    // Skip policy creation for agentless as it's done through the managed integrations API, which
    // also installs the integration. An agentless policy has no monitoring, so nothing needs
    // pre-installing either; doing it anyway made the save wait for the system and elastic_agent
    // installs.
    if (newAgentPolicy.supports_agentless) {
      return;
    }

    if ((withSysMonitoring || newAgentPolicy.monitoring_enabled?.length) ?? 0 > 0) {
      const packagesToPreinstall: Array<string | { name: string; version: string }> = [];
      // skip preinstall of input package, to be able to rollback when package policy creation fails
      if (packageInfo && packageInfo.type !== 'input') {
        packagesToPreinstall.push({ name: packageInfo.name, version: packageInfo.version });
      }
      // With an OTLP data output, agent policy creation installs the OTel host metrics package
      // instead of `system`, so there is nothing to preinstall for system monitoring
      if (withSysMonitoring && !isOtlpDataOutput) {
        packagesToPreinstall.push(FLEET_SYSTEM_PACKAGE);
      }
      if (newAgentPolicy.monitoring_enabled?.length ?? 0 > 0) {
        packagesToPreinstall.push(FLEET_ELASTIC_AGENT_PACKAGE);
      }

      if (packagesToPreinstall.length > 0) {
        await sendBulkInstallPackages([...new Set(packagesToPreinstall)]);
      }
    }

    return await createAgentPolicy({
      newAgentPolicy,
      packagePolicy,
      withSysMonitoring,
      isOtlpDataOutput,
    });
  }
};

async function savePackagePolicy(
  pkgPolicy: CreatePackagePolicyRequest['body'],
  varGroups?: RegistryVarGroup[],
  packageInfo?: PackageInfo,
  // Optional: surfaces a failed template-details write after the save; see CloudConnectorIacPersistOptions.
  iacPersistOptions?: CloudConnectorIacPersistOptions
): Promise<SavedPolicyResult> {
  const { policy, forceCreateNeeded } = await prepareInputPackagePolicyDataset(pkgPolicy);

  // If agentless, use the managed integrations API
  if (policy.supports_agentless) {
    // Pass `packageInfo` so the create write applies the same template-aware input allow-check as the
    // edit read path (`agentlessPolicyToPackagePolicy`), keeping create → GET → form → PUT idempotent.
    const agentlessRequestBody = toNewAgentlessPolicy(
      pkgPolicy as NewPackagePolicy,
      varGroups,
      packageInfo
    );
    const { item } = await sendCreateAgentlessPolicy(agentlessRequestBody, iacPersistOptions);
    return { type: 'agentless', policy: item };
  }

  const { item } = await sendCreatePackagePolicyForRq(
    {
      ...policy,
      ...(forceCreateNeeded && { force: true }),
    },
    iacPersistOptions
  );

  return { type: 'packagePolicy', policy: item };
}

// Update the agentless policy with cloud connector info in the new agent policy when the package policy input `aws.support_cloud_connectors is updated
export const updateAgentlessCloudConnectorConfig = (
  packagePolicy: NewPackagePolicy,
  newAgentPolicy: NewAgentPolicy,
  setNewAgentPolicy: Dispatch<SetStateAction<NewAgentPolicy>>,
  setPackagePolicy: Dispatch<SetStateAction<NewPackagePolicy>>,
  varGroups?: RegistryVarGroup[]
) => {
  const targetCsp = detectTargetCsp(packagePolicy, varGroups);

  // Making sure that the cloud connector is disabled when switching to GCP or unsupported provider
  if (
    !targetCsp &&
    (newAgentPolicy.agentless?.cloud_connectors || packagePolicy.supports_cloud_connector)
  ) {
    // Functional updates, so that they apply on top of the changes queued earlier in the same render
    setNewAgentPolicy((prev) => ({
      ...prev,
      agentless: {
        ...prev.agentless,
        cloud_connectors: undefined,
      },
    }));

    setPackagePolicy((prev) => ({
      ...prev,
      supports_cloud_connector: false,
    }));
    return;
  }

  const cloudConnectorPolicyEnabled: boolean = !!packagePolicy.supports_cloud_connector;
  const cloudConnectorPolicyMismatch =
    newAgentPolicy.agentless?.cloud_connectors?.enabled !== cloudConnectorPolicyEnabled;

  if (
    targetCsp &&
    newAgentPolicy?.supports_agentless &&
    (cloudConnectorPolicyMismatch ||
      newAgentPolicy.agentless?.cloud_connectors?.target_csp !== targetCsp)
  ) {
    setNewAgentPolicy((prev) => ({
      ...prev,
      agentless: {
        ...prev.agentless,
        cloud_connectors: {
          enabled: cloudConnectorPolicyEnabled,
          target_csp: targetCsp as CloudProvider,
        },
      },
    }));

    setPackagePolicy((prev) => ({
      ...prev,
      supports_cloud_connector: cloudConnectorPolicyEnabled,
    }));
  }
};

const DEFAULT_PACKAGE_POLICY = {
  name: '',
  description: '',
  namespace: '',
  policy_id: '',
  policy_ids: [''],
  enabled: true,
  inputs: [],
};

const ignoreSelectionsChange = () => {};

export function useOnSubmit({
  agentCount,
  selectedPolicyTab,
  newAgentPolicy,
  withSysMonitoring,
  queryParamsPolicyId,
  packageInfo,
  integrationToEnable,
  hasFleetAddAgentsPrivileges,
  setNewAgentPolicy,
  setSelectedPolicyTab,
  isAddIntegrationFlyout,
  defaultPolicyData,
  isDefineStepReplaced = false,
}: {
  packageInfo?: PackageInfo;
  newAgentPolicy: NewAgentPolicy;
  withSysMonitoring: boolean;
  selectedPolicyTab: SelectedPolicyTab;
  agentCount: number;
  queryParamsPolicyId: string | undefined;
  integrationToEnable?: string;
  hasFleetAddAgentsPrivileges: boolean;
  setNewAgentPolicy: Dispatch<SetStateAction<NewAgentPolicy>>;
  setSelectedPolicyTab: (tab: SelectedPolicyTab) => void;
  isAddIntegrationFlyout?: boolean;
  defaultPolicyData?: Partial<NewPackagePolicy>;
  /** A `package-policy-replace-define-step` extension renders the define step instead. */
  isDefineStepReplaced?: boolean;
}) {
  const { notifications, docLinks } = useStartServices();
  const { reportCredentialsAdded, reportDeployClicked, reportEnrollmentSucceeded } =
    useAwsOnboardingTelemetry({ pkgName: packageInfo?.name });
  const { spaceId } = useFleetStatus();
  const yaml = useYaml();
  const confirmForceInstall = useConfirmForceInstall();
  const spaceSettings = useSpaceSettingsContext();
  const { canUseMultipleAgentPolicies } = useMultipleAgentPolicies();
  const isOtlpDataOutput = useIsOtlpDataOutput(newAgentPolicy.data_output_id);
  const varGroups = packageInfo?.var_groups;

  // only used to store the resulting policy (package or agentless) once saved
  const [savedPackagePolicy, setSavedPackagePolicy] = useState<SavedPolicyResult>();
  // Create dataset templates toggle (checked/recommended by default)
  const [createDatasetTemplates, setCreateDatasetTemplates] = useState<boolean>(true);
  // Set from the incompatible agent version callout, to create the package policy even though some
  // agents don't satisfy the package's agent version condition
  const [acknowledgeAgentVersionIncompatibility, setAcknowledgeAgentVersionIncompatibility] =
    useState<boolean>(false);
  // Set when Fleet rejected the package policy because some agents don't satisfy the package's
  // agent version condition, so that it can be acknowledged even if the agent counts don't show it
  const [serverAgentVersionBlock, setServerAgentVersionBlock] = useState<AgentVersionBlock>();
  // Form state
  const [formState, setFormState] = useState<PackagePolicyFormState>('VALID');
  const [submitAttempted, setSubmitAttempted] = useState(false);

  // Used to render extension components only when package policy is initialized
  const [isInitialized, setIsInitialized] = useState<boolean>(false);
  const isFetchingBasePackage = useRef<boolean>(false);

  const [agentPolicies, setAgentPolicies] = useState<AgentPolicy[]>([]);
  // New package policy state
  const [packagePolicy, setPackagePolicy] = useState<NewPackagePolicy>({
    ...DEFAULT_PACKAGE_POLICY,
  });
  const [integration, setIntegration] = useState<string | undefined>(integrationToEnable);

  // An acknowledgement only applies to the agent policies and package version it was given for
  const agentVersionGuardKey = `${packagePolicy.package?.version}|${packagePolicy.policy_ids.join(
    ','
  )}`;
  useEffect(() => {
    setAcknowledgeAgentVersionIncompatibility(false);
    setServerAgentVersionBlock(undefined);
  }, [agentVersionGuardKey]);

  // Validation state
  const [validationResults, setValidationResults] = useState<PackagePolicyValidationResults>();
  const [hasAgentPolicyError, setHasAgentPolicyError] = useState<boolean>(false);

  const { getAgentlessStatusForPackage, isAgentlessAgentPolicy } = useAgentless();

  const hasErrors = validationResults ? validationHasErrors(validationResults) : false;

  // Update agent policy method
  const updateAgentPolicies = useCallback(
    (updatedAgentPolicies: AgentPolicy[]) => {
      if (isEqual(updatedAgentPolicies, agentPolicies)) {
        return;
      }

      setAgentPolicies(updatedAgentPolicies);
      if (packageInfo) {
        setHasAgentPolicyError(false);
      }
    },
    [packageInfo, agentPolicies]
  );
  // Update package policy validation
  const updatePackagePolicyValidation = useCallback(
    (newPackagePolicy?: NewPackagePolicy) => {
      if (packageInfo && yaml) {
        const newValidationResult = validatePackagePolicy(
          newPackagePolicy || packagePolicy,
          packageInfo,
          { safeLoadYaml: yaml.parse, conditionValidator: validateAgentConditionExpression },
          spaceSettings
        );
        setValidationResults(newValidationResult);

        return newValidationResult;
      }
    },
    [packagePolicy, packageInfo, spaceSettings, yaml]
  );
  // Update package policy method
  const updatePackagePolicy = useCallback(
    (updatedFields: Partial<NewPackagePolicy>) => {
      const newPackagePolicy = {
        ...packagePolicy,
        ...updatedFields,
      };
      setPackagePolicy(newPackagePolicy);

      const newValidationResults = updatePackagePolicyValidation(newPackagePolicy);
      const hasPackage = newPackagePolicy.package;
      const hasValidationErrors = newValidationResults
        ? validationHasErrors(newValidationResults)
        : false;
      const hasAgentPolicy =
        (newPackagePolicy.policy_ids.length > 0 && newPackagePolicy.policy_ids[0] !== '') ||
        selectedPolicyTab === SelectedPolicyTab.NEW;
      const isOrphaningPolicy =
        canUseMultipleAgentPolicies && newPackagePolicy.policy_ids.length === 0;
      if (hasPackage && (hasAgentPolicy || isOrphaningPolicy) && !hasValidationErrors) {
        setFormState('VALID');
      } else {
        setFormState('INVALID');
      }
    },
    [packagePolicy, updatePackagePolicyValidation, selectedPolicyTab, canUseMultipleAgentPolicies]
  );

  // Initial loading of package info
  useEffect(() => {
    async function init() {
      if (
        !packageInfo ||
        (packageInfo.name === packagePolicy.package?.name && integrationToEnable === integration)
      ) {
        return;
      }
      if (integrationToEnable !== integration) {
        setIntegration(integrationToEnable);
      }

      // Fetch all packagePolicies having the package name
      if (!isFetchingBasePackage.current) {
        // Prevent multiple calls to fetch base package
        isFetchingBasePackage.current = true;
        const { data: packagePolicyData } = await sendGetPackagePolicies({
          perPage: SO_SEARCH_LIMIT,
          page: 1,
          kuery: `${PACKAGE_POLICY_SAVED_OBJECT_TYPE}.package.name:${packageInfo.name}`,
        });
        const incrementedName = getMaxPackageName(packageInfo.name, packagePolicyData?.items);

        const basePackagePolicy = packageToPackagePolicy(
          packageInfo,
          agentPolicies.map((policy) => policy.id),
          '',
          DEFAULT_PACKAGE_POLICY.name || incrementedName,
          DEFAULT_PACKAGE_POLICY.description,
          integrationToEnable
        );

        if (defaultPolicyData) {
          Object.assign(
            basePackagePolicy,
            pick(
              defaultPolicyData,
              'name',
              'description',
              'condition',
              'namespace',
              'policy_ids',
              'output_id',
              'cloud_connector_id',
              'cloud_connector_name',
              'inputs',
              'vars',
              // `elasticsearch` is intentionally not carried over: it is server-owned (derived
              // from the package on create) and the create API rejects it.
              'overrides',
              'supports_agentless',
              'supports_cloud_connector',
              'additional_datastreams_permissions',
              'global_data_tags',
              'var_group_selections'
            )
          );
        }

        // Set the package policy with the fetched package
        updatePackagePolicy(basePackagePolicy);
        setIsInitialized(true);
        isFetchingBasePackage.current = false;
      }
    }

    if (!isInitialized || isAddIntegrationFlyout) {
      // Fetch agent policies
      init();
    }
  }, [
    isFetchingBasePackage,
    packageInfo,
    agentPolicies,
    updatePackagePolicy,
    integrationToEnable,
    isInitialized,
    packagePolicy.package?.name,
    integration,
    setIntegration,
    isAddIntegrationFlyout,
    defaultPolicyData,
    setSelectedPolicyTab,
  ]);

  useEffect(() => {
    if (
      (canUseMultipleAgentPolicies || agentPolicies.length > 0) &&
      !isEqual(
        agentPolicies.map((policy) => policy.id),
        packagePolicy.policy_ids
      )
    ) {
      updatePackagePolicy({
        policy_ids: agentPolicies.map((policy) => policy.id),
      });
    }
  }, [packagePolicy, agentPolicies, updatePackagePolicy, canUseMultipleAgentPolicies]);

  const {
    handleSetupTechnologyChange,
    allowedSetupTechnologies,
    selectedSetupTechnology,
    defaultSetupTechnology,
  } = useSetupTechnology({
    newAgentPolicy,
    setNewAgentPolicy,
    updatePackagePolicy,
    setSelectedPolicyTab,
    packageInfo,
    packagePolicy,
    integrationToEnable,
    hideAgentlessSelector: isAddIntegrationFlyout,
  });
  const setupTechnologyRef = useRef<SetupTechnology | undefined>(selectedSetupTechnology);
  // sync the inputs with the agentless selector change
  useEffect(() => {
    setupTechnologyRef.current = selectedSetupTechnology;
  });
  const prevSetupTechnology = setupTechnologyRef.current;
  const isAgentlessSelected =
    getAgentlessStatusForPackage(packageInfo).isAgentless &&
    selectedSetupTechnology === SetupTechnology.AGENTLESS;

  const hiddenVarGroupOptions = useMemo(
    () =>
      getHiddenVarGroupOptionsForPolicyTemplate(
        packageInfo,
        integrationToEnable,
        isAgentlessSelected
      ),
    [packageInfo, integrationToEnable, isAgentlessSelected]
  );
  const packageVarGroups = usePackagePolicyVarGroups({
    varGroups: isInitialized ? varGroups : undefined,
    isAgentlessEnabled: isAgentlessSelected,
    // A replaced define step owns its own state: derive the selections but do not write them.
    onSelectionsChange: isDefineStepReplaced ? ignoreSelectionsChange : updatePackagePolicy,
    packagePolicy,
    hideInVarGroupOptions: hiddenVarGroupOptions,
  });
  const { provider: selectedProvider } = getCloudConnectorOption(
    varGroups,
    packageVarGroups.selections
  );
  const identityFederationProvider =
    !isDefineStepReplaced &&
    isAgentlessSelected &&
    selectedProvider === AWS_CLOUD_PROVIDER &&
    !packageVarGroups.disabledIdentityFederationProviders.includes(selectedProvider)
      ? selectedProvider
      : undefined;
  const [identityFederationReady, onIdentityFederationReadyChange] = useState(false);
  // Stack-update template details wait here until the policy saves (see recorded_iac_template).
  // Only a render for the current identity and inputs is kept, and leaving that selection drops
  // it: a late render for another launch, or an update the user abandoned, is never written.
  const identityFederationSelectionKey =
    identityFederationProvider && packageInfo
      ? `${packagePolicy.cloud_connector_id}|${JSON.stringify(
          getIdentityFederationIntegrations(packageInfo.name, packagePolicy.inputs)
        )}`
      : undefined;
  const selectionKeyRef = useRef(identityFederationSelectionKey);
  selectionKeyRef.current = identityFederationSelectionKey;
  const [recordedIacTemplate, setRecordedIacTemplate] = useState<RecordedIacTemplate>();
  useEffect(() => {
    setRecordedIacTemplate(undefined);
  }, [identityFederationSelectionKey]);
  const onIacTemplateRecorded = useCallback(
    (iac: IacRenderedTemplate, launchedFor: IacTemplateLaunchedFor) => {
      const recorded = toRecordedIacTemplate(iac, launchedFor);
      if (`${recorded.cloudConnectorId}|${recorded.integrationsKey}` === selectionKeyRef.current) {
        setRecordedIacTemplate(recorded);
      }
    },
    []
  );
  useEffect(() => {
    if (!identityFederationProvider) onIdentityFederationReadyChange(false);
  }, [identityFederationProvider]);
  // Save waits until the shared setup reports an identity ready (created, or selected with a
  // template covering the enabled inputs) and that identity is on the policy.
  const isIdentityFederationSaveBlocked =
    !!identityFederationProvider && (!identityFederationReady || !packagePolicy.cloud_connector_id);

  const newInputs = useMemo(() => {
    const varGroupSelections = packagePolicy.var_group_selections ?? {};

    // For single-input agentless integrations the simplified UX shows no enable/disable
    // toggle, so if the input is disabled by default the user has no way to enable it or
    // see any configuration fields.  Auto-enable it when switching to agentless.
    const inputs = packagePolicy.inputs ?? [];
    const agentlessAllowedInputCount = isAgentlessSelected
      ? inputs.filter((i) => isInputAllowedForDeploymentMode(i, 'agentless', packageInfo)).length
      : 0;
    const isSingleAgentlessInput = agentlessAllowedInputCount === 1;

    return inputs.map((input) => {
      const allowedForDeploymentMode = isInputAllowedForDeploymentMode(
        input,
        isAgentlessSelected ? 'agentless' : 'default',
        packageInfo
      );
      const visibleForVarGroup = isInputVisibleForVarGroupSelections(
        input,
        packageInfo,
        varGroupSelections
      );
      if (allowedForDeploymentMode && visibleForVarGroup) {
        if (isAgentlessSelected && !input.enabled && isSingleAgentlessInput) {
          return {
            ...input,
            enabled: true,
            streams: input.streams.map((stream) => ({ ...stream, enabled: true })),
          };
        }
        return input;
      }
      return { ...input, enabled: false };
    });
  }, [packagePolicy.inputs, packagePolicy.var_group_selections, isAgentlessSelected, packageInfo]);

  // Compare current vs desired input enabled states so the effect below only fires
  // when a var_group selection actually hides or reveals an input, preventing
  // infinite update loops from new array references.
  const inputsEnablingDiffer = useMemo(() => {
    const inputs = packagePolicy.inputs ?? [];
    if (inputs.length !== newInputs.length) return true;
    return inputs.some((input, i) => input.enabled !== newInputs[i]?.enabled);
  }, [packagePolicy.inputs, newInputs]);

  useEffect(() => {
    const shouldApplyInputs =
      prevSetupTechnology !== selectedSetupTechnology ||
      (varGroups?.length && inputsEnablingDiffer);
    if (shouldApplyInputs) {
      updatePackagePolicy({
        inputs: newInputs,
      });
    }
  }, [
    newInputs,
    prevSetupTechnology,
    selectedSetupTechnology,
    updatePackagePolicy,
    packagePolicy,
    inputsEnablingDiffer,
    varGroups?.length,
  ]);

  updateAgentlessCloudConnectorConfig(
    packagePolicy,
    newAgentPolicy,
    setNewAgentPolicy,
    setPackagePolicy,
    varGroups
  );

  const onSaveNavigate = useOnSaveNavigate({
    queryParamsPolicyId,
  });

  const navigateAddAgent = (policy: SavedPolicyResult) =>
    onSaveNavigate(policy, ['openEnrollmentFlyout']);

  const navigateAddAgentHelp = (policy: SavedPolicyResult) =>
    onSaveNavigate(policy, ['showAddAgentHelp']);

  const onSubmit = useCallback(
    async ({
      force,
      overrideCreatedAgentPolicy,
      skipConfirmModal,
    }: {
      overrideCreatedAgentPolicy?: AgentPolicy;
      force?: boolean;
      skipConfirmModal?: boolean;
    } = {}) => {
      if (isIdentityFederationSaveBlocked) return;

      setSubmitAttempted(true);
      if (formState === 'VALID' && hasErrors) {
        setFormState('INVALID');
        return;
      }
      if (
        (agentCount !== 0 ||
          (agentPolicies.length === 0 && selectedPolicyTab !== SelectedPolicyTab.NEW)) &&
        !(
          getAgentlessStatusForPackage(packageInfo).isAgentless ||
          isAgentlessAgentPolicy(overrideCreatedAgentPolicy)
        ) &&
        formState !== 'CONFIRM'
      ) {
        setFormState('CONFIRM');
        return;
      }

      // AWS onboarding funnel telemetry — fire only when coming from the AWS quickstart.
      // Credentials are guaranteed valid at this point (validation gate above already returned if not).
      // Both events are emitted together here because "credentials added" is a prerequisite for
      // reaching Save and doesn't have its own discrete UI commit action.
      if (isAgentlessSelected) {
        const enabledInputTypes = (packagePolicy.inputs ?? [])
          .filter((input) => input.enabled)
          .map((input) => input.type);
        reportCredentialsAdded();
        reportDeployClicked('agentless', enabledInputTypes);
      }

      let createdPolicy = overrideCreatedAgentPolicy;
      if (!overrideCreatedAgentPolicy) {
        try {
          setFormState('LOADING');
          const newPolicy = await createAgentPolicyIfNeeded({
            newAgentPolicy,
            packagePolicy,
            withSysMonitoring,
            packageInfo,
            selectedPolicyTab,
            isOtlpDataOutput,
          });
          if (newPolicy) {
            createdPolicy = newPolicy;
            setAgentPolicies([createdPolicy]);
            updatePackagePolicy({ policy_ids: [createdPolicy.id] });
          }
        } catch (e) {
          setFormState('VALID');
          const agentlessPolicy = agentPolicies.find(
            (policy) => policy?.supports_agentless === true
          );

          if (e?.attributes?.type === AgentlessAgentCreateOverProvisionedError.name) {
            notifications.toasts.addError(e, {
              title: i18n.translate('xpack.fleet.createAgentlessPolicy.errorNotificationTitle', {
                defaultMessage: 'Unable to create integration',
              }),
              // @ts-expect-error
              toastMessage: (
                <>
                  <FormattedMessage
                    id="xpack.fleet.createAgentlessPolicy.overProvisionErrorMessage"
                    defaultMessage="You've reached the maximum number of {limit} managed integrations. To add more, either remove or change some to Elastic Agent-based integrations. {docLink}"
                    values={{
                      limit: <b>{e?.attributes?.limit ?? DEFAULT_AGENTLESS_LIMIT}</b>,
                      docLink: (
                        <EuiLink href={docLinks.links.fleet.agentlessIntegrations} target="_blank">
                          <FormattedMessage
                            id="xpack.fleet.createAgentlessPolicy.seeDocLink"
                            defaultMessage="See agentless documentation."
                          />
                        </EuiLink>
                      ),
                    }}
                  />
                </>
              ),
            });
          }
          if (e?.attributes?.type === AgentlessAgentCreateFleetUnreachableError.name) {
            notifications.toasts.addError(e, {
              title: i18n.translate('xpack.fleet.createAgentlessPolicy.errorNotificationTitle', {
                defaultMessage: 'Unable to create integration',
              }),
              // @ts-expect-error
              toastMessage: (
                <>
                  <FormattedMessage
                    id="xpack.fleet.createAgentlessPolicy.FleetUnreachableErrorMessage"
                    defaultMessage="Fleet is not reachable and required to create a managed integration. Error: {errorMessage}. {docLink}"
                    values={{
                      errorMessage: e?.message ?? '',
                      docLink: (
                        <EuiLink href={docLinks.links.fleet.agentlessIntegrations} target="_blank">
                          <FormattedMessage
                            id="xpack.fleet.createAgentlessPolicy.seeDocLink"
                            defaultMessage="See agentless documentation."
                          />
                        </EuiLink>
                      ),
                    }}
                  />
                </>
              ),
            });
          } else {
            notifications.toasts.addError(e, {
              title: agentlessPolicy?.supports_agentless
                ? i18n.translate('xpack.fleet.createAgentlessPolicy.errorNotificationTitle', {
                    defaultMessage: 'Unable to create integration',
                  })
                : i18n.translate('xpack.fleet.createAgentPolicy.errorNotificationTitle', {
                    defaultMessage: 'Unable to create agent policy',
                  }),
            });
          }
          return;
        }
      }

      const agentPolicyIdToSave = createdPolicy?.id
        ? [createdPolicy?.id]
        : packagePolicy.policy_ids;

      const shouldForceInstallOnAgentless =
        isAgentlessAgentPolicy(createdPolicy) ||
        getAgentlessStatusForPackage(packageInfo).isAgentless;

      const forceInstall = force || shouldForceInstallOnAgentless;

      setFormState('LOADING');
      try {
        // passing pkgPolicy with policy_id here as setPackagePolicy doesn't propagate immediately
        const savedPolicyResult = await savePackagePolicy(
          {
            ...packagePolicy,
            policy_ids: agentPolicyIdToSave,
            force: forceInstall,
            create_dataset_templates: createDatasetTemplates,
            ...(acknowledgeAgentVersionIncompatibility && {
              acknowledge_agent_version_incompatibility: true,
            }),
          },
          varGroups,
          packageInfo,
          {
            // The policy is saved either way; only the identity's template details is missing.
            onIacPersistError: () =>
              notifications.toasts.addWarning(IAC_TEMPLATE_WRITE_FAILED_TOAST),
          }
        );

        if (identityFederationProvider && packageInfo) {
          const integrationsKey = JSON.stringify(
            getIdentityFederationIntegrations(packageInfo.name, packagePolicy.inputs)
          );
          await persistRecordedIacTemplate({
            recorded: recordedIacTemplate,
            cloudConnectorId: packagePolicy.cloud_connector_id,
            integrationsKey,
            // The policy is saved either way; only the identity's template details are missing.
            onError: () => notifications.toasts.addWarning(IAC_TEMPLATE_WRITE_FAILED_TOAST),
          });
        }

        if (savedPolicyResult.policy.package) {
          await ensurePackageKibanaAssetsInstalled({
            currentSpaceId: spaceId ?? DEFAULT_SPACE_ID,
            pkgName: savedPolicyResult.policy.package.name,
            pkgVersion: savedPolicyResult.policy.package.version,
            toasts: notifications.toasts,
          });
        }
        const isAgentlessConfigured = createdPolicy
          ? isAgentlessAgentPolicy(createdPolicy)
          : savedPolicyResult.type === 'agentless';

        // Cloud template helpers expect a PackagePolicy with array-based inputs;
        // agentless policies use simplified inputs and never carry these templates.
        let hasAzureArmTemplate = false;
        let hasCloudFormation = false;
        let hasGoogleCloudShell = false;

        if (!isAgentlessConfigured && savedPolicyResult.type === 'packagePolicy') {
          hasAzureArmTemplate = Boolean(
            getAzureArmPropsFromPackagePolicy(savedPolicyResult.policy).templateUrl
          );
          hasCloudFormation = Boolean(
            getCloudFormationPropsFromPackagePolicy(savedPolicyResult.policy).templateUrl
          );
          hasGoogleCloudShell = Boolean(
            getCloudShellUrlFromPackagePolicy(savedPolicyResult.policy)
          );
        }

        if (hasFleetAddAgentsPrivileges && !isAgentlessConfigured && !skipConfirmModal) {
          if (agentCount) {
            setFormState('SUBMITTED');
          } else if (hasAzureArmTemplate) {
            setFormState('SUBMITTED_AZURE_ARM_TEMPLATE');
          } else if (hasCloudFormation) {
            setFormState('SUBMITTED_CLOUD_FORMATION');
          } else if (hasGoogleCloudShell) {
            setFormState('SUBMITTED_GOOGLE_CLOUD_SHELL');
          } else {
            setFormState('SUBMITTED_NO_AGENTS');
          }
        }
        setSavedPackagePolicy(savedPolicyResult);

        const promptForAgentEnrollment =
          (createdPolicy || (agentPolicies.length > 0 && !agentCount)) &&
          !isAgentlessConfigured &&
          hasFleetAddAgentsPrivileges;

        if (!skipConfirmModal) {
          if (promptForAgentEnrollment && hasAzureArmTemplate) {
            setFormState('SUBMITTED_AZURE_ARM_TEMPLATE');
            return;
          }
          if (promptForAgentEnrollment && hasCloudFormation) {
            setFormState('SUBMITTED_CLOUD_FORMATION');
            return;
          }
          if (promptForAgentEnrollment && hasGoogleCloudShell) {
            setFormState('SUBMITTED_GOOGLE_CLOUD_SHELL');
            return;
          }
          if (promptForAgentEnrollment) {
            setFormState('SUBMITTED_NO_AGENTS');
            return;
          }

          if (isAgentlessConfigured) {
            reportEnrollmentSucceeded();
            onSaveNavigate(savedPolicyResult, ['openEnrollmentFlyout']);
          } else {
            onSaveNavigate(savedPolicyResult);
          }
        }

        notifications.toasts.addSuccess({
          title: i18n.translate('xpack.fleet.createPackagePolicy.addedNotificationTitle', {
            defaultMessage: `''{packagePolicyName}'' integration added.`,
            values: {
              packagePolicyName: packagePolicy.name,
            },
          }),
          text: promptForAgentEnrollment
            ? i18n.translate('xpack.fleet.createPackagePolicy.addedNotificationMessage', {
                defaultMessage: `Fleet will deploy updates to all agents that use the ''{agentPolicyNames}'' policies.`,
                values: {
                  agentPolicyNames: agentPolicies.map((policy) => policy.name).join(', '),
                },
              })
            : undefined,
          'data-test-subj': 'packagePolicyCreateSuccessToast',
        });
      } catch (error) {
        if (isVerificationError(error)) {
          setFormState('VALID'); // don't show the add agent modal
          const forceInstallUnverifiedIntegration = await confirmForceInstall(
            packagePolicy.package!
          );

          if (forceInstallUnverifiedIntegration) {
            // skip creating the agent policy because it will have already been successfully created
            onSubmit({ overrideCreatedAgentPolicy: createdPolicy, force: true });
          }
          return;
        }
        const agentVersionBlock = getAgentVersionBlockFromError(error);
        if (agentVersionBlock) {
          setServerAgentVersionBlock(agentVersionBlock);
          setAcknowledgeAgentVersionIncompatibility(false);
        }
        notifications.toasts.addError(error, {
          title: 'Error',
        });
        setFormState('VALID');
      }
    },
    [
      isIdentityFederationSaveBlocked,
      identityFederationProvider,
      recordedIacTemplate,
      formState,
      hasErrors,
      agentCount,
      agentPolicies,
      selectedPolicyTab,
      getAgentlessStatusForPackage,
      packageInfo,
      isAgentlessAgentPolicy,
      isAgentlessSelected,
      packagePolicy,
      newAgentPolicy,
      withSysMonitoring,
      isOtlpDataOutput,
      updatePackagePolicy,
      notifications.toasts,
      docLinks.links.fleet.agentlessIntegrations,
      varGroups,
      hasFleetAddAgentsPrivileges,
      spaceId,
      onSaveNavigate,
      confirmForceInstall,
      createDatasetTemplates,
      acknowledgeAgentVersionIncompatibility,
      reportCredentialsAdded,
      reportDeployClicked,
      reportEnrollmentSucceeded,
    ]
  );

  return {
    agentPolicies,
    updateAgentPolicies,
    packagePolicy,
    updatePackagePolicy,
    savedPackagePolicy,
    onSubmit,
    formState,
    setFormState,
    hasErrors,
    validationResults,
    setValidationResults,
    hasAgentPolicyError,
    setHasAgentPolicyError,
    isInitialized,
    // TODO check
    navigateAddAgent,
    navigateAddAgentHelp,
    handleSetupTechnologyChange,
    allowedSetupTechnologies,
    selectedSetupTechnology,
    defaultSetupTechnology,
    isAgentlessSelected,
    packageVarGroups,
    identityFederationProvider,
    onIdentityFederationReadyChange,
    onIacTemplateRecorded,
    isIdentityFederationSaveBlocked,
    submitAttempted,
    createDatasetTemplates,
    setCreateDatasetTemplates,
    acknowledgeAgentVersionIncompatibility,
    setAcknowledgeAgentVersionIncompatibility,
    serverAgentVersionBlock,
  };
}
