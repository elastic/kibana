/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState, useEffect, useCallback, useMemo, useRef, memo } from 'react';
import { useRouteMatch, useLocation } from 'react-router-dom';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import {
  EuiButtonEmpty,
  EuiBottomBar,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiErrorBoundary,
  EuiOverlayMask,
} from '@elastic/eui';

import { useSetIsReadOnly } from '../../../../integrations/hooks/use_read_only_context';
import {
  useLink,
  useBreadcrumbs,
  useStartServices,
  useConfig,
  useUIExtension,
  useAuthz,
  sendBulkGetAgentPoliciesForRq,
  useBulkGetAgentPoliciesQuery,
  useIsAgentlessQueryParam,
} from '../../../hooks';
import {
  useBreadcrumbs as useIntegrationsBreadcrumbs,
  useGetOnePackagePolicyQuery,
} from '../../../../integrations/hooks';
import {
  Loading,
  Error as ErrorComponent,
  ExtensionWrapper,
  EuiButtonWithTooltip,
  DevtoolsRequestFlyoutButton,
} from '../../../components';
import { ConfirmDeployAgentPolicyModal, IncompatibleAgentVersionCallout } from '../components';
import { CreatePackagePolicySinglePageLayout } from '../create_package_policy_page/single_page_layout/components';
import type { EditPackagePolicyFrom } from '../create_package_policy_page/types';
import {
  StepConfigurePackagePolicy,
  StepDefinePackagePolicy,
} from '../create_package_policy_page/components';
import { usePackagePolicyVarGroups } from '../create_package_policy_page/components/steps/components/hooks';
import {
  applyIlmPolicyChange,
  applyNamespaceCustomizationChange,
  computeDefaultVarGroupSelections,
  type VarGroupSelection,
} from '../create_package_policy_page/services';
import type { AgentPolicy, PackagePolicyEditExtensionComponentProps } from '../../../types';
import type { AgentVersionBlock } from '../../../../../../common/types';
import { getAgentVersionBlockFromError, pkgKeyFromPackageInfo } from '../../../services';

import {
  getInheritedNamespace,
  getRootPrivilegedDataStreams,
  inferVarGroupSelections,
  isRootPrivilegesRequired,
} from '../../../../../../common/services';
import { useMultipleAgentPolicies } from '../../../hooks';

import { RootPrivilegesCallout } from '../create_package_policy_page/single_page_layout/root_callout';

import { StepsWithLessPadding } from '../create_package_policy_page/single_page_layout';

import { useAgentless } from '../create_package_policy_page/single_page_layout/hooks/setup_technology';
import { getIdentityFederationIntegrations } from '../create_package_policy_page/single_page_layout/hooks/recorded_iac_template';
import { useIdentityFederationSaveGate } from '../create_package_policy_page/single_page_layout/hooks/use_identity_federation_save_gate';
import { IAC_TEMPLATE_WRITE_FAILED_TOAST } from '../../../../../components/cloud_connector/constants';

import { useIncompatibleAgentVersionStatus } from '../../../hooks/use_incompatible_agent_version_status';

import { ManagedByOnboardingCallout, UpgradeStatusCallout } from './components';
import { usePackagePolicyWithRelatedData, useHistoryBlock } from './hooks';
import { getNewSecrets } from './utils';
import { usePackagePolicySteps } from './hooks';

export const EditPackagePolicyPage = memo(() => {
  const {
    params: { packagePolicyId, policyId },
  } = useRouteMatch<{ policyId: string; packagePolicyId: string }>();

  // Parse the 'from' query parameter to determine navigation after save
  const { search } = useLocation();
  const qs = new URLSearchParams(search);

  // Detect-before-read: the route only carries `packagePolicyId`, shared between agentless and
  // agent-based policies. Agentless surfaces append this hint so we can read/write through the
  // agentless API without first reading the package policy.
  const isAgentless = useIsAgentlessQueryParam();

  // This read only resolves the edit UI extension, whose `useLatestPackageVersion` flag feeds
  // `forceUpgrade`. Skipping it for agentless is safe and avoids touching the package-policy API.
  const packagePolicy = useGetOnePackagePolicyQuery(packagePolicyId, { enabled: !isAgentless });
  const extensionView = useUIExtension(
    packagePolicy.data?.item?.package?.name ?? '',
    'package-policy-edit'
  );

  const fromQs = qs.get('from');
  let from: EditPackagePolicyFrom | undefined;
  if (fromQs === 'installed-integrations') {
    from = 'installed-integrations';
  }

  return (
    <EditPackagePolicyForm
      packagePolicyId={packagePolicyId}
      policyId={policyId}
      from={from}
      isAgentless={isAgentless}
      // If an extension opts in to this `useLatestPackageVersion` flag, we want to display
      // the edit form in an "upgrade" state regardless of whether the user intended to
      // "edit" their policy or "upgrade" it. This ensures the new policy generated will be
      // set to use the latest version of the package, not its current version.
      forceUpgrade={extensionView?.useLatestPackageVersion}
    />
  );
});

// The define step's var-group state is owned here, so its effects (which write selections to the
// policy) run only while the step is on screen: not while loading, not for a policy managed by
// onboarding, not on another tab, and not when an extension replaces the define step.
const EditStepDefinePackagePolicy = (
  props: Omit<React.ComponentProps<typeof StepDefinePackagePolicy>, 'packageVarGroups'>
) => {
  const packageVarGroups = usePackagePolicyVarGroups({
    varGroups: props.packageInfo.var_groups,
    isAgentlessEnabled: props.isAgentlessSelected ?? false,
    onSelectionsChange: props.updatePackagePolicy,
    packagePolicy: props.packagePolicy,
    isEditPage: true,
  });
  return <StepDefinePackagePolicy {...props} packageVarGroups={packageVarGroups} />;
};

export const EditPackagePolicyForm = memo<{
  packagePolicyId: string;
  forceUpgrade?: boolean;
  from?: EditPackagePolicyFrom;
  policyId?: string;
  isAgentless?: boolean;
}>(({ packagePolicyId, policyId, forceUpgrade = false, from = 'edit', isAgentless = false }) => {
  const { application, notifications } = useStartServices();
  const {
    agents: { enabled: isFleetEnabled },
  } = useConfig();
  const { getHref } = useLink();
  const { canUseMultipleAgentPolicies } = useMultipleAgentPolicies();
  const { isAgentlessAgentPolicy, getAgentlessStatusForPackage } = useAgentless();
  const {
    // data
    agentPolicies: existingAgentPolicies,
    isLoadingData,
    loadingError,
    packagePolicy,
    originalPackagePolicy,
    packageInfo,
    upgradeDryRunData,
    // form
    formState,
    setFormState,
    isUpgrade,
    isEdited,
    setIsEdited,
    savePackagePolicy,
    hasErrors,
    updatePackagePolicy,
    validationResults,
  } = usePackagePolicyWithRelatedData(packagePolicyId, {
    forceUpgrade,
    isAgentless,
  });

  const hasAgentlessAgentPolicy = useMemo(
    () =>
      // When editing through the agentless API we don't fetch an agent policy, so the hint is
      // authoritative. Otherwise fall back to inspecting the loaded agent policy (legacy path).
      isAgentless ||
      (existingAgentPolicies.length === 1
        ? existingAgentPolicies.some((policy) => isAgentlessAgentPolicy(policy)) &&
          getAgentlessStatusForPackage(packageInfo).isAgentless
        : false),
    [
      isAgentless,
      existingAgentPolicies,
      isAgentlessAgentPolicy,
      packageInfo,
      getAgentlessStatusForPackage,
    ]
  );

  // Derive var_group_selections from policy for edit mode
  const varGroups = packageInfo?.var_groups;
  const varGroupSelections = useMemo((): VarGroupSelection => {
    if (packagePolicy.var_group_selections) {
      return packagePolicy.var_group_selections;
    }
    // The policy predates the package's var_groups: prefer inferring the selection
    // from its populated vars over the first-visible-option default, so an existing
    // configuration (e.g. direct access keys) is not presented as a different one
    const defaults = computeDefaultVarGroupSelections(varGroups, hasAgentlessAgentPolicy);
    const inferred = inferVarGroupSelections(varGroups, packagePolicy.vars);
    return inferred ? { ...defaults, ...inferred } : defaults;
  }, [packagePolicy.var_group_selections, packagePolicy.vars, varGroups, hasAgentlessAgentPolicy]);

  const replaceDefineStepView = useUIExtension(
    packagePolicy.package?.name ?? '',
    'package-policy-replace-define-step'
  );
  const savedCloudConnectorId = originalPackagePolicy?.cloud_connector_id;
  const savedIdentityFederationSelection = useMemo(
    () =>
      savedCloudConnectorId && packageInfo
        ? {
            connectorId: savedCloudConnectorId,
            integrations: getIdentityFederationIntegrations(
              packageInfo.name,
              originalPackagePolicy.inputs
            ),
          }
        : undefined,
    [savedCloudConnectorId, packageInfo, originalPackagePolicy?.inputs]
  );
  const {
    identityFederation,
    isIdentityFederationSaveBlocked,
    persistRecordedIacTemplateAfterSave,
    hasRecordedIacTemplate,
  } = useIdentityFederationSaveGate({
    packageInfo,
    packagePolicy,
    varGroups,
    varGroupSelections,
    isAgentless: hasAgentlessAgentPolicy,
    isDefineStepReplaced: !!replaceDefineStepView,
    isEditPage: true,
    savedSelection: savedIdentityFederationSelection,
  });

  const canWriteIntegrationPolicies = useAuthz().integrations.writeIntegrationPolicies;
  useSetIsReadOnly(!canWriteIntegrationPolicies);
  const newSecrets = useMemo(() => {
    if (!packageInfo) {
      return [];
    }

    return getNewSecrets({ packageInfo, packagePolicy });
  }, [packageInfo, packagePolicy]);

  const [agentPolicies, setAgentPolicies] = useState<AgentPolicy[]>([]);
  const [isFirstLoad, setIsFirstLoad] = useState<boolean>(true);
  const [newAgentPolicyName, setNewAgentPolicyName] = useState<string | undefined>();

  const installedNamespaceCustomizationEnabledFor = useMemo(() => {
    if (packageInfo && 'installationInfo' in packageInfo) {
      return packageInfo.installationInfo?.namespace_customization_enabled_for ?? [];
    }
    return [];
  }, [packageInfo]);
  const namespaceCustomizationEnabledRef = useRef<boolean>(false);
  const ilmPolicyRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (newAgentPolicyName) {
      setIsEdited(true);
    }
  }, [newAgentPolicyName, setIsEdited]);

  const [hasAgentPolicyError, setHasAgentPolicyError] = useState<boolean>(false);

  const agentPoliciesToAdd = useMemo(
    () => [
      ...agentPolicies
        .filter(
          (policy) =>
            !existingAgentPolicies.find((existingPolicy) => existingPolicy.id === policy.id)
        )
        .map((policy) => policy.name),
      ...(newAgentPolicyName ? [newAgentPolicyName] : []),
    ],
    [agentPolicies, existingAgentPolicies, newAgentPolicyName]
  );
  const agentPoliciesToRemove = useMemo(
    () =>
      existingAgentPolicies.filter(
        (existingPolicy) => !agentPolicies.find((policy) => policy.id === existingPolicy.id)
      ),
    [agentPolicies, existingAgentPolicies]
  );

  const agentPoliciesToRemoveIds = useMemo(
    () => agentPoliciesToRemove.map((policy) => policy.id),
    [agentPoliciesToRemove]
  );

  const agentPoliciesToRemoveName = useMemo(
    () => agentPoliciesToRemove.map((policy) => policy.name),
    [agentPoliciesToRemove]
  );

  const selectedExistingPolicies = useMemo(() => {
    return existingAgentPolicies.filter((existingPolicy) =>
      agentPolicies.find((policy) => policy.id === existingPolicy.id)
    );
  }, [agentPolicies, existingAgentPolicies]);
  const addedAgentPolicyIds = useMemo(
    () =>
      agentPolicies
        .filter(
          (policy) =>
            !existingAgentPolicies.find((existingPolicy) => existingPolicy.id === policy.id)
        )
        .map((policy) => policy.id),
    [agentPolicies, existingAgentPolicies]
  );
  const { data: addedAgentPoliciesData, isInitialLoading: isLoadingAddedAgentPolicies } =
    useBulkGetAgentPoliciesQuery(addedAgentPolicyIds, {
      ignoreMissing: true,
      enabled: addedAgentPolicyIds.length > 0,
    });
  // Upgrading checks every agent policy, while adding agent policies only checks the added ones,
  // as Fleet does on save. Other edits are not checked, the callout is only informative then.
  const requiresAgentVersionAcknowledgement =
    !hasAgentlessAgentPolicy && (isUpgrade || addedAgentPolicyIds.length > 0);
  const agentPoliciesToCheck = useMemo(() => {
    const addedAgentPolicies = addedAgentPolicyIds.length
      ? (addedAgentPoliciesData?.items ?? [])
      : [];
    if (isUpgrade) {
      return [...selectedExistingPolicies, ...addedAgentPolicies];
    }
    return addedAgentPolicyIds.length ? addedAgentPolicies : selectedExistingPolicies;
  }, [isUpgrade, selectedExistingPolicies, addedAgentPolicyIds, addedAgentPoliciesData]);
  // Set when Fleet rejected the change because some agents don't satisfy the package's agent
  // version condition, so that it can be acknowledged even if the agent counts don't show it
  const [serverAgentVersionBlock, setServerAgentVersionBlock] = useState<AgentVersionBlock>();
  const currentAgentVersionCondition = originalPackagePolicy?.package_agent_version_condition;
  const currentCondition = useMemo(
    () =>
      isUpgrade && currentAgentVersionCondition
        ? {
            versionCondition: currentAgentVersionCondition,
            agentPolicyIds: selectedExistingPolicies.map(({ id }) => id),
          }
        : undefined,
    [isUpgrade, currentAgentVersionCondition, selectedExistingPolicies]
  );
  const incompatibleAgentVersion = useIncompatibleAgentVersionStatus(
    packageInfo,
    agentPoliciesToCheck,
    serverAgentVersionBlock,
    currentCondition
  );
  const [acknowledgeAgentVersionIncompatibility, setAcknowledgeAgentVersionIncompatibility] =
    useState<boolean>(false);
  const canAcknowledgeAgentVersionIncompatibility =
    requiresAgentVersionAcknowledgement &&
    incompatibleAgentVersion.status !== 'NONE' &&
    incompatibleAgentVersion.requiresAcknowledgement;
  // Until the added agent policies are loaded, their agents can't be checked
  const isAgentVersionAcknowledgementMissing =
    (requiresAgentVersionAcknowledgement && isLoadingAddedAgentPolicies) ||
    (canAcknowledgeAgentVersionIncompatibility && !acknowledgeAgentVersionIncompatibility);
  // An acknowledgement only applies to the agent policies and package version it was given for
  const agentVersionGuardKey = `${packagePolicy.package?.version}|${addedAgentPolicyIds.join(',')}`;
  useEffect(() => {
    setAcknowledgeAgentVersionIncompatibility(false);
    setServerAgentVersionBlock(undefined);
  }, [agentVersionGuardKey]);
  // Retrieve agent count
  const [agentCount, setAgentCount] = useState<number>(0);
  const [impactedAgentCount, setImpactedAgentCount] = useState<number>(0);
  useEffect(() => {
    const getAgentCount = async () => {
      const policiesToFetchIds = [...packagePolicy.policy_ids, ...agentPoliciesToRemoveIds];
      try {
        const bulkGetAgentPoliciesResponse = await sendBulkGetAgentPoliciesForRq(
          policiesToFetchIds,
          {
            ignoreMissing: true,
          }
        );

        let count = 0;
        let impactedCount = 0;
        for (const item of bulkGetAgentPoliciesResponse.items) {
          if (packagePolicy.policy_ids.includes(item.id)) {
            count += item.agents ?? 0;
          }

          impactedCount += item.agents ?? 0;
        }
        setAgentCount(count);
        setImpactedAgentCount(impactedCount);
      } catch (err) {
        setAgentCount(0);
        setImpactedAgentCount(0);
      }
    };

    if (
      isFleetEnabled &&
      (packagePolicy.policy_ids.length > 0 || agentPoliciesToRemoveIds.length > 0)
    ) {
      getAgentCount();
    }
  }, [packagePolicy.policy_ids, agentPoliciesToRemoveIds, isFleetEnabled]);

  const handleExtensionViewOnChange = useCallback<
    PackagePolicyEditExtensionComponentProps['onChange']
  >(
    ({ isValid, updatedPolicy }) => {
      updatePackagePolicy(updatedPolicy);
      if (isValid !== undefined) {
        setFormState(isValid ? 'VALID' : 'INVALID');
      }
    },
    [updatePackagePolicy, setFormState]
  );

  // Cancel url + Success redirect Path:
  //  if `from === 'edit'` then it links back to Policy Details
  //  if `from === 'package-edit'`, or `upgrade-from-integrations-policy-list` then it links back to the Integration Policy List
  //  if `from === 'installed-integrations'` then it links back to the Installed Integrations tab
  const cancelUrl = useMemo((): string => {
    if (from === 'installed-integrations' || from === 'upgrade-from-installed-integrations') {
      return getHref('integrations_installed', {});
    }
    return from === 'package-edit' && packageInfo
      ? getHref('integration_details_policies', {
          pkgkey: pkgKeyFromPackageInfo(packageInfo!),
        })
      : policyId
        ? getHref('policy_details', { policyId })
        : getHref('agent_list');
  }, [from, getHref, packageInfo, policyId]);
  const successRedirectPath = useMemo(() => {
    if (from === 'installed-integrations' || from === 'upgrade-from-installed-integrations') {
      return getHref('integrations_installed', {});
    }
    return (from === 'package-edit' || from === 'upgrade-from-integrations-policy-list') &&
      packageInfo
      ? getHref('integration_details_policies', {
          pkgkey: pkgKeyFromPackageInfo(packageInfo!),
        })
      : policyId
        ? getHref('policy_details', { policyId })
        : getHref('agent_list');
  }, [from, getHref, packageInfo, policyId]);

  useHistoryBlock(isEdited);

  useEffect(() => {
    if (existingAgentPolicies.length > 0 && isFirstLoad) {
      setIsFirstLoad(false);
      setAgentPolicies(existingAgentPolicies);
    }
  }, [existingAgentPolicies, isFirstLoad]);

  const onSubmit = async () => {
    if (isIdentityFederationSaveBlocked) return;
    if (formState === 'VALID' && hasErrors) {
      setFormState('INVALID');
      return;
    }
    if (
      (agentCount !== 0 ||
        agentPolicies.length === 0 ||
        agentPoliciesToAdd.length > 0 ||
        agentPoliciesToRemove.length > 0) &&
      !hasAgentlessAgentPolicy &&
      formState !== 'CONFIRM'
    ) {
      setFormState('CONFIRM');
      return;
    }

    let newPolicyId;
    try {
      setFormState('LOADING');
      newPolicyId = await createAgentPolicyIfNeeded();
    } catch (e) {
      setFormState('VALID');
      notifications.toasts.addError(e, {
        title: i18n.translate('xpack.fleet.createAgentPolicy.errorNotificationTitle', {
          defaultMessage: 'Unable to create agent policy',
        }),
      });
      return;
    }

    const { error } = await savePackagePolicy(
      {
        policy_ids: newPolicyId
          ? [...packagePolicy.policy_ids, newPolicyId]
          : packagePolicy.policy_ids,
      },
      {
        acknowledgeAgentVersionIncompatibility:
          requiresAgentVersionAcknowledgement && acknowledgeAgentVersionIncompatibility,
      }
    );
    if (!error) {
      // The policy is saved either way; only the identity's template details are missing.
      await persistRecordedIacTemplateAfterSave(() =>
        notifications.toasts.addWarning(IAC_TEMPLATE_WRITE_FAILED_TOAST)
      );
      if (packageInfo) {
        await applyNamespaceCustomizationChange(
          packageInfo.name,
          packageInfo.version,
          packagePolicy.namespace,
          namespaceCustomizationEnabledRef.current,
          installedNamespaceCustomizationEnabledFor,
          notifications,
          packageInfo.title ?? packageInfo.name
        );
        await applyIlmPolicyChange(
          packageInfo.name,
          packageInfo.version,
          packagePolicy.namespace,
          ilmPolicyRef.current,
          packageInfo,
          notifications,
          packageInfo.title ?? packageInfo.name,
          namespaceCustomizationEnabledRef.current
        );
      }
      setIsEdited(false);
      application.navigateToUrl(successRedirectPath);
      notifications.toasts.addSuccess({
        title: i18n.translate('xpack.fleet.editPackagePolicy.updatedNotificationTitle', {
          defaultMessage: `Successfully updated ''{packagePolicyName}''`,
          values: {
            packagePolicyName: packagePolicy.name,
          },
        }),
        'data-test-subj': 'policyUpdateSuccessToast',
        text:
          agentCount && agentPolicies.length > 0
            ? i18n.translate('xpack.fleet.editPackagePolicy.updatedNotificationMessage', {
                defaultMessage: `Fleet will deploy updates to all agents that use the ''{agentPolicyNames}'' policy`,
                values: {
                  agentPolicyNames: agentPolicies.map((policy) => policy.name).join(', '),
                },
              })
            : undefined,
      });
    } else {
      if (error.statusCode === 409) {
        notifications.toasts.addError(error, {
          title: i18n.translate('xpack.fleet.editPackagePolicy.failedNotificationTitle', {
            defaultMessage: `Error updating ''{packagePolicyName}''`,
            values: {
              packagePolicyName: packagePolicy.name,
            },
          }),
          toastMessage: i18n.translate(
            'xpack.fleet.editPackagePolicy.failedConflictNotificationMessage',
            {
              defaultMessage: `Data is out of date. Refresh the page to get the latest policy.`,
            }
          ),
        });
      } else {
        const agentVersionBlock = getAgentVersionBlockFromError(error);
        if (agentVersionBlock) {
          setServerAgentVersionBlock(agentVersionBlock);
          setAcknowledgeAgentVersionIncompatibility(false);
        }
        notifications.toasts.addError(error, {
          title: i18n.translate('xpack.fleet.editPackagePolicy.failedNotificationTitle', {
            defaultMessage: `Error updating ''{packagePolicyName}''`,
            values: {
              packagePolicyName: packagePolicy.name,
            },
          }),
        });
      }
      setFormState('VALID');
    }
  };

  const extensionView = useUIExtension(packagePolicy.package?.name ?? '', 'package-policy-edit');
  const extensionTabsView = useUIExtension(
    packagePolicy.package?.name ?? '',
    'package-policy-edit-tabs'
  );

  if (replaceDefineStepView && extensionView) {
    throw new Error(
      "'package-policy-create' and 'package-policy-replace-define-step' cannot both be registered as UI extensions"
    );
  }

  const tabsViews = extensionTabsView?.tabs;
  const [selectedTab, setSelectedTab] = useState(0);

  const layoutProps = {
    from:
      from === 'installed-integrations' && isUpgrade
        ? 'upgrade-from-installed-integrations'
        : extensionView?.useLatestPackageVersion && isUpgrade
          ? 'upgrade-from-extension'
          : from,
    cancelUrl,
    agentPolicies,
    packageInfo,
    tabs: tabsViews?.length
      ? [
          {
            title: i18n.translate('xpack.fleet.editPackagePolicy.settingsTabName', {
              defaultMessage: 'Settings',
            }),
            isSelected: selectedTab === 0,
            onClick: () => {
              setSelectedTab(0);
            },
          },
          ...tabsViews.map(({ title }, index) => ({
            title,
            isSelected: selectedTab === index + 1,
            onClick: () => {
              setSelectedTab(index + 1);
            },
          })),
        ]
      : [],
  };

  const configurePackage = useMemo(
    () =>
      agentPolicies && packageInfo ? (
        <>
          {selectedTab === 0 && (
            <EditStepDefinePackagePolicy
              namespacePlaceholder={getInheritedNamespace(agentPolicies)}
              packageInfo={packageInfo}
              packagePolicy={packagePolicy}
              updatePackagePolicy={updatePackagePolicy}
              validationResults={validationResults}
              submitAttempted={formState === 'INVALID'}
              isEditPage={true}
              isAgentlessSelected={hasAgentlessAgentPolicy}
              agentPolicies={agentPolicies}
              onNamespaceCustomizationEnabledChange={(enabled, isInit) => {
                namespaceCustomizationEnabledRef.current = enabled;
                if (!isInit) {
                  setIsEdited(true);
                }
              }}
              onIlmPolicyChange={(ilmPolicy, isInit) => {
                ilmPolicyRef.current = ilmPolicy;
                if (!isInit) {
                  setIsEdited(true);
                }
              }}
              packagePolicyId={packagePolicyId}
              identityFederation={identityFederation}
            />
          )}

          {/* Only show the out-of-box configuration step if a UI extension is NOT registered */}
          {!extensionView && selectedTab === 0 && (
            <StepConfigurePackagePolicy
              packageInfo={packageInfo}
              packagePolicy={packagePolicy}
              updatePackagePolicy={updatePackagePolicy}
              validationResults={validationResults}
              submitAttempted={formState === 'INVALID'}
              isEditPage={true}
              isUpgrade={isUpgrade}
              isAgentlessSelected={hasAgentlessAgentPolicy}
              varGroupSelections={varGroupSelections}
            />
          )}

          {extensionView &&
            packagePolicy.policy_ids[0] &&
            packagePolicy.package?.name &&
            originalPackagePolicy && (
              <ExtensionWrapper>
                {selectedTab > 0 && tabsViews ? (
                  React.createElement(tabsViews[selectedTab - 1].Component, {
                    policy: originalPackagePolicy,
                    newPolicy: packagePolicy,
                    onChange: handleExtensionViewOnChange,
                  })
                ) : (
                  <extensionView.Component
                    policy={originalPackagePolicy}
                    newPolicy={packagePolicy}
                    onChange={handleExtensionViewOnChange}
                  />
                )}
              </ExtensionWrapper>
            )}
        </>
      ) : null,
    [
      agentPolicies,
      extensionView,
      formState,
      handleExtensionViewOnChange,
      hasAgentlessAgentPolicy,
      originalPackagePolicy,
      packageInfo,
      packagePolicy,
      selectedTab,
      tabsViews,
      updatePackagePolicy,
      isUpgrade,
      validationResults,
      varGroupSelections,
      packagePolicyId,
      setIsEdited,
      identityFederation,
    ]
  );

  const replaceConfigurePackage = replaceDefineStepView && originalPackagePolicy && packageInfo && (
    <ExtensionWrapper>
      <replaceDefineStepView.Component
        agentPolicies={agentPolicies}
        packageInfo={packageInfo}
        policy={originalPackagePolicy}
        newPolicy={packagePolicy}
        onChange={handleExtensionViewOnChange}
        validationResults={validationResults}
        isEditPage={true}
        isAgentlessEnabled={hasAgentlessAgentPolicy}
      />
    </ExtensionWrapper>
  );

  const rootPrivilegedDataStreams = packageInfo ? getRootPrivilegedDataStreams(packageInfo) : [];

  const agentPolicyBreadcrumb = useMemo(() => {
    return existingAgentPolicies.length > 0
      ? (existingAgentPolicies.find((policy) => policy.id === policyId) ?? existingAgentPolicies[0])
      : { name: '', id: '' };
  }, [existingAgentPolicies, policyId]);

  const {
    steps,
    devToolsProps: { devtoolRequest, devtoolRequestDescription, showDevtoolsRequest },
    createAgentPolicyIfNeeded,
  } = usePackagePolicySteps({
    configureStep: replaceConfigurePackage || configurePackage,
    packageInfo,
    existingAgentPolicies,
    setHasAgentPolicyError,
    updatePackagePolicy,
    agentPolicies,
    setAgentPolicies,
    isLoadingData,
    packagePolicy,
    packagePolicyId,
    setNewAgentPolicyName,
  });

  return (
    <CreatePackagePolicySinglePageLayout
      {...layoutProps}
      useWidePageLayout={replaceDefineStepView?.useWidePageLayout}
      data-test-subj="editPackagePolicy"
    >
      <EuiErrorBoundary>
        {isLoadingData ? (
          <Loading />
        ) : loadingError || !packageInfo ? (
          <ErrorComponent
            title={
              <FormattedMessage
                id="xpack.fleet.editPackagePolicy.errorLoadingDataTitle"
                defaultMessage="Error loading data"
              />
            }
            error={
              loadingError ||
              i18n.translate('xpack.fleet.editPackagePolicy.errorLoadingDataMessage', {
                defaultMessage: 'There was an error loading this integration information',
              })
            }
          />
        ) : originalPackagePolicy?.onboarding_deployment_id ? (
          // Covers direct links to the edit and upgrade pages: the policy can only be changed from
          // the onboarding flow, and the server rejects changes made here.
          <>
            <Breadcrumb
              agentPolicyName={agentPolicyBreadcrumb.name}
              from={from}
              packagePolicyName={packagePolicy.name}
              pkgkey={pkgKeyFromPackageInfo(packageInfo)}
              pkgTitle={packageInfo.title}
              policyId={agentPolicyBreadcrumb.id}
            />
            <ManagedByOnboardingCallout
              onboardingDeploymentId={originalPackagePolicy.onboarding_deployment_id}
            />
          </>
        ) : (
          <>
            <Breadcrumb
              agentPolicyName={agentPolicyBreadcrumb.name}
              from={from}
              packagePolicyName={packagePolicy.name}
              pkgkey={pkgKeyFromPackageInfo(packageInfo)}
              pkgTitle={packageInfo.title}
              policyId={agentPolicyBreadcrumb.id}
            />
            {formState === 'CONFIRM' && (
              <ConfirmDeployAgentPolicyModal
                agentCount={impactedAgentCount}
                agentPolicies={agentPolicies}
                onConfirm={onSubmit}
                onCancel={() => setFormState('VALID')}
                agentPoliciesToAdd={agentPoliciesToAdd}
                agentPoliciesToRemove={agentPoliciesToRemoveName}
              />
            )}
            {packageInfo && isRootPrivilegesRequired(packageInfo) ? (
              <>
                <RootPrivilegesCallout dataStreams={rootPrivilegedDataStreams} />
                <EuiSpacer size="m" />
              </>
            ) : null}
            {incompatibleAgentVersion.status !== 'NONE' && (
              <>
                <IncompatibleAgentVersionCallout
                  incompatibility={incompatibleAgentVersion.status}
                  versionCondition={incompatibleAgentVersion.versionCondition}
                  blockedCount={incompatibleAgentVersion.blockedCount}
                  observedVersions={incompatibleAgentVersion.observedVersions}
                  minVersion={incompatibleAgentVersion.minVersion}
                  agentPolicyCount={incompatibleAgentVersion.agentPolicyCount}
                  acknowledged={acknowledgeAgentVersionIncompatibility}
                  onAcknowledgeChange={
                    canAcknowledgeAgentVersionIncompatibility
                      ? setAcknowledgeAgentVersionIncompatibility
                      : undefined
                  }
                />
                <EuiSpacer size="m" />
              </>
            )}
            {isUpgrade && upgradeDryRunData && (
              <>
                <UpgradeStatusCallout
                  dryRunData={upgradeDryRunData}
                  newSecrets={newSecrets}
                  hasAgentVersionIncompatibility={
                    incompatibleAgentVersion.status !== 'NONE' &&
                    incompatibleAgentVersion.requiresAcknowledgement
                  }
                />
                <EuiSpacer size="xxl" />
              </>
            )}
            {canUseMultipleAgentPolicies && !hasAgentlessAgentPolicy ? (
              <StepsWithLessPadding steps={steps} />
            ) : (
              replaceConfigurePackage || configurePackage
            )}
            {formState === 'LOADING' ? (
              <EuiOverlayMask headerZindexLocation="below">
                <Loading />
              </EuiOverlayMask>
            ) : null}
            {/* Extra space to accomodate the EuiBottomBar height */}
            <EuiSpacer size="xxl" />
            <EuiSpacer size="xxl" />
            <EuiBottomBar>
              <EuiFlexGroup justifyContent="spaceBetween" alignItems="center">
                <EuiFlexItem grow={false}>
                  {agentPolicies &&
                  packageInfo &&
                  (formState === 'INVALID' || hasAgentPolicyError) ? (
                    <FormattedMessage
                      id="xpack.fleet.createPackagePolicy.errorOnSaveText"
                      defaultMessage="Your integration policy has errors. Please fix them before saving."
                    />
                  ) : null}
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiFlexGroup gutterSize="s" justifyContent="flexEnd">
                    <EuiFlexItem grow={false}>
                      <EuiButtonEmpty color="text" href={cancelUrl}>
                        <FormattedMessage
                          id="xpack.fleet.editPackagePolicy.cancelButton"
                          defaultMessage="Cancel"
                        />
                      </EuiButtonEmpty>
                    </EuiFlexItem>
                    {showDevtoolsRequest ? (
                      <EuiFlexItem grow={false}>
                        <DevtoolsRequestFlyoutButton
                          isDisabled={formState !== 'VALID'}
                          btnProps={{
                            color: 'text',
                          }}
                          request={devtoolRequest}
                          description={devtoolRequestDescription}
                        />
                      </EuiFlexItem>
                    ) : null}
                    <EuiFlexItem grow={false}>
                      <EuiButtonWithTooltip
                        onClick={onSubmit}
                        isLoading={formState === 'LOADING'}
                        // Allow to save only if the package policy is upgraded or had been edited
                        isDisabled={
                          !canWriteIntegrationPolicies ||
                          formState !== 'VALID' ||
                          isIdentityFederationSaveBlocked ||
                          hasAgentPolicyError ||
                          !validationResults ||
                          // A launched stack update is a change: saving records its template.
                          (!isEdited && !isUpgrade && !hasRecordedIacTemplate) ||
                          isAgentVersionAcknowledgementMissing
                        }
                        tooltip={
                          !canWriteIntegrationPolicies
                            ? {
                                content: (
                                  <FormattedMessage
                                    id="xpack.fleet.agentPolicy.saveIntegrationTooltip"
                                    defaultMessage="To save the integration policy, you must have security enabled and have the All privilege for Integrations and Agent Policies. Contact your administrator."
                                  />
                                ),
                              }
                            : undefined
                        }
                        iconType="save"
                        color="primary"
                        fill
                        data-test-subj="saveIntegration"
                      >
                        {isUpgrade ? (
                          <FormattedMessage
                            id="xpack.fleet.editPackagePolicy.upgradeButton"
                            defaultMessage="Upgrade integration"
                          />
                        ) : (
                          <FormattedMessage
                            id="xpack.fleet.editPackagePolicy.saveButton"
                            defaultMessage="Save integration"
                          />
                        )}
                      </EuiButtonWithTooltip>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiBottomBar>
          </>
        )}
      </EuiErrorBoundary>
    </CreatePackagePolicySinglePageLayout>
  );
});

const Breadcrumb = memo<{
  agentPolicyName: string;
  from: EditPackagePolicyFrom;
  packagePolicyName: string;
  pkgkey: string;
  pkgTitle: string;
  policyId: string;
}>(({ agentPolicyName, from, packagePolicyName, pkgkey, pkgTitle, policyId }) => {
  let breadcrumb = <PoliciesBreadcrumb policyName={agentPolicyName} policyId={policyId} />;

  if (from === 'package' || from === 'package-edit') {
    breadcrumb = (
      <IntegrationsBreadcrumb pkgkey={pkgkey} pkgTitle={pkgTitle} policyName={packagePolicyName} />
    );
  } else if (from === 'upgrade-from-integrations-policy-list') {
    breadcrumb = (
      <IntegrationsUpgradeBreadcrumb
        pkgkey={pkgkey}
        pkgTitle={pkgTitle}
        policyName={packagePolicyName}
      />
    );
  } else if (from === 'upgrade-from-fleet-policy-list') {
    breadcrumb = <UpgradeBreadcrumb policyName={agentPolicyName} policyId={policyId} />;
  } else if (from === 'installed-integrations' || from === 'upgrade-from-installed-integrations') {
    breadcrumb = <InstalledIntegrationsBreadcrumb policyName={packagePolicyName} />;
  }

  return breadcrumb;
});

const IntegrationsBreadcrumb = memo<{
  pkgTitle: string;
  policyName: string;
  pkgkey: string;
}>(({ pkgTitle, policyName, pkgkey }) => {
  useIntegrationsBreadcrumbs('integration_policy_edit', { policyName, pkgTitle, pkgkey });
  return null;
});

const PoliciesBreadcrumb: React.FunctionComponent<{
  policyName: string;
  policyId: string;
}> = ({ policyName, policyId }) => {
  useBreadcrumbs('edit_integration', { policyName, policyId });
  return null;
};

const IntegrationsUpgradeBreadcrumb = memo<{
  pkgTitle: string;
  policyName: string;
  pkgkey: string;
}>(({ pkgTitle, policyName, pkgkey }) => {
  useIntegrationsBreadcrumbs('integration_policy_upgrade', { policyName, pkgTitle, pkgkey });
  return null;
});

const UpgradeBreadcrumb: React.FunctionComponent<{
  policyName: string;
  policyId: string;
}> = ({ policyName, policyId }) => {
  useBreadcrumbs('upgrade_package_policy', { policyName, policyId });
  return null;
};

const InstalledIntegrationsBreadcrumb = memo<{
  policyName: string;
}>(({ policyName }) => {
  useIntegrationsBreadcrumbs('integration_policy_edit_from_installed', { policyName });
  return null;
});
