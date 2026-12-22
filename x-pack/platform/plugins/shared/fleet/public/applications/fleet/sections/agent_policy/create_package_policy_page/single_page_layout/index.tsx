/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState, Suspense } from 'react';
import styled from 'styled-components';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import {
  EuiBottomBar,
  EuiButton,
  EuiButtonEmpty,
  EuiCode,
  EuiErrorBoundary,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiOverlayMask,
  EuiPanel,
  EuiSpacer,
  EuiSteps,
  EuiText,
} from '@elastic/eui';
import { KbnWarningCallout } from '@kbn/ui-callout';
import type { EuiStepProps } from '@elastic/eui/src/components/steps/step';

import { useSpaceSettingsContext } from '../../../../../../hooks/use_space_settings_context';
import { SECRETS_MINIMUM_FLEET_SERVER_VERSION } from '../../../../../../../common/constants';

import {
  getNumTransformAssets,
  TransformInstallWithCurrentUserPermissionCallout,
} from '../../../../../../components/transform_install_as_current_user_callout';

import { useCancelAddPackagePolicy, useOnSaveNavigate } from '../hooks';

import {
  checkIntegrationFipsLooseCompatibility,
  getInheritedNamespace,
  getRootPrivilegedDataStreams,
  isRootPrivilegesRequired,
} from '../../../../../../../common/services';
import type { NewAgentPolicy, PackagePolicyEditExtensionComponentProps } from '../../../../types';
import { SetupTechnology } from '../../../../types';
import { getAgentlessRelease } from '../../../../../../../common/services/agentless_policy_helper';
import {
  sendGetAgentStatus,
  useConfig,
  useFleetStatus,
  useGetPackageInfoByKeyQuery,
  useStartServices,
  useUIExtension,
  useAuthz,
  useBulkGetAgentPoliciesQuery,
} from '../../../../hooks';
import { useIncompatibleAgentVersionStatus } from '../../../../hooks/use_incompatible_agent_version_status';
import {
  DevtoolsRequestFlyoutButton,
  Error as ErrorComponent,
  ExtensionWrapper,
  Loading,
} from '../../../../components';

import {
  agentPolicyFormValidation,
  ConfirmDeployAgentPolicyModal,
  IncompatibleAgentVersionCallout,
} from '../../components';
import { pkgKeyFromPackageInfo } from '../../../../services';

import type { CreatePackagePolicyParams, SavedPolicyResult } from '../types';
import type { CreatePackagePolicyResult } from '../services/create_package_policy';

import {
  IntegrationBreadcrumb,
  SelectedPolicyTab,
  StepConfigurePackagePolicy,
  StepDefinePackagePolicy,
  StepSelectHosts,
} from '../components';

import { applyNamespaceCustomizationChange } from '../services/apply_namespace_customization';
import { applyLogsdbColumnarChange } from '../services/apply_logsdb_columnar';
import { applyIlmPolicyChange } from '../services/apply_ilm_policy';

import { generateNewAgentPolicyWithDefaults } from '../../../../../../../common/services/generate_new_agent_policy';

import { packageHasAtLeastOneSecret } from '../utils';
import { CreatePackagePolicyFormProvider } from '../contexts/create_package_policy_form_context';

import { SetupTechnologySelector } from '../../../../../../services/setup_technology_selector';

import {
  AddIntegrationFlyoutConfigureHeader,
  CreatePackagePolicySinglePageLayout,
  PackageDocumentationModal,
  PostInstallAddAgentModal,
} from './components';
import { useDevToolsRequest, useOnSubmit } from './hooks';
import { PostInstallCloudFormationModal } from './components/cloud_security_posture/post_install_cloud_formation_modal';
import { PostInstallGoogleCloudShellModal } from './components/cloud_security_posture/post_install_google_cloud_shell_modal';
import { PostInstallAzureArmTemplateModal } from './components/cloud_security_posture/post_install_azure_arm_template_modal';
import { RootPrivilegesCallout } from './root_callout';
import { useAgentless } from './hooks/setup_technology';

export const StepsWithLessPadding = styled(EuiSteps)`
  .euiStep__content {
    padding-top: ${(props) => props.theme.eui.euiSizeXS};
    padding-bottom: ${(props) => props.theme.eui.euiSizeM};
  }

  // compensating for EuiBottomBar hiding the content
  @media (max-width: ${(props) => props.theme.eui.euiBreakpoints.m}) {
    margin-bottom: 100px;
  }
`;

const CustomEuiBottomBar = styled(EuiBottomBar)`
  /* A relatively _low_ z-index value here to account for EuiComboBox popover that might appear under the bottom bar */
  z-index: 50;
`;

export const CreatePackagePolicySinglePage: CreatePackagePolicyParams = ({
  mode = 'add',
  returnTarget,
  queryParamsPolicyId,
  prerelease,
  pkgName,
  pkgVersion,
  integration,
  pkgLabel,
  addIntegrationFlyoutProps,
  defaultPolicyData,
  noBreadcrumb,
}) => {
  const {
    agents: { enabled: isFleetEnabled },
  } = useConfig();
  const hasFleetAddAgentsPrivileges = useAuthz().fleet.addAgents;
  const fleetStatus = useFleetStatus();
  const { docLinks, notifications } = useStartServices();
  const spaceSettings = useSpaceSettingsContext();
  const [newAgentPolicy, setNewAgentPolicy] = useState<NewAgentPolicy>(
    generateNewAgentPolicyWithDefaults({
      name: 'Agent policy 1',
      namespace: spaceSettings.defaultNamespace,
    })
  );

  const [withSysMonitoring, setWithSysMonitoring] = useState<boolean>(true);
  const [isDocModalOpen, setIsDocModalOpen] = useState<boolean>(false);
  /*
   * if there is no extension - will remain undefined
   * if there is an extension and it is loaded - will be set to true, otherwise false
   */
  const [isFleetExtensionLoaded, setIsFleetExtensionLoaded] = useState<boolean | undefined>(
    undefined
  );

  const validation = agentPolicyFormValidation(newAgentPolicy, {
    allowedNamespacePrefixes: spaceSettings.allowedNamespacePrefixes,
  });

  const [selectedPolicyTab, setSelectedPolicyTab] = useState<SelectedPolicyTab>(
    queryParamsPolicyId || (defaultPolicyData?.policy_ids?.length ?? 0) > 0
      ? SelectedPolicyTab.EXISTING
      : SelectedPolicyTab.NEW
  );

  const {
    data: packageInfoData,
    error: packageInfoError,
    isLoading: isPackageInfoLoading,
  } = useGetPackageInfoByKeyQuery(
    pkgName,
    pkgVersion,
    { full: true, prerelease },
    { enabled: !!pkgName }
  );
  const packageInfo = useMemo(() => {
    // The form initializes its inputs once from the package info, so wait for the FIPS status
    // to avoid initializing them from the unfiltered templates.
    if (!packageInfoData?.item || fleetStatus.isLoading) {
      return undefined;
    }
    const item = packageInfoData.item;
    if (!fleetStatus.isFipsEnabled || !item.policy_templates) {
      return item;
    }
    const fipsCompatibleTemplates = item.policy_templates.filter(
      (t) => t.fips_compatible !== false
    );
    return { ...item, policy_templates: fipsCompatibleTemplates };
  }, [packageInfoData, fleetStatus.isFipsEnabled, fleetStatus.isLoading]);

  const [agentCount, setAgentCount] = useState<number>(0);

  const [integrationToEnable, setIntegrationToEnable] = useState<string | undefined>(integration);
  const integrationInfo = useMemo(() => {
    return integrationToEnable
      ? packageInfo?.policy_templates?.find(
          (policyTemplate) => policyTemplate.name === integrationToEnable
        )
      : undefined;
  }, [integrationToEnable, packageInfo?.policy_templates]);

  const fipsCompatibleIntegration = useMemo(() => {
    return checkIntegrationFipsLooseCompatibility(pkgName, packageInfo);
  }, [packageInfo, pkgName]);

  const showSecretsDisabledCallout =
    !fleetStatus.isSecretsStorageEnabled &&
    packageInfo &&
    packageHasAtLeastOneSecret({ packageInfo });

  const isAddIntegrationFlyout = !!addIntegrationFlyoutProps;

  const onSaveNavigate = useOnSaveNavigate({ queryParamsPolicyId });
  const onSaved = useCallback(
    ({ savedPolicy, isAgentless }: CreatePackagePolicyResult) =>
      // Agentless policies have no agent to enroll, so open the enrollment status flyout instead
      onSaveNavigate(savedPolicy, isAgentless ? ['openEnrollmentFlyout'] : []),
    [onSaveNavigate]
  );
  const navigateAddAgent = (policy: SavedPolicyResult) =>
    onSaveNavigate(policy, ['openEnrollmentFlyout']);
  const navigateAddAgentHelp = (policy: SavedPolicyResult) =>
    onSaveNavigate(policy, ['showAddAgentHelp']);
  // Save package policy
  const replaceDefineStepView = useUIExtension(
    packageInfo?.name ?? '',
    'package-policy-replace-define-step'
  );

  const {
    onSubmit,
    updatePackagePolicy,
    packagePolicy,
    agentPolicies,
    updateAgentPolicies,
    savedPackagePolicy,
    formState,
    setFormState,
    setHasAgentPolicyError,
    validationResults,
    hasAgentPolicyError,
    isInitialized,
    handleSetupTechnologyChange,
    allowedSetupTechnologies,
    selectedSetupTechnology,
    defaultSetupTechnology,
    isAgentlessSelected,
    packageVarGroups,
    identityFederationProvider,
    onIdentityFederationReadyChange,
    onIacTemplateRecorded,
    onIdentityFederationCallbackWaitingChange,
    isInputToggleLocked,
    identityFederationHasNoEnabledInputs,
    newIdentityLaunch,
    onNewIdentityLaunchChange,
    newIdentityDraft,
    onNewIdentityDraftChange,
    isIdentityFederationSaveBlocked,
    submitAttempted,
    createDatasetTemplates,
    setCreateDatasetTemplates,
    acknowledgeAgentVersionIncompatibility,
    setAcknowledgeAgentVersionIncompatibility,
    serverAgentVersionBlock,
  } = useOnSubmit({
    agentCount,
    packageInfo,
    newAgentPolicy,
    selectedPolicyTab,
    withSysMonitoring,
    onSaved: isAddIntegrationFlyout ? undefined : onSaved,
    skipPostSaveModals: isAddIntegrationFlyout,
    integrationToEnable,
    hasFleetAddAgentsPrivileges,
    setNewAgentPolicy,
    setSelectedPolicyTab,
    isAddIntegrationFlyout,
    defaultPolicyData,
    isDefineStepReplaced: !!replaceDefineStepView,
  });

  if (addIntegrationFlyoutProps?.agentPolicy) {
    updateAgentPolicies([addIntegrationFlyoutProps?.agentPolicy]);
  }

  const setPolicyValidation = useCallback(
    (selectedTab: SelectedPolicyTab, updatedAgentPolicy: NewAgentPolicy) => {
      if (selectedTab === SelectedPolicyTab.NEW) {
        if (
          !updatedAgentPolicy.name ||
          updatedAgentPolicy.name.trim() === '' ||
          !updatedAgentPolicy.namespace ||
          updatedAgentPolicy.namespace.trim() === ''
        ) {
          setHasAgentPolicyError(true);
        } else {
          setHasAgentPolicyError(false);
        }
      }
    },
    [setHasAgentPolicyError]
  );

  const updateNewAgentPolicy = useCallback(
    (updatedFields: Partial<NewAgentPolicy>) => {
      const updatedAgentPolicy = {
        ...newAgentPolicy,
        ...updatedFields,
      };
      setNewAgentPolicy(updatedAgentPolicy);
      setPolicyValidation(selectedPolicyTab, updatedAgentPolicy);
    },
    [setNewAgentPolicy, setPolicyValidation, newAgentPolicy, selectedPolicyTab]
  );

  const updateSelectedPolicyTab = useCallback(
    (selectedTab: any) => {
      setSelectedPolicyTab(selectedTab);
      setPolicyValidation(selectedTab, newAgentPolicy);
    },
    [setSelectedPolicyTab, setPolicyValidation, newAgentPolicy]
  );

  // Namespace-level customization and ILM policy. Toggle/picker state live inside
  // StepDefinePackagePolicy's hook; the parent only tracks the latest values via refs for the
  // deferred post-save update.
  const installedNamespaceCustomizationEnabledFor = useMemo(() => {
    if (packageInfo && 'installationInfo' in packageInfo) {
      return packageInfo.installationInfo?.namespace_customization_enabled_for ?? [];
    }
    return [];
  }, [packageInfo]);
  const namespaceCustomizationEnabledRef = useRef<boolean>(false);
  const ilmPolicyRef = useRef<string | undefined>(undefined);
  const namespaceCustomizationAppliedRef = useRef<string | undefined>(undefined);
  // The columnar index mode picked on this page, applied through the package API once saved.
  const [logsdbColumnar, setLogsdbColumnar] = useState<boolean | undefined>();

  // After policy save: sync the package's namespace_customization_enabled_for list, then its
  // ILM policy (deferred updates, applied as two separate API calls). The opt-in call must be
  // awaited before the ILM call is sent: the server rejects an ILM policy for a namespace that
  // isn't (yet) in namespace_customization_enabled_for, and since these are independent requests,
  // firing them concurrently lets the ILM call race ahead of the opt-in one and get rejected.
  useEffect(() => {
    if (!savedPackagePolicy || !packageInfo) {
      return;
    }
    if (namespaceCustomizationAppliedRef.current === savedPackagePolicy.policy.id) {
      return;
    }
    namespaceCustomizationAppliedRef.current = savedPackagePolicy.policy.id;
    // Capture and reset the toggle/picker values so stale state doesn't carry over if the form
    // is reused.
    const wasEnabled = namespaceCustomizationEnabledRef.current;
    namespaceCustomizationEnabledRef.current = false;
    const selectedIlmPolicy = ilmPolicyRef.current;
    ilmPolicyRef.current = undefined;

    void (async () => {
      await applyLogsdbColumnarChange(
        packageInfo.name,
        packageInfo.version,
        logsdbColumnar,
        notifications,
        packageInfo.title ?? packageInfo.name
      );
      await applyNamespaceCustomizationChange(
        packageInfo.name,
        packageInfo.version,
        savedPackagePolicy.policy.namespace,
        wasEnabled,
        installedNamespaceCustomizationEnabledFor,
        notifications,
        packageInfo.title ?? packageInfo.name
      );
      await applyIlmPolicyChange(
        packageInfo.name,
        packageInfo.version,
        savedPackagePolicy.policy.namespace,
        selectedIlmPolicy,
        packageInfo,
        notifications,
        packageInfo.title ?? packageInfo.name,
        wasEnabled
      );
    })();
  }, [
    savedPackagePolicy,
    packageInfo,
    installedNamespaceCustomizationEnabledFor,
    notifications,
    logsdbColumnar,
  ]);

  // Retrieve agent count
  const agentPolicyIds = agentPolicies.map((policy) => policy.id);

  const { cancelClickHandler, cancelUrl } = useCancelAddPackagePolicy({
    returnTarget,
    pkgkey: pkgVersion ? `${pkgName}-${pkgVersion}` : pkgName,
    agentPolicyId: agentPolicyIds[0],
  });
  useEffect(() => {
    const getAgentCount = async () => {
      let count = 0;
      for (const policyId of agentPolicyIds) {
        const { data } = await sendGetAgentStatus({ policyId });
        if (data?.results.active) {
          count += data.results.active;
        }
      }
      setAgentCount(count);
    };

    if (selectedPolicyTab === SelectedPolicyTab.NEW) {
      setAgentCount(0);
      return;
    }

    if (isFleetEnabled && agentPolicyIds.length > 0) {
      getAgentCount();
    }
  }, [agentPolicyIds, selectedPolicyTab, isFleetEnabled, agentPolicies]);

  const { data: agentPolicyData } = useBulkGetAgentPoliciesQuery(agentPolicyIds, { full: true });

  const fipsAgentsCount = useMemo(() => {
    if (!agentPolicyData?.items) return 0;

    return agentPolicyData.items.reduce((acc, item) => (acc += item.fips_agents || 0), 0);
  }, [agentPolicyData?.items]);

  const incompatibleAgentVersion = useIncompatibleAgentVersionStatus(
    packageInfo,
    agentPolicyData?.items,
    serverAgentVersionBlock
  );
  // The package policy can't be created on these agent policies without acknowledging that some
  // agents would stop collecting the integration's data
  const isAgentVersionAcknowledgementMissing =
    incompatibleAgentVersion.status !== 'NONE' &&
    incompatibleAgentVersion.requiresAcknowledgement &&
    !isAgentlessSelected &&
    !acknowledgeAgentVersionIncompatibility;

  useEffect(() => {
    if (
      (integration || integrationToEnable) &&
      integrationToEnable !== integration &&
      addIntegrationFlyoutProps
    ) {
      setIntegrationToEnable(integration);
    }
  }, [integration, integrationToEnable, addIntegrationFlyoutProps]);

  useEffect(() => {
    if (addIntegrationFlyoutProps?.isSubmitted && formState !== 'LOADING') {
      if (isIdentityFederationSaveBlocked) {
        addIntegrationFlyoutProps.onSubmitCompleted(false);
        return;
      }
      setFormState('LOADING');
      onSubmit()
        .then(() => {
          addIntegrationFlyoutProps?.onSubmitCompleted();
        })
        .catch(() => {
          addIntegrationFlyoutProps?.onSubmitCompleted();
        })
        .finally(() => {
          addIntegrationFlyoutProps?.onSubmitCompleted();
        });
    }
  }, [
    addIntegrationFlyoutProps,
    onSubmit,
    setFormState,
    formState,
    isIdentityFederationSaveBlocked,
  ]);

  useEffect(() => {
    addIntegrationFlyoutProps?.updateHasErrors(
      Boolean(
        packageInfo &&
        (formState === 'INVALID' ||
          hasAgentPolicyError ||
          isAgentVersionAcknowledgementMissing ||
          isIdentityFederationSaveBlocked)
      )
    );
  }, [
    packageInfo,
    formState,
    hasAgentPolicyError,
    isAgentVersionAcknowledgementMissing,
    isIdentityFederationSaveBlocked,
    addIntegrationFlyoutProps,
  ]);

  const handleExtensionViewOnChange = useCallback<
    PackagePolicyEditExtensionComponentProps['onChange']
  >(
    ({ isValid, updatedPolicy, isExtensionLoaded }) => {
      updatePackagePolicy(updatedPolicy);
      setIsFleetExtensionLoaded(isExtensionLoaded);

      if (isValid !== undefined) {
        setFormState(isValid ? 'VALID' : 'INVALID');
      }
    },
    [updatePackagePolicy, setFormState]
  );

  const { devtoolRequest, devtoolRequestDescription, showDevtoolsRequest } = useDevToolsRequest({
    newAgentPolicy,
    packagePolicy,
    selectedPolicyTab,
    withSysMonitoring,
    packageInfo,
    createDatasetTemplates,
  });

  const layoutProps = useMemo(
    () => ({
      mode,
      cancelUrl,
      onCancel: cancelClickHandler,
      agentPolicies,
      packageInfo,
      integrationInfo,
      defaultPolicyData,
    }),
    [
      agentPolicies,
      cancelClickHandler,
      cancelUrl,
      mode,
      integrationInfo,
      packageInfo,
      defaultPolicyData,
    ]
  );

  const stepSelectAgentPolicy = useMemo(
    () => (
      <StepSelectHosts
        agentPolicies={agentPolicies}
        updateAgentPolicies={updateAgentPolicies}
        newAgentPolicy={newAgentPolicy}
        updateNewAgentPolicy={updateNewAgentPolicy}
        withSysMonitoring={withSysMonitoring}
        updateSysMonitoring={(newValue) => setWithSysMonitoring(newValue)}
        validation={validation}
        packageInfo={packageInfo}
        setHasAgentPolicyError={setHasAgentPolicyError}
        updateSelectedTab={updateSelectedPolicyTab}
        selectedAgentPolicyIds={
          queryParamsPolicyId
            ? [queryParamsPolicyId]
            : defaultPolicyData?.policy_ids
              ? defaultPolicyData?.policy_ids
              : []
        }
      />
    ),
    [
      packageInfo,
      agentPolicies,
      updateAgentPolicies,
      newAgentPolicy,
      updateNewAgentPolicy,
      validation,
      withSysMonitoring,
      updateSelectedPolicyTab,
      queryParamsPolicyId,
      setHasAgentPolicyError,
      defaultPolicyData,
    ]
  );

  const numTransformAssets = useMemo(
    () => getNumTransformAssets(packageInfo?.assets),
    [packageInfo?.assets]
  );

  const extensionView = useUIExtension(packagePolicy.package?.name ?? '', 'package-policy-create');
  const createBottomExtensionView = useUIExtension(
    packagePolicy.package?.name ?? '',
    'package-policy-create-bottom'
  );

  // PLI auth blocks are registered to UI Extension context and are used to display upselling components.
  // Upselling components are rendered conditionally based on their availability from the PLI upselling service.
  const pliAuthBlockView = useUIExtension(packageInfo?.name ?? '', 'pli-auth-block');

  // If an auth block view is registered to the UI Extension context, we expect the registered component to return a React component when the PLI is not sufficient,
  // or simply a wrapper returning the children if the PLI is sufficient.
  const PliAuthBlockWrapper: React.FC<React.PropsWithChildren<{}>> = useMemo(
    () =>
      pliAuthBlockView?.Component && !isPackageInfoLoading
        ? pliAuthBlockView.Component
        : ({ children }: { children?: React.ReactNode }) => <>{children}</>, // when no UI Extension is registered, render children
    [isPackageInfoLoading, pliAuthBlockView?.Component]
  );

  if (replaceDefineStepView && extensionView) {
    throw new Error(
      "'package-policy-create' and 'package-policy-replace-define-step' cannot both be registered as UI extensions"
    );
  }
  const { getAgentlessStatusForPackage } = useAgentless();
  const { isAgentless, isDefaultDeploymentMode } = getAgentlessStatusForPackage(packageInfo);

  const useCheckableCardsForSetupTechnologySelector = useMemo(() => {
    return !replaceDefineStepView && isDefaultDeploymentMode;
  }, [replaceDefineStepView, isDefaultDeploymentMode]);

  const replaceStepConfigurePackagePolicy =
    replaceDefineStepView && packageInfo?.name ? (
      !isInitialized ? (
        <Loading />
      ) : (
        <ExtensionWrapper>
          <replaceDefineStepView.Component
            agentPolicies={agentPolicies}
            packageInfo={packageInfo}
            newPolicy={packagePolicy}
            onChange={handleExtensionViewOnChange}
            validationResults={validationResults}
            isEditPage={false}
            handleSetupTechnologyChange={handleSetupTechnologyChange}
            isAgentlessEnabled={isAgentless && !addIntegrationFlyoutProps}
            defaultSetupTechnology={defaultSetupTechnology}
            integrationToEnable={integrationToEnable}
            setIntegrationToEnable={setIntegrationToEnable}
          />
        </ExtensionWrapper>
      )
    ) : undefined;

  const setupTechnologySelector = useMemo(() => {
    if (!addIntegrationFlyoutProps && isAgentless && packageInfo) {
      const release = getAgentlessRelease(packageInfo, integrationToEnable);
      const showBetaBadge = release !== undefined && release !== 'ga';
      return (
        <SetupTechnologySelector
          // Switching technology while a launched stack is created would drop the wait.
          disabled={isInputToggleLocked}
          packageInfo={packageInfo}
          allowedSetupTechnologies={allowedSetupTechnologies}
          setupTechnology={selectedSetupTechnology}
          onSetupTechnologyChange={handleSetupTechnologyChange}
          isAgentlessDefault={isDefaultDeploymentMode}
          showBetaBadge={showBetaBadge}
          useDescribedFormGroup={!useCheckableCardsForSetupTechnologySelector}
          useCheckableCards={useCheckableCardsForSetupTechnologySelector}
          hideTitle={useCheckableCardsForSetupTechnologySelector}
        />
      );
    }
    return null;
  }, [
    useCheckableCardsForSetupTechnologySelector,
    isAgentless,
    isDefaultDeploymentMode,
    integrationToEnable,
    addIntegrationFlyoutProps,
    allowedSetupTechnologies,
    selectedSetupTechnology,
    handleSetupTechnologyChange,
    packageInfo,
    isInputToggleLocked,
  ]);

  const stepConfigurePackagePolicy = useMemo(
    () =>
      isPackageInfoLoading || !isInitialized ? (
        <Loading />
      ) : packageInfo ? (
        <CreatePackagePolicyFormProvider
          value={{ createDatasetTemplates, setCreateDatasetTemplates }}
        >
          <StepDefinePackagePolicy
            namespacePlaceholder={getInheritedNamespace(
              agentPolicies,
              spaceSettings?.allowedNamespacePrefixes?.[0]
            )}
            packageInfo={packageInfo}
            packagePolicy={packagePolicy}
            updatePackagePolicy={updatePackagePolicy}
            validationResults={validationResults}
            submitAttempted={submitAttempted}
            isAgentlessSelected={isAgentlessSelected}
            agentPolicies={agentPolicies}
            onNamespaceCustomizationEnabledChange={(enabled) => {
              namespaceCustomizationEnabledRef.current = enabled;
            }}
            onIlmPolicyChange={(ilmPolicy) => {
              ilmPolicyRef.current = ilmPolicy;
            }}
            deploymentSelector={
              !useCheckableCardsForSetupTechnologySelector ? setupTechnologySelector : undefined
            }
            packageVarGroups={packageVarGroups}
            identityFederation={
              identityFederationProvider && {
                provider: identityFederationProvider,
                onReadyChange: onIdentityFederationReadyChange,
                onIacTemplateRecorded,
                onCallbackWaitingChange: onIdentityFederationCallbackWaitingChange,
                isCallbackWaiting: isInputToggleLocked,
                hasNoEnabledInputs: identityFederationHasNoEnabledInputs,
                newIdentityLaunch,
                onNewIdentityLaunchChange,
                newIdentityDraft,
                onNewIdentityDraftChange,
              }
            }
            logsdbColumnar={logsdbColumnar}
            onLogsdbColumnarChange={!extensionView ? setLogsdbColumnar : undefined}
          />

          {/* Only show the out-of-box configuration step if a UI extension is NOT registered */}
          {!extensionView && (
            <StepConfigurePackagePolicy
              packageInfo={packageInfo}
              showOnlyIntegration={integrationToEnable}
              packagePolicy={packagePolicy}
              updatePackagePolicy={updatePackagePolicy}
              validationResults={validationResults}
              submitAttempted={submitAttempted}
              isAgentlessSelected={isAgentlessSelected}
              varGroupSelections={packageVarGroups.selections}
              isInputToggleLocked={isInputToggleLocked}
              bottomExtension={
                createBottomExtensionView && packagePolicy.package?.name ? (
                  <ExtensionWrapper>
                    <createBottomExtensionView.Component newPolicy={packagePolicy} />
                  </ExtensionWrapper>
                ) : undefined
              }
            />
          )}

          {/* If a package has been loaded, then show UI extension (if any) */}
          {extensionView && packagePolicy.package?.name && (
            <ExtensionWrapper>
              <extensionView.Component
                newPolicy={packagePolicy}
                onChange={handleExtensionViewOnChange}
              />
            </ExtensionWrapper>
          )}
        </CreatePackagePolicyFormProvider>
      ) : (
        <div />
      ),
    [
      isPackageInfoLoading,
      isInitialized,
      logsdbColumnar,
      packageInfo,
      agentPolicies,
      spaceSettings?.allowedNamespacePrefixes,
      packagePolicy,
      updatePackagePolicy,
      validationResults,
      submitAttempted,
      extensionView,
      createBottomExtensionView,
      integrationToEnable,
      isAgentlessSelected,
      handleExtensionViewOnChange,
      packageVarGroups,
      identityFederationProvider,
      onIdentityFederationReadyChange,
      onIacTemplateRecorded,
      onIdentityFederationCallbackWaitingChange,
      isInputToggleLocked,
      identityFederationHasNoEnabledInputs,
      newIdentityLaunch,
      onNewIdentityLaunchChange,
      newIdentityDraft,
      onNewIdentityDraftChange,
      setupTechnologySelector,
      useCheckableCardsForSetupTechnologySelector,
      createDatasetTemplates,
      setCreateDatasetTemplates,
    ]
  );

  const steps: EuiStepProps[] = [
    ...(addIntegrationFlyoutProps?.selectIntegrationStep
      ? [addIntegrationFlyoutProps?.selectIntegrationStep]
      : []),
    ...(useCheckableCardsForSetupTechnologySelector && setupTechnologySelector
      ? [
          {
            title: i18n.translate(
              'xpack.fleet.createPackagePolicy.stepSelectSetupTechnologyTitle',
              {
                defaultMessage: 'Deployment',
              }
            ),
            children: setupTechnologySelector,
            headingElement: 'h2',
          },
        ]
      : []),
    {
      title: i18n.translate('xpack.fleet.createPackagePolicy.stepConfigurePackagePolicyTitle', {
        defaultMessage: 'Configure integration',
      }),
      'data-test-subj': 'dataCollectionSetupStep',
      children: pkgName && (
        <>
          {addIntegrationFlyoutProps && (
            <AddIntegrationFlyoutConfigureHeader
              pkgLabel={pkgLabel}
              pkgName={pkgName}
              pkgVersion={packageInfo?.version}
              integration={integration}
            />
          )}
          {replaceStepConfigurePackagePolicy || stepConfigurePackagePolicy}
        </>
      ),
      headingElement: 'h2',
      status: !pkgName ? 'disabled' : undefined,
    },
    ...(selectedSetupTechnology !== SetupTechnology.AGENTLESS && !addIntegrationFlyoutProps
      ? [
          {
            title: i18n.translate('xpack.fleet.createPackagePolicy.stepSelectAgentPolicyTitle', {
              defaultMessage: 'Where to add this integration?',
            }),
            children: stepSelectAgentPolicy,
            headingElement: 'h2',
          },
        ]
      : []),
  ];

  // Display package error if there is one
  if (packageInfoError) {
    return (
      <ErrorComponent
        title={
          <FormattedMessage
            id="xpack.fleet.createPackagePolicy.StepSelectPolicy.errorLoadingPackageTitle"
            defaultMessage="Error loading package information"
          />
        }
        error={packageInfoError}
      />
    );
  }

  const rootPrivilegedDataStreams = packageInfo ? getRootPrivilegedDataStreams(packageInfo) : [];

  const children = (
    <>
      {packageInfo?.readme && (
        <>
          <EuiPanel hasBorder paddingSize="m" data-test-subj="packageDocumentationCallout">
            <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiIcon type="document" size="l" aria-hidden={true} />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiText size="s">
                  <strong>
                    <FormattedMessage
                      id="xpack.fleet.createPackagePolicy.documentationCallout.title"
                      defaultMessage="New to this integration?"
                    />
                  </strong>
                  <p>
                    <FormattedMessage
                      id="xpack.fleet.createPackagePolicy.documentationCallout.description"
                      defaultMessage="See what data it collects and how to configure it."
                    />
                  </p>
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButton
                  size="s"
                  onClick={() => setIsDocModalOpen(true)}
                  data-test-subj="packageDocumentationButton"
                >
                  <FormattedMessage
                    id="xpack.fleet.createPackagePolicy.documentationCallout.buttonLabel"
                    defaultMessage="View documentation"
                  />
                </EuiButton>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiPanel>
          <EuiSpacer size="m" />
        </>
      )}
      {isDocModalOpen && packageInfo && (
        <PackageDocumentationModal
          packageInfo={packageInfo}
          onClose={() => setIsDocModalOpen(false)}
        />
      )}
      {packageInfo && isRootPrivilegesRequired(packageInfo) ? (
        <>
          <RootPrivilegesCallout dataStreams={rootPrivilegedDataStreams} />
          <EuiSpacer size="m" />
        </>
      ) : null}
      {numTransformAssets > 0 ? (
        <>
          <TransformInstallWithCurrentUserPermissionCallout count={numTransformAssets} />
          <EuiSpacer size="xl" />
        </>
      ) : null}
      {fipsAgentsCount > 0 && !fipsCompatibleIntegration && (
        <>
          <KbnWarningCallout
            announceOnMount={false}
            size="m"
            title={
              <FormattedMessage
                id="xpack.fleet.createPackagePolicy.fipsCalloutTitle"
                defaultMessage="This integration is not FIPS compatible"
              />
            }
            text={
              <FormattedMessage
                id="xpack.fleet.createPackagePolicy.fipsCalloutDescription"
                defaultMessage="The selected agent policies have one or more agents enrolled in FIPS mode. Installing this integration could interfere with the agents' ability to ingest data correctly. For more information, see the {guideLink}."
                values={{
                  guideLink: (
                    <EuiLink href={docLinks.links.fleet.fipsIngest} target="_blank" external>
                      <FormattedMessage
                        id="xpack.fleet.agentEnrollmentCallout.fipsMessage.guideLink"
                        defaultMessage="Guide"
                      />
                    </EuiLink>
                  ),
                }}
              />
            }
          />

          <EuiSpacer size="m" />
        </>
      )}

      {incompatibleAgentVersion.status !== 'NONE' && (
        <IncompatibleAgentVersionCallout
          incompatibility={incompatibleAgentVersion.status}
          versionCondition={incompatibleAgentVersion.versionCondition}
          blockedCount={incompatibleAgentVersion.blockedCount}
          observedVersions={incompatibleAgentVersion.observedVersions}
          minVersion={incompatibleAgentVersion.minVersion}
          agentPolicyCount={incompatibleAgentVersion.agentPolicyCount}
          acknowledged={acknowledgeAgentVersionIncompatibility}
          onAcknowledgeChange={
            incompatibleAgentVersion.requiresAcknowledgement
              ? setAcknowledgeAgentVersionIncompatibility
              : undefined
          }
        />
      )}

      {showSecretsDisabledCallout && (
        <>
          <KbnWarningCallout
            announceOnMount
            size="m"
            title={
              <FormattedMessage
                id="xpack.fleet.createPackagePolicy.secretsDisabledCalloutTitle"
                defaultMessage="Policy secrets are disabled"
              />
            }
            text={
              <FormattedMessage
                id="xpack.fleet.createPackagePolicy.secretsDisabledCalloutDescription"
                defaultMessage="This integration contains {policySecretsLink}, but you have a Fleet Server running on a version earlier than {minimumSecretsVersion}. Please upgrade your Fleet Server to enable policy secrets for all integrations."
                values={{
                  policySecretsLink: (
                    <EuiLink href={docLinks.links.fleet.policySecrets} target="_blank">
                      <FormattedMessage
                        id="xpack.fleet.createPackagePolicy.secretsDisabledCalloutDocsLink"
                        defaultMessage="policy secrets"
                      />
                    </EuiLink>
                  ),
                  minimumSecretsVersion: <EuiCode>{SECRETS_MINIMUM_FLEET_SERVER_VERSION}</EuiCode>,
                }}
              />
            }
          />

          <EuiSpacer size="m" />
        </>
      )}
      <StepsWithLessPadding steps={steps} />
    </>
  );

  return !addIntegrationFlyoutProps ? (
    <CreatePackagePolicySinglePageLayout
      {...layoutProps}
      useWidePageLayout={replaceDefineStepView?.useWidePageLayout}
      data-test-subj="createPackagePolicy"
    >
      <Suspense fallback={<Loading />}>
        <PliAuthBlockWrapper>
          <EuiErrorBoundary>
            {formState === 'CONFIRM' && (
              <ConfirmDeployAgentPolicyModal
                agentCount={agentCount}
                agentPolicies={agentPolicies}
                onConfirm={onSubmit}
                onCancel={() => setFormState('VALID')}
              />
            )}
            {formState === 'SUBMITTED_NO_AGENTS' &&
              agentPolicies.length > 0 &&
              packageInfo &&
              savedPackagePolicy && (
                <PostInstallAddAgentModal
                  packageInfo={packageInfo}
                  onConfirm={() => navigateAddAgent(savedPackagePolicy)}
                  onCancel={() => navigateAddAgentHelp(savedPackagePolicy)}
                />
              )}
            {formState === 'SUBMITTED_AZURE_ARM_TEMPLATE' &&
              agentPolicies.length > 0 &&
              savedPackagePolicy?.type === 'packagePolicy' && (
                <PostInstallAzureArmTemplateModal
                  agentPolicy={agentPolicies[0]}
                  packagePolicy={savedPackagePolicy.policy}
                  onConfirm={() => navigateAddAgent(savedPackagePolicy)}
                  onCancel={() => navigateAddAgentHelp(savedPackagePolicy)}
                />
              )}
            {formState === 'SUBMITTED_CLOUD_FORMATION' &&
              agentPolicies.length > 0 &&
              savedPackagePolicy?.type === 'packagePolicy' && (
                <PostInstallCloudFormationModal
                  agentPolicy={agentPolicies[0]}
                  packagePolicy={savedPackagePolicy.policy}
                  onConfirm={() => navigateAddAgent(savedPackagePolicy)}
                  onCancel={() => navigateAddAgentHelp(savedPackagePolicy)}
                />
              )}
            {formState === 'SUBMITTED_GOOGLE_CLOUD_SHELL' &&
              agentPolicies.length > 0 &&
              savedPackagePolicy?.type === 'packagePolicy' && (
                <PostInstallGoogleCloudShellModal
                  agentPolicy={agentPolicies[0]}
                  packagePolicy={savedPackagePolicy.policy}
                  onConfirm={() => navigateAddAgent(savedPackagePolicy)}
                  onCancel={() => navigateAddAgentHelp(savedPackagePolicy)}
                />
              )}
            {packageInfo && !addIntegrationFlyoutProps && !noBreadcrumb && (
              <IntegrationBreadcrumb
                pkgTitle={integrationInfo?.title || packageInfo.title}
                pkgkey={pkgKeyFromPackageInfo(packageInfo)}
                integration={integrationInfo?.name}
              />
            )}
            {children}
            {formState === 'LOADING' ? (
              <EuiOverlayMask headerZindexLocation="below">
                <Loading />
              </EuiOverlayMask>
            ) : null}
            <EuiSpacer size="xl" />
            <EuiSpacer size="xl" />
            <CustomEuiBottomBar data-test-subj="integrationsBottomBar">
              <EuiFlexGroup justifyContent="spaceBetween" alignItems="center">
                <EuiFlexItem grow={false}>
                  {packageInfo && (formState === 'INVALID' || hasAgentPolicyError) ? (
                    <FormattedMessage
                      id="xpack.fleet.createPackagePolicy.errorOnSaveText"
                      defaultMessage="Your integration policy has errors. Please fix them before saving."
                    />
                  ) : null}
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiFlexGroup gutterSize="s" justifyContent="flexEnd">
                    <EuiFlexItem grow={false}>
                      {/* eslint-disable-next-line @elastic/eui/href-or-on-click */}
                      <EuiButtonEmpty
                        color="text"
                        href={cancelUrl}
                        onClick={cancelClickHandler}
                        data-test-subj="createPackagePolicyCancelButton"
                      >
                        <FormattedMessage
                          id="xpack.fleet.createPackagePolicy.cancelButton"
                          defaultMessage="Cancel"
                        />
                      </EuiButtonEmpty>
                    </EuiFlexItem>
                    {showDevtoolsRequest ? (
                      <EuiFlexItem grow={false}>
                        <DevtoolsRequestFlyoutButton
                          request={devtoolRequest}
                          description={devtoolRequestDescription}
                          btnProps={{
                            color: 'text',
                          }}
                        />
                      </EuiFlexItem>
                    ) : null}
                    <EuiFlexItem grow={false}>
                      <EuiButton
                        onClick={() => onSubmit()}
                        isLoading={formState === 'LOADING'}
                        disabled={
                          formState !== 'VALID' ||
                          hasAgentPolicyError ||
                          !validationResults ||
                          isFleetExtensionLoaded === false ||
                          isAgentVersionAcknowledgementMissing ||
                          isIdentityFederationSaveBlocked
                        }
                        iconType="save"
                        color="primary"
                        fill
                        data-test-subj="createPackagePolicySaveButton"
                      >
                        <FormattedMessage
                          id="xpack.fleet.createPackagePolicy.saveButton"
                          defaultMessage="Save and continue"
                        />
                      </EuiButton>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                </EuiFlexItem>
              </EuiFlexGroup>
            </CustomEuiBottomBar>
          </EuiErrorBoundary>
        </PliAuthBlockWrapper>
      </Suspense>
    </CreatePackagePolicySinglePageLayout>
  ) : (
    children
  );
};
