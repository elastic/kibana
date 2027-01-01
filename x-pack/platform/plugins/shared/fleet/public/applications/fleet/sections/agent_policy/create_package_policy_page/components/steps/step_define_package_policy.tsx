/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useState, useMemo, useEffect } from 'react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import {
  EuiFormRow,
  EuiFieldText,
  EuiButtonEmpty,
  EuiText,
  EuiComboBox,
  EuiDescribedFormGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiSpacer,
  EuiSelect,
  type EuiComboBoxOptionOption,
  EuiIconTip,
  EuiSwitch,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';

import styled from 'styled-components';

import { NamespaceComboBox } from '../../../../../../../components/namespace_combo_box';
import { CloudConnectorSetup } from '../../../../../../../components/cloud_connector';

import { PackagePolicyCustomFields } from '../../../../../components/custom_fields';
import type {
  PackageInfo,
  NewPackagePolicy,
  RegistryVarsEntry,
  AgentPolicy,
  CloudProvider,
} from '../../../../../types';

import { Loading } from '../../../../../components';
import {
  useGetEpmDatastreams,
  useGetIlmPoliciesQuery,
  useStartServices,
  useVarGroupCloudConnector,
} from '../../../../../hooks';

import { isAdvancedVar, shouldShowVar, isVarRequiredByVarGroup } from '../../services';
import type { PackagePolicyValidationResults } from '../../services';

import { OTEL_COLLECTOR_INPUT_TYPE } from '../../../../../../../../common/constants/epm';

import {
  ColumnarIndexModeSetting,
  PackagePolicyConditionField,
  PackagePolicyInputVarField,
  VarGroupSelector,
} from './components';
import { useOutputs, type PackagePolicyVarGroupsState } from './components/hooks';
import type { AwsIdentityFederationSetupProps } from '../../../../../../../components/cloud_connector/aws_connect_setup/aws_identity_federation_setup';

import { PackagePolicyAwsIdentityFederationSetup } from './components/package_policy_aws_identity_federation_setup';
import { PackagePolicyOutputSelect } from './components/package_policy_output_select';
import { useNamespaceCustomization } from './use_namespace_customization';

// on smaller screens, fields should be displayed in one column
const FormGroupResponsiveFields = styled(EuiDescribedFormGroup)`
  @media (max-width: 767px) {
    [class*='euiFlexGroup-responsive'] {
      align-items: flex-start;
    }
  }
`;

export const StepDefinePackagePolicy: React.FunctionComponent<{
  namespacePlaceholder?: string;
  packageInfo: PackageInfo;
  packagePolicy: NewPackagePolicy;
  updatePackagePolicy: (fields: Partial<NewPackagePolicy>) => void;
  validationResults: PackagePolicyValidationResults | undefined;
  submitAttempted: boolean;
  isEditPage?: boolean;
  noAdvancedToggle?: boolean;
  isAgentlessSelected?: boolean;
  agentPolicies?: AgentPolicy[];
  onNamespaceCustomizationEnabledChange?: (enabled: boolean, isInit?: boolean) => void;
  onIlmPolicyChange?: (ilmPolicy: string | undefined, isInit?: boolean) => void;
  packagePolicyId?: string;
  deploymentSelector?: React.ReactNode;
  packageVarGroups: PackagePolicyVarGroupsState;
  identityFederation?: {
    provider: CloudProvider;
    onReadyChange: (isReady: boolean) => void;
    onIacTemplateRecorded?: AwsIdentityFederationSetupProps['onIacTemplateRecorded'];
    onCallbackWaitingChange?: AwsIdentityFederationSetupProps['onCallbackWaitingChange'];
    /** True while a launched stack is being created or updated; locks the credential choice. */
    isCallbackWaiting?: boolean;
    /** True when no input is enabled: Save is blocked and a callout says why. */
    hasNoEnabledInputs?: boolean;
    newIdentityLaunch?: AwsIdentityFederationSetupProps['newIdentityLaunch'];
    onNewIdentityLaunchChange?: AwsIdentityFederationSetupProps['onNewIdentityLaunchChange'];
    /** Edit page: Save is not held on the check for this selection, so a failed check is a notice. */
    isIacUpdateOptional?: boolean;
    newIdentityDraft?: AwsIdentityFederationSetupProps['newIdentityDraft'];
    onNewIdentityDraftChange?: AwsIdentityFederationSetupProps['onNewIdentityDraftChange'];
  };
  /** The columnar index mode picked on this page; `undefined` until the switch is used. */
  logsdbColumnar?: boolean;
  /**
   * Shows the columnar index mode switch in the advanced options. The page applies the choice
   * when it saves.
   */
  onLogsdbColumnarChange?: (enabled: boolean) => void;
}> = memo(
  ({
    namespacePlaceholder,
    packageInfo,
    packagePolicy,
    updatePackagePolicy,
    validationResults,
    submitAttempted,
    noAdvancedToggle = false,
    isEditPage = false,
    isAgentlessSelected = false,
    agentPolicies,
    onNamespaceCustomizationEnabledChange,
    onIlmPolicyChange,
    packagePolicyId,
    deploymentSelector,
    packageVarGroups,
    identityFederation,
    logsdbColumnar,
    onLogsdbColumnarChange,
  }) => {
    const { docLinks, cloud } = useStartServices();
    const varGroups = packageInfo.var_groups;

    const isAgentless =
      (isEditPage || isAgentlessSelected) && Boolean(packagePolicy.supports_agentless);
    const allInputsAreOtel =
      packagePolicy.inputs.length > 0 &&
      packagePolicy.inputs.every((i) => i.type === OTEL_COLLECTOR_INPUT_TYPE);

    // Form show/hide states
    const [isShowingAdvanced, setIsShowingAdvanced] = useState<boolean>(noAdvancedToggle);

    const {
      selections: varGroupSelections,
      handleSelectionChange: handleVarGroupSelectionChange,
      effectiveHideInVarGroupOptions,
    } = packageVarGroups;

    const {
      isSelected: isCloudConnectorSelected,
      cloudProvider,
      accountType,
      iacTemplateUrl,
      cloudConnectorVars,
      handleCloudConnectorUpdate,
    } = useVarGroupCloudConnector({
      varGroups,
      varGroupSelections,
      packagePolicy,
      updatePackagePolicy,
    });

    // Package-level vars, filtered by var_group visibility
    // and hiding deprecated vars on new installations
    const { requiredVars, advancedVars } = useMemo(() => {
      const _requiredVars: RegistryVarsEntry[] = [];
      const _advancedVars: RegistryVarsEntry[] = [];

      if (packageInfo.vars) {
        packageInfo.vars.forEach((varDef) => {
          if (cloudConnectorVars.has(varDef.name) || (!isEditPage && !!varDef.deprecated)) {
            return;
          }

          // Check if var should be shown based on var_group selections
          if (
            varGroups &&
            varGroups.length > 0 &&
            !shouldShowVar(varDef.name, varGroups, varGroupSelections)
          ) {
            return; // Skip this var, it's hidden by var_group selection
          }

          if (isAdvancedVar(varDef, varGroups, varGroupSelections)) {
            _advancedVars.push(varDef);
          } else {
            _requiredVars.push(varDef);
          }
        });
      }

      return { requiredVars: _requiredVars, advancedVars: _advancedVars };
    }, [packageInfo.vars, varGroups, varGroupSelections, cloudConnectorVars, isEditPage]);

    // Outputs
    const {
      isLoading: isOutputsLoading,
      canUseOutputPerIntegration,
      allowedOutputs,
      inheritedOutputName,
    } = useOutputs(packagePolicy, packageInfo.name, agentPolicies);

    const { data: epmDatastreamsRes } = useGetEpmDatastreams();

    const datastreamsOptions = useMemo<Array<EuiComboBoxOptionOption<string>>>(
      () =>
        epmDatastreamsRes?.items?.map((item) => ({
          label: item.name,
          value: item.name,
        })) ?? [],
      [epmDatastreamsRes]
    );

    const selectedDatastreamOptions = useMemo<EuiComboBoxOptionOption[]>(
      () =>
        packagePolicy?.additional_datastreams_permissions?.map((item) => ({
          label: item,
          value: item,
        })) ?? [],
      [packagePolicy?.additional_datastreams_permissions]
    );

    // Reset output if switching to agentless and the current
    // selected output is not allowed
    useEffect(() => {
      if (packagePolicy.supports_agentless && packagePolicy.output_id) {
        const currentOutput = allowedOutputs.find((o) => o.id === packagePolicy.output_id);
        if (!currentOutput) {
          updatePackagePolicy({
            output_id: null,
          });
        }
      }
    }, [
      packagePolicy.supports_agentless,
      packagePolicy.output_id,
      allowedOutputs,
      updatePackagePolicy,
    ]);

    const advancedOptionsTitleId = useGeneratedHtmlId();

    // True only if the package policy itself is managed (e.g. Synthetics-created policies).
    // Controls the read-only callout, readonly name/description fields, and hidden advanced toggle.
    const isManaged = packagePolicy.is_managed;

    // Output is also disabled when any parent agent policy is managed (e.g. Elastic Cloud Agent Policy).
    const isOutputDisabled = isManaged || agentPolicies?.some((p) => p.is_managed) === true;

    const {
      showToggle: showNamespaceCustomizationToggle,
      currentNamespace,
      isPrefixAllowed: isNamespacePrefixAllowed,
      isToggleDisabled: isNamespaceCustomizationInputDisabled,
      namespaceCustomizationEnabled,
      showOptInImpactWarning,
      showOptOutImpactWarning,
      otherPoliciesCount,
      handleToggleChange: handleNamespaceCustomizationToggleChange,
    } = useNamespaceCustomization({
      packageInfo,
      namespace: packagePolicy.namespace,
      onEnabledChange: onNamespaceCustomizationEnabledChange,
      isManaged: !!isManaged,
      packagePolicyId,
    });

    // ILM policy picker — only relevant when namespace customization is available and not serverless
    const isServerless = !!cloud?.isServerlessEnabled;
    const showIlmPicker = showNamespaceCustomizationToggle && !isServerless;
    const { data: ilmPoliciesData, isLoading: isIlmPoliciesLoading } = useGetIlmPoliciesQuery({
      enabled: showIlmPicker,
    });

    const [selectedIlmPolicy, setSelectedIlmPolicy] = useState<string | undefined>(undefined);
    // Track the namespace for which we last initialized selectedIlmPolicy to detect namespace changes
    const [initializedForNamespace, setInitializedForNamespace] = useState<string | undefined>(
      undefined
    );

    useEffect(() => {
      if (!packagePolicy.namespace || !packageInfo) return;
      const ns = packagePolicy.namespace.trim();
      if (initializedForNamespace === ns) return;
      const savedIlmPolicy =
        'installationInfo' in packageInfo
          ? packageInfo.installationInfo?.namespace_customization_settings?.[ns]?.ilm_policy
          : undefined;
      setSelectedIlmPolicy(savedIlmPolicy);
      onIlmPolicyChange?.(savedIlmPolicy, true);
      setInitializedForNamespace(ns);
    }, [packagePolicy.namespace, packageInfo, initializedForNamespace, onIlmPolicyChange]);

    return validationResults ? (
      <>
        {isManaged && (
          <>
            <KbnInfoCallout
              announceOnMount
              title={
                <FormattedMessage
                  id="xpack.fleet.createPackagePolicy.stepConfigure.managedReadonly"
                  defaultMessage="This is a managed package policy. You cannot modify it here."
                />
              }
            />
            <EuiSpacer size="m" />
          </>
        )}
        <FormGroupResponsiveFields
          fullWidth
          title={
            <h3>
              <FormattedMessage
                id="xpack.fleet.createPackagePolicy.stepConfigure.integrationSettingsSectionTitle"
                defaultMessage="Integration settings"
              />
            </h3>
          }
          description={
            <FormattedMessage
              id="xpack.fleet.createPackagePolicy.stepConfigure.integrationSettingsSectionDescription"
              defaultMessage="Choose a name and description to help identify how this integration will be used."
            />
          }
        >
          <EuiFlexGroup direction="column" gutterSize="m">
            {/* Name */}
            <EuiFlexItem>
              <EuiFormRow
                fullWidth
                isInvalid={!!validationResults.name}
                error={validationResults.name}
                label={
                  <FormattedMessage
                    id="xpack.fleet.createPackagePolicy.stepConfigure.packagePolicyNameInputLabel"
                    defaultMessage="Integration name"
                  />
                }
              >
                <EuiFieldText
                  isInvalid={!!validationResults.name}
                  fullWidth
                  readOnly={isManaged}
                  value={packagePolicy.name}
                  onChange={(e) =>
                    updatePackagePolicy({
                      name: e.target.value,
                    })
                  }
                  data-test-subj="packagePolicyNameInput"
                />
              </EuiFormRow>
            </EuiFlexItem>

            {/* Description */}
            <EuiFlexItem>
              <EuiFormRow
                fullWidth
                label={
                  <FormattedMessage
                    id="xpack.fleet.createPackagePolicy.stepConfigure.packagePolicyDescriptionInputLabel"
                    defaultMessage="Description"
                  />
                }
                labelAppend={
                  <EuiText size="xs" color="subdued">
                    <FormattedMessage
                      id="xpack.fleet.createPackagePolicy.stepConfigure.inputVarFieldOptionalLabel"
                      defaultMessage="Optional"
                    />
                  </EuiText>
                }
                isInvalid={!!validationResults.description}
                error={validationResults.description}
              >
                <EuiFieldText
                  isInvalid={!!validationResults.description}
                  fullWidth
                  readOnly={isManaged}
                  value={packagePolicy.description}
                  onChange={(e) =>
                    updatePackagePolicy({
                      description: e.target.value,
                    })
                  }
                  data-test-subj="packagePolicyDescriptionInput"
                />
              </EuiFormRow>
            </EuiFlexItem>

            {/* Required vars — only shown here when no varGroups; otherwise rendered after VarGroupSelectors */}
            {!varGroups?.length &&
              requiredVars.map((varDef) => {
                const { name: varName, type: varType } = varDef;
                if (!packagePolicy.vars || !packagePolicy.vars[varName]) return null;
                const value = packagePolicy.vars[varName].value;
                const requiredByVarGroup = isVarRequiredByVarGroup(
                  varName,
                  varGroups,
                  varGroupSelections
                );

                return (
                  <EuiFlexItem key={varName}>
                    <PackagePolicyInputVarField
                      varDef={varDef}
                      value={value}
                      onChange={(newValue: any) => {
                        updatePackagePolicy({
                          vars: {
                            ...packagePolicy.vars,
                            [varName]: {
                              type: varType,
                              value: newValue,
                            },
                          },
                        });
                      }}
                      errors={validationResults?.vars?.[varName] ?? []}
                      forceShowErrors={submitAttempted}
                      isEditPage={isEditPage}
                      isRequiredByVarGroup={requiredByVarGroup}
                    />
                  </EuiFlexItem>
                );
              })}

            {/* Advanced options toggle */}
            {!noAdvancedToggle && !isManaged && (
              <EuiFlexItem>
                <EuiFlexGroup justifyContent="spaceBetween" alignItems="center">
                  <EuiFlexItem grow={false}>
                    <EuiButtonEmpty
                      size="xs"
                      iconType={isShowingAdvanced ? 'chevronSingleDown' : 'chevronSingleRight'}
                      onClick={() => setIsShowingAdvanced(!isShowingAdvanced)}
                      flush="left"
                      aria-expanded={isShowingAdvanced}
                    >
                      <span id={advancedOptionsTitleId}>
                        <FormattedMessage
                          id="xpack.fleet.createPackagePolicy.stepConfigure.advancedOptionsToggleLinkText"
                          defaultMessage="Advanced options"
                        />
                      </span>
                    </EuiButtonEmpty>
                  </EuiFlexItem>
                  {!isShowingAdvanced && !!validationResults.namespace ? (
                    <EuiFlexItem grow={false}>
                      <EuiText color="danger" size="s">
                        <FormattedMessage
                          id="xpack.fleet.createPackagePolicy.stepConfigure.errorCountText"
                          defaultMessage="{count, plural, one {# error} other {# errors}}"
                          values={{ count: 1 }}
                        />
                      </EuiText>
                    </EuiFlexItem>
                  ) : null}
                </EuiFlexGroup>
              </EuiFlexItem>
            )}

            {/* Advanced options content */}
            {isShowingAdvanced ? (
              <EuiFlexItem>
                <EuiFlexGroup
                  direction="column"
                  gutterSize="m"
                  role="group"
                  aria-labelledby={advancedOptionsTitleId}
                >
                  {/* Namespace  */}
                  <EuiFlexItem>
                    <NamespaceComboBox
                      namespace={packagePolicy.namespace || ''}
                      placeholder={namespacePlaceholder}
                      isEditPage={isEditPage}
                      packageType={packageInfo.type}
                      validationError={validationResults.namespace}
                      docLinks={docLinks}
                      onNamespaceChange={(newNamespace: string) => {
                        updatePackagePolicy({
                          namespace: newNamespace,
                        });
                      }}
                      data-test-subj="packagePolicyNamespaceInput"
                    />
                  </EuiFlexItem>

                  {showNamespaceCustomizationToggle && (
                    <EuiFlexItem>
                      <EuiToolTip
                        position="top"
                        content={
                          !currentNamespace
                            ? i18n.translate(
                                'xpack.fleet.createPackagePolicy.namespaceCustomization.disabledMissingNamespace',
                                {
                                  defaultMessage:
                                    'Enter a namespace to enable namespace index templates.',
                                }
                              )
                            : !isNamespacePrefixAllowed
                              ? i18n.translate(
                                  'xpack.fleet.createPackagePolicy.namespaceCustomization.disabledPrefix',
                                  {
                                    defaultMessage:
                                      'This namespace does not match an allowed prefix for this space, so namespace index templates cannot be enabled.',
                                  }
                                )
                              : isManaged
                                ? i18n.translate(
                                    'xpack.fleet.createPackagePolicy.namespaceCustomization.disabledManaged',
                                    {
                                      defaultMessage:
                                        'Namespace index templates cannot be enabled on a managed integration policy.',
                                    }
                                  )
                                : undefined
                        }
                      >
                        <EuiSwitch
                          data-test-subj="packagePolicyNamespaceCustomizationToggle"
                          label={i18n.translate(
                            'xpack.fleet.createPackagePolicy.namespaceCustomization.label',
                            { defaultMessage: 'Use dedicated index templates for this namespace' }
                          )}
                          checked={namespaceCustomizationEnabled}
                          disabled={isNamespaceCustomizationInputDisabled}
                          onChange={(e) => {
                            handleNamespaceCustomizationToggleChange(e.target.checked);
                            if (!e.target.checked) {
                              setSelectedIlmPolicy(undefined);
                              onIlmPolicyChange?.(undefined);
                            }
                          }}
                        />
                      </EuiToolTip>
                      <EuiSpacer size="xs" />
                      <EuiText size="xs" color="subdued">
                        <FormattedMessage
                          id="xpack.fleet.createPackagePolicy.namespaceCustomization.helpText"
                          defaultMessage="Enables independent settings and mappings for this namespace's data streams. {learnMoreLink}"
                          values={{
                            learnMoreLink: (
                              <EuiLink
                                href={docLinks.links.fleet.datastreams}
                                external={true}
                                target="_blank"
                              >
                                <FormattedMessage
                                  id="xpack.fleet.createPackagePolicy.namespaceCustomization.learnMoreLink"
                                  defaultMessage="Learn more"
                                />
                              </EuiLink>
                            ),
                          }}
                        />
                      </EuiText>
                      {showOptInImpactWarning && (
                        <>
                          <EuiSpacer size="s" />
                          <KbnWarningCallout
                            announceOnMount
                            size="s"
                            data-test-subj="packagePolicyNamespaceCustomizationOptInImpactWarning"
                            title={i18n.translate(
                              'xpack.fleet.createPackagePolicy.namespaceCustomization.optInImpactTitle',
                              {
                                defaultMessage:
                                  'Enabling namespace index templates will affect {count, plural, one {# other policy} other {# other policies}}',
                                values: { count: otherPoliciesCount },
                              }
                            )}
                            text={
                              <FormattedMessage
                                id="xpack.fleet.createPackagePolicy.namespaceCustomization.optInImpactDescription"
                                defaultMessage="Namespace index templates are shared across all {packageTitle} integration policies targeting namespace {namespace}. Enabling them here will apply them to all of them."
                                values={{
                                  packageTitle: packageInfo.title,
                                  namespace: <strong>{currentNamespace}</strong>,
                                }}
                              />
                            }
                          />
                        </>
                      )}
                      {showOptOutImpactWarning && (
                        <>
                          <EuiSpacer size="s" />
                          <KbnWarningCallout
                            announceOnMount
                            size="s"
                            data-test-subj="packagePolicyNamespaceCustomizationOptOutImpactWarning"
                            title={i18n.translate(
                              'xpack.fleet.createPackagePolicy.namespaceCustomization.optOutImpactTitle',
                              {
                                defaultMessage:
                                  'Disabling namespace index templates will affect {count, plural, one {# other policy} other {# other policies}}',
                                values: { count: otherPoliciesCount },
                              }
                            )}
                            text={
                              <FormattedMessage
                                id="xpack.fleet.createPackagePolicy.namespaceCustomization.optOutImpactDescription"
                                defaultMessage="Namespace index templates are shared across all {packageTitle} integration policies targeting namespace {namespace}. Disabling them here will remove them from all of them."
                                values={{
                                  packageTitle: packageInfo.title,
                                  namespace: <strong>{currentNamespace}</strong>,
                                }}
                              />
                            }
                          />
                        </>
                      )}
                    </EuiFlexItem>
                  )}

                  {/* Output */}
                  {canUseOutputPerIntegration && (
                    <EuiFlexItem>
                      <PackagePolicyOutputSelect
                        outputId={packagePolicy.output_id}
                        onChange={(outputId) => updatePackagePolicy({ output_id: outputId })}
                        allowedOutputs={allowedOutputs}
                        inheritedOutputName={inheritedOutputName}
                        isLoading={isOutputsLoading}
                        isDisabled={isOutputDisabled}
                      />
                    </EuiFlexItem>
                  )}

                  {/* Data retention settings / ILM policy picker */}
                  <EuiFlexItem>
                    <EuiFormRow
                      label={
                        <>
                          <FormattedMessage
                            id="xpack.fleet.createPackagePolicy.stepConfigure.packagePolicyDataRetentionLabel"
                            defaultMessage="Data retention settings"
                          />
                          {showIlmPicker && !namespaceCustomizationEnabled && (
                            <>
                              {' '}
                              <EuiIconTip
                                type="question"
                                color="subdued"
                                content={
                                  <FormattedMessage
                                    id="xpack.fleet.createPackagePolicy.ilmPolicy.disabledNotOptedIn"
                                    defaultMessage="Enable namespace index templates for this namespace to assign an ILM policy."
                                  />
                                }
                              />
                            </>
                          )}
                          {showIlmPicker &&
                            namespaceCustomizationEnabled &&
                            ilmPoliciesData?.has_manage_ilm === false && (
                              <>
                                {' '}
                                <EuiIconTip
                                  type="question"
                                  color="subdued"
                                  content={
                                    <FormattedMessage
                                      id="xpack.fleet.createPackagePolicy.ilmPolicy.disabledNoPrivilege"
                                      defaultMessage="You need the manage_ilm cluster privilege to assign an ILM policy."
                                    />
                                  }
                                />
                              </>
                            )}
                        </>
                      }
                      helpText={
                        showIlmPicker ? (
                          <FormattedMessage
                            id="xpack.fleet.createPackagePolicy.stepConfigure.packagePolicyIlmPolicyText"
                            defaultMessage="Select an ILM policy to apply to all data streams for this namespace. {learnMore}"
                            values={{
                              learnMore: (
                                <EuiLink href={docLinks.links.fleet.datastreamsILM} target="_blank">
                                  {i18n.translate(
                                    'xpack.fleet.createPackagePolicy.stepConfigure.packagePolicyDataRetentionLearnMoreLink',
                                    { defaultMessage: 'Learn more' }
                                  )}
                                </EuiLink>
                              ),
                            }}
                          />
                        ) : (
                          <FormattedMessage
                            id="xpack.fleet.createPackagePolicy.stepConfigure.packagePolicyDataRetentionText"
                            defaultMessage="By default all logs and metrics data are stored on the hot tier. {learnMore} about changing the data retention policy for this integration."
                            values={{
                              learnMore: (
                                <EuiLink href={docLinks.links.fleet.datastreamsILM} target="_blank">
                                  {i18n.translate(
                                    'xpack.fleet.createPackagePolicy.stepConfigure.packagePolicyDataRetentionLearnMoreLink',
                                    { defaultMessage: 'Learn more' }
                                  )}
                                </EuiLink>
                              ),
                            }}
                          />
                        )
                      }
                    >
                      {showIlmPicker ? (
                        <EuiSelect
                          data-test-subj="packagePolicyIlmPolicySelect"
                          isLoading={isIlmPoliciesLoading}
                          disabled={
                            !namespaceCustomizationEnabled ||
                            !ilmPoliciesData?.has_manage_ilm ||
                            isManaged === true
                          }
                          options={[
                            {
                              value: '',
                              text: i18n.translate(
                                'xpack.fleet.createPackagePolicy.ilmPolicy.noneOption',
                                { defaultMessage: 'None (use default)' }
                              ),
                            },
                            // Keep the currently assigned policy selectable even if it's since
                            // been deleted in ES or excluded from the fetched list, so the
                            // control doesn't silently fall back to the first option.
                            ...(selectedIlmPolicy &&
                            !ilmPoliciesData?.items?.includes(selectedIlmPolicy)
                              ? [{ value: selectedIlmPolicy, text: selectedIlmPolicy }]
                              : []),
                            ...(ilmPoliciesData?.items ?? []).map((policyName) => ({
                              value: policyName,
                              text: policyName,
                            })),
                          ]}
                          value={selectedIlmPolicy ?? ''}
                          onChange={(e) => {
                            const val = e.target.value || undefined;
                            setSelectedIlmPolicy(val);
                            onIlmPolicyChange?.(val);
                          }}
                        />
                      ) : (
                        <div />
                      )}
                    </EuiFormRow>
                  </EuiFlexItem>
                  {onLogsdbColumnarChange && (
                    <ColumnarIndexModeSetting
                      packageInfo={packageInfo}
                      logsdbColumnar={logsdbColumnar}
                      onLogsdbColumnarChange={onLogsdbColumnarChange}
                    />
                  )}
                  <EuiFlexItem>
                    <EuiFormRow
                      isInvalid={validationResults?.additional_datastreams_permissions !== null}
                      error={validationResults?.additional_datastreams_permissions ?? []}
                      label={
                        <FormattedMessage
                          id="xpack.fleet.createPackagePolicy.stepConfigure.additionalPermissionsLabel"
                          defaultMessage="Add a reroute processor permission {tooltip}"
                          values={{
                            tooltip: (
                              <EuiIconTip
                                content={
                                  <FormattedMessage
                                    id="xpack.fleet.createPackagePolicy.stepConfigure.additionalPermissionsToolTip"
                                    defaultMessage="Use the reroute processor to redirect data flows to another target index or data stream."
                                  />
                                }
                                position="right"
                              />
                            ),
                          }}
                        />
                      }
                    >
                      <EuiComboBox
                        isInvalid={validationResults?.additional_datastreams_permissions !== null}
                        selectedOptions={selectedDatastreamOptions}
                        options={datastreamsOptions}
                        onChange={(val) => {
                          updatePackagePolicy({
                            additional_datastreams_permissions: val.map((v) => v.label),
                          });
                        }}
                        onCreateOption={(option) => {
                          const additionalPermissions =
                            packagePolicy.additional_datastreams_permissions ?? [];

                          updatePackagePolicy({
                            additional_datastreams_permissions: [...additionalPermissions, option],
                          });
                        }}
                        placeholder={i18n.translate(
                          'xpack.fleet.createPackagePolicy.stepConfigure.additionalPermissionsPlaceholder',
                          {
                            defaultMessage: 'Add a permission',
                          }
                        )}
                      />
                    </EuiFormRow>
                  </EuiFlexItem>
                  {/* Advanced vars */}
                  {advancedVars.map((varDef) => {
                    const { name: varName, type: varType } = varDef;
                    if (!packagePolicy.vars || !packagePolicy.vars[varName]) return null;
                    const value = packagePolicy.vars![varName].value;
                    const requiredByVarGroup = isVarRequiredByVarGroup(
                      varName,
                      varGroups,
                      varGroupSelections
                    );
                    return (
                      <EuiFlexItem key={varName}>
                        <PackagePolicyInputVarField
                          varDef={varDef}
                          value={value}
                          onChange={(newValue: any) => {
                            updatePackagePolicy({
                              vars: {
                                ...packagePolicy.vars,
                                [varName]: {
                                  type: varType,
                                  value: newValue,
                                },
                              },
                            });
                          }}
                          errors={validationResults?.vars?.[varName] ?? []}
                          forceShowErrors={submitAttempted}
                          isEditPage={isEditPage}
                          isRequiredByVarGroup={requiredByVarGroup}
                        />
                      </EuiFlexItem>
                    );
                  })}
                  {/* Integration-level condition — hidden for agentless and all-otelcol */}
                  {!isAgentless && !allInputsAreOtel && (
                    <EuiFlexItem>
                      <PackagePolicyConditionField
                        value={packagePolicy.condition ?? ''}
                        onChange={(v) => updatePackagePolicy({ condition: v })}
                        isInvalid={submitAttempted && Boolean(validationResults?.condition)}
                        errors={validationResults?.condition ?? null}
                      />
                    </EuiFlexItem>
                  )}
                  {/* Custom fields — agentless only */}
                  {isAgentlessSelected && (
                    <EuiFlexItem>
                      <PackagePolicyCustomFields
                        packagePolicy={packagePolicy}
                        updatePackagePolicy={updatePackagePolicy}
                      />
                    </EuiFlexItem>
                  )}
                </EuiFlexGroup>
              </EuiFlexItem>
            ) : null}
          </EuiFlexGroup>
        </FormGroupResponsiveFields>

        {deploymentSelector}

        {varGroups && varGroups.length > 0 && (
          <EuiFlexGroup direction="column" gutterSize="m">
            {/* Var Group Selectors — each in its own FormGroupResponsiveFields to align with Integration settings and Deployment options.
                Required vars, cloud connector, and credential fields are included inside the last group's right column. */}
            {varGroups.map((varGroup, index) => {
              const isLastGroup = index === varGroups.length - 1;
              return (
                <EuiFlexItem key={varGroup.name}>
                  <FormGroupResponsiveFields
                    fullWidth
                    title={<h3>{varGroup.title}</h3>}
                    description={varGroup.description ?? ''}
                  >
                    <EuiFlexGroup direction="column" gutterSize="m">
                      <EuiFlexItem>
                        <VarGroupSelector
                          varGroup={varGroup}
                          selectedOptionName={varGroupSelections[varGroup.name]}
                          onSelectionChange={handleVarGroupSelectionChange}
                          isAgentlessEnabled={isAgentlessSelected}
                          disabled={
                            (isEditPage && isCloudConnectorSelected) ||
                            !!identityFederation?.isCallbackWaiting
                          }
                          hideTitle={true}
                          hideInVarGroupOptions={effectiveHideInVarGroupOptions}
                        />
                      </EuiFlexItem>

                      {/* Cloud connector and required credential vars follow in the same right column */}
                      {isLastGroup && isCloudConnectorSelected && cloudProvider && (
                        <EuiFlexItem>
                          {cloudProvider === 'aws' &&
                            identityFederation?.provider === cloudProvider &&
                            identityFederation.hasNoEnabledInputs && (
                              <>
                                <KbnWarningCallout
                                  data-test-subj="identityFederationNoInputsCallout"
                                  size="s"
                                  title={i18n.translate(
                                    'xpack.fleet.createPackagePolicy.stepDefine.identityFederationNoInputsTitle',
                                    { defaultMessage: 'No inputs are enabled' }
                                  )}
                                  // On edit, saving with every input off pauses collection; on
                                  // create there is nothing for a new identity to grant.
                                  text={
                                    isEditPage
                                      ? i18n.translate(
                                          'xpack.fleet.createPackagePolicy.stepDefine.identityFederationNoInputsPausedText',
                                          {
                                            defaultMessage:
                                              'Saving pauses collection. This identity keeps its permissions until its CloudFormation stack is updated or removed.',
                                          }
                                        )
                                      : i18n.translate(
                                          'xpack.fleet.createPackagePolicy.stepDefine.identityFederationNoInputsText',
                                          {
                                            defaultMessage:
                                              'Turn on at least one input to save. To stop collecting with this identity, remove its CloudFormation stack instead.',
                                          }
                                        )
                                  }
                                />
                                <EuiSpacer size="m" />
                              </>
                            )}
                          {cloudProvider === 'aws' &&
                          identityFederation?.provider === cloudProvider ? (
                            <PackagePolicyAwsIdentityFederationSetup
                              packageInfo={packageInfo}
                              packagePolicy={packagePolicy}
                              updatePolicy={handleCloudConnectorUpdate}
                              accountType={accountType}
                              cloud={cloud}
                              iacTemplateUrl={iacTemplateUrl}
                              onReadyChange={identityFederation.onReadyChange}
                              onIacTemplateRecorded={identityFederation.onIacTemplateRecorded}
                              isEditPage={isEditPage}
                              onCallbackWaitingChange={identityFederation.onCallbackWaitingChange}
                              newIdentityLaunch={identityFederation.newIdentityLaunch}
                              onNewIdentityLaunchChange={
                                identityFederation.onNewIdentityLaunchChange
                              }
                              isIacUpdateOptional={identityFederation.isIacUpdateOptional}
                              newIdentityDraft={identityFederation.newIdentityDraft}
                              onNewIdentityDraftChange={identityFederation.onNewIdentityDraftChange}
                            />
                          ) : (
                            <CloudConnectorSetup
                              newPolicy={packagePolicy}
                              packageInfo={packageInfo}
                              updatePolicy={handleCloudConnectorUpdate}
                              isEditPage={isEditPage}
                              hasInvalidRequiredVars={submitAttempted && !!validationResults?.vars}
                              cloud={cloud}
                              cloudProvider={cloudProvider}
                              templateName={packageInfo.name}
                              iacTemplateUrl={iacTemplateUrl}
                              accountType={accountType}
                            />
                          )}
                        </EuiFlexItem>
                      )}

                      {isLastGroup &&
                        requiredVars.map((varDef) => {
                          const { name: varName, type: varType } = varDef;
                          if (!packagePolicy.vars || !packagePolicy.vars[varName]) return null;
                          const value = packagePolicy.vars[varName].value;
                          const requiredByVarGroup = isVarRequiredByVarGroup(
                            varName,
                            varGroups,
                            varGroupSelections
                          );

                          return (
                            <EuiFlexItem key={varName}>
                              <PackagePolicyInputVarField
                                varDef={varDef}
                                value={value}
                                onChange={(newValue: any) => {
                                  updatePackagePolicy({
                                    vars: {
                                      ...packagePolicy.vars,
                                      [varName]: {
                                        type: varType,
                                        value: newValue,
                                      },
                                    },
                                  });
                                }}
                                errors={validationResults?.vars?.[varName] ?? []}
                                forceShowErrors={submitAttempted}
                                isEditPage={isEditPage}
                                isRequiredByVarGroup={requiredByVarGroup}
                              />
                            </EuiFlexItem>
                          );
                        })}
                    </EuiFlexGroup>
                  </FormGroupResponsiveFields>
                </EuiFlexItem>
              );
            })}
          </EuiFlexGroup>
        )}
      </>
    ) : (
      <Loading />
    );
  }
);
