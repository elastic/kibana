/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, {
  memo,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiCallOut,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiMarkdownFormat,
  EuiTitle,
  EuiLoadingSpinner,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { IconType } from '@elastic/eui';
import type { ConnectorFormHiddenSection } from '@kbn/alerts-ui-shared';
import { i18n } from '@kbn/i18n';
import {
  AgentBuilderConnectorFeatureId,
  getConnectorCompatibility,
  getConnectorFeatureName,
} from '@kbn/actions-plugin/common';
import { isLLMConnectorTypeId } from '@kbn/response-ops-rule-form/src/constants';
import { connectorTypeIsDual, connectorTypeIsInboundOnly } from '@kbn/connector-specs';
import {
  DEPRECATED_LLM_CONNECTOR_CALLOUT_TITLE,
  DEPRECATED_LLM_CONNECTOR_INFO,
} from '@kbn/response-ops-rule-form/src/translations';
import { connectorTypePublishesKeys, getConnectorSetupGuide } from '@kbn/connector-specs';
import { useAccessPolicy, type AccessDraft } from '@kbn/ols-ui';
import { isConnectorTypeTestable } from '../../../lib/is_connector_type_testable';
import { SectionLoading } from '../../../components/section_loading';
import { CreateConnectorFilter } from './create_connector_filter';
import type {
  ActionConnector,
  ActionType,
  ActionTypeModel,
  ActionTypeIndex,
  ActionTypeRegistryContract,
} from '../../../../types';
import { EditConnectorTabs } from '../../../../types';
import { ActionTypeMenu } from '../action_type_menu';
import type { ResetForm } from '../connector_form';
import { ConnectorForm } from '../connector_form';
import { useConnectorCreateForm } from '../use_connector_create_form';
import { useKibana } from '../../../../common/lib/kibana';
import { ConnectorAccessSection } from '../connector_access/connector_access_section';
import { ConnectorFormTabs } from '../connector_form_tabs';
import { ConnectorContext } from '../../../context/connector_context';
import { EditConnectorFlyoutContent } from '../edit_connector_flyout';
import { FlyoutHeader } from './header';
import { FlyoutFooter } from './footer';
import { UpgradeLicenseCallOut } from './upgrade_license_callout';
import { InboundEventsSaveToGenerateCallout } from '../inbound_events_save_to_generate_callout';
import {
  readClusterInboundEventsEnabled,
  shouldRotateInboundAfterSave,
} from '../../../lib/inbound_ingress';
import { useRotateInboundIngress } from '../../../hooks/use_rotate_inbound_ingress';

export interface CreateConnectorFlyoutProps {
  actionTypeRegistry: ActionTypeRegistryContract;
  onClose: () => void;
  featureId?: string;
  onConnectorCreated?: (connector: ActionConnector) => void;
  onConnectorUpdated?: (connector: ActionConnector) => void;
  onTestConnector?: (connector: ActionConnector) => void;
  isServerless?: boolean;
  initialConnector?: Partial<Omit<ActionConnector, 'secrets'>> & { actionTypeId: string };
  icon?: IconType;
  size?: 's' | 'm' | 'l';
  /**
   * Skips the "Created '<name>'" success toast, for hosts that confirm the create with their own
   * toast from `onConnectorCreated`. Errors are still toasted.
   */
  hideSuccessToast?: boolean;
  /**
   * Sections of the connector form to hide. A hidden section keeps its form value, so the
   * connector is still created with it.
   */
  hiddenSections?: ConnectorFormHiddenSection[];
}

const managedFlyoutMenuProps = {
  title: i18n.translate('xpack.triggersActionsUI.createConnectorFlyout.managedFlyoutTitle', {
    defaultMessage: 'Create connector',
  }),
};

const CreateConnectorFlyoutComponent: React.FC<CreateConnectorFlyoutProps> = ({
  actionTypeRegistry,
  featureId,
  onClose,
  onConnectorCreated,
  onConnectorUpdated,
  onTestConnector,
  initialConnector,
  icon,
  size,
  hideSuccessToast,
  hiddenSections,
}) => {
  const services = useKibana().services;
  const connectorContext = useContext(ConnectorContext);
  const { docLinks } = services;
  const isClusterInboundEventsEnabled = readClusterInboundEventsEnabled(
    services,
    connectorContext?.services
  );
  const [allActionTypes, setAllActionTypes] = useState<ActionTypeIndex | undefined>(undefined);
  const [actionType, setActionType] = useState<ActionType | null>(null);
  const [hasActionsUpgradeableByTrial, setHasActionsUpgradeableByTrial] = useState<boolean>(false);
  const [searchValue, setSearchValue] = useState<string>('');
  const [selectedFeatureIds, setSelectedFeatureIds] = useState<string[]>(
    featureId ? [featureId] : []
  );

  // With object-level security, people can restrict a connector while creating it. The connector is
  // created with that access in one request.
  const accessPolicy = useAccessPolicy(services.http, 'action');
  const [accessDraft, setAccessDraft] = useState<AccessDraft>();
  const [selectedTab, setSelectedTab] = useState(EditConnectorTabs.Configuration);
  useEffect(() => {
    if (accessPolicy.data?.enabled) {
      setAccessDraft({
        general: { access: accessPolicy.data.default_general_access },
        entries: [],
      });
    }
  }, [accessPolicy.data]);

  const {
    actionTypeModel,
    isLoadingActionTypeModel,
    actionTypeModelError,
    refetchConnectorSpec,
    showLoadingSpinner,
    setFormState,
    defaultConnector,
    isSaving,
    isSubmitDisabled: disabled,
    showFormErrors,
    setShowFormErrors,
    preSubmitValidationErrorMessage,
    createConnectorError,
    validateAndCreateConnector,
  } = useConnectorCreateForm({
    actionTypeRegistry,
    actionTypeId: actionType?.id,
    initialConnector,
    hideSuccessToast,
    acl: accessDraft,
  });

  useEffect(() => {
    if (initialConnector && allActionTypes && !actionType) {
      const foundActionType = allActionTypes[initialConnector.actionTypeId];
      if (foundActionType) {
        setActionType(foundActionType);
      }
    }
  }, [initialConnector, allActionTypes, actionType]);

  const isUsingInitialConnector = Boolean(initialConnector);
  const hasConnectorTypeSelected = actionType != null;
  const showAccessTab = hasConnectorTypeSelected && accessPolicy.data?.enabled && !!accessDraft;
  const isAccessTabSelected = showAccessTab && selectedTab === EditConnectorTabs.Access;
  const isTestable = isConnectorTypeTestable(actionType ?? undefined);

  const groupActionTypeModel: Array<ActionTypeModel & { name: string }> =
    actionTypeModel && actionTypeModel.subtype
      ? (actionTypeModel?.subtype ?? [])
          .filter(
            (item) =>
              allActionTypes &&
              allActionTypes[item.id].enabledInConfig &&
              actionTypeRegistry.has(item.id)
          )
          .map((subtypeAction) => ({
            ...actionTypeRegistry.get(subtypeAction.id),
            name: subtypeAction.name,
          }))
      : [];

  const groupActionButtons =
    groupActionTypeModel?.length > 1
      ? groupActionTypeModel.map((gAction) => ({
          id: gAction.id,
          label: gAction.name,
          'data-test-subj': `${gAction.id}Button`,
        }))
      : [];

  const resetConnectorForm = useRef<ResetForm | undefined>();

  const setResetForm = useCallback(
    (reset: ResetForm) => {
      resetConnectorForm.current = reset;
      setShowFormErrors(false);
    },
    [setShowFormErrors]
  );

  const onChangeGroupAction = (id: string) => {
    if (allActionTypes && allActionTypes[id]) {
      setActionType(allActionTypes[id]);
      if (resetConnectorForm.current) {
        resetConnectorForm.current({
          resetValues: true,
          defaultValue: {
            actionTypeId: id,
            isDeprecated: false,
            config: {},
            secrets: {},
            ...(connectorTypeIsDual(id) ? { isInboundEventsEnabled: false } : {}),
          },
        });
      }
    }
  };

  const resetActionType = useCallback(() => {
    setSelectedTab(EditConnectorTabs.Configuration);
    setActionType(null);
  }, []);

  const [connectorToTest, setConnectorToTest] = useState<ActionConnector | null>(null);
  const [editTab, setEditTab] = useState(EditConnectorTabs.Test);
  const [isFormModified, setIsFormModified] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const { isLoading: isRotating, rotateIngress } = useRotateInboundIngress();

  const testConnector = useCallback(async () => {
    const createdConnector = await validateAndCreateConnector();

    if (!createdConnector) {
      setSelectedTab(EditConnectorTabs.Configuration);
      return;
    }

    let connectorForTest = createdConnector;
    if (shouldRotateInboundAfterSave(createdConnector, isClusterInboundEventsEnabled)) {
      try {
        const rotated = await rotateIngress(createdConnector.id);
        connectorForTest = {
          ...createdConnector,
          secrets: { ingestToken: rotated.ingestToken },
        } as ActionConnector;
      } catch {
        // Danger toast is shown by the rotate hook. Edit the connector that was created.
        if (onConnectorCreated) {
          onConnectorCreated(createdConnector);
        }
        setEditTab(EditConnectorTabs.Configuration);
        setConnectorToTest(createdConnector);
        return;
      }
    }

    if (onConnectorCreated) {
      onConnectorCreated(connectorForTest);
    }

    if (onTestConnector) {
      onTestConnector(connectorForTest);
    }

    setEditTab(EditConnectorTabs.Test);
    setConnectorToTest(connectorForTest);
  }, [
    validateAndCreateConnector,
    onConnectorCreated,
    onTestConnector,
    rotateIngress,
    isClusterInboundEventsEnabled,
  ]);

  const onSubmit = useCallback(async () => {
    const createdConnector = await validateAndCreateConnector();
    if (createdConnector) {
      if (onConnectorCreated) {
        onConnectorCreated(createdConnector);
      }

      if (shouldRotateInboundAfterSave(createdConnector, isClusterInboundEventsEnabled)) {
        let connectorForEdit = createdConnector;
        try {
          const rotated = await rotateIngress(createdConnector.id);
          connectorForEdit = {
            ...createdConnector,
            secrets: { ingestToken: rotated.ingestToken },
          } as ActionConnector;
        } catch {
          // Danger toast is shown by the rotate hook. Edit the connector that was created.
        }
        setEditTab(EditConnectorTabs.Configuration);
        setConnectorToTest(connectorForEdit);
        return;
      }

      if (connectorTypePublishesKeys(createdConnector.actionTypeId)) {
        setEditTab(EditConnectorTabs.Configuration);
        setConnectorToTest(createdConnector);
        return;
      }

      onClose();
    } else {
      // Field and API errors show on the Configuration tab.
      setSelectedTab(EditConnectorTabs.Configuration);
    }
  }, [
    validateAndCreateConnector,
    onClose,
    onConnectorCreated,
    rotateIngress,
    isClusterInboundEventsEnabled,
  ]);

  const handleSearchValueChange = useCallback((newValue: string) => {
    setSearchValue(newValue);
  }, []);

  const handleSelectedFeatureIdsChange = useCallback((ids: string[]) => {
    setSelectedFeatureIds(ids);
  }, []);

  const featureFilterOptions = useMemo(() => {
    if (!allActionTypes) {
      return [];
    }
    const uniqueFeatureIds = new Set<string>();
    for (const actionTypeItem of Object.values(allActionTypes)) {
      for (const supportedFeatureId of actionTypeItem.supportedFeatureIds ?? []) {
        uniqueFeatureIds.add(supportedFeatureId);
      }
    }
    return Array.from(uniqueFeatureIds)
      .map((id) => ({ value: id, label: getConnectorFeatureName(id) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [allActionTypes]);

  const [flyoutHeaderName, setFlyoutHeaderName] = useState<string>('Select a connector');
  useEffect(() => {
    if (actionType) {
      if (!actionType.name.toLowerCase().includes('connector')) {
        setFlyoutHeaderName(`${actionType.name} connector`);
      } else {
        setFlyoutHeaderName(actionType.name);
      }
    }
  }, [actionType]);

  const handleErrorFocus = useCallback((node: HTMLDivElement) => {
    node?.focus();
  }, []);

  const inboundSettingsContent = useMemo(() => {
    if (actionType == null) {
      return undefined;
    }
    if (isClusterInboundEventsEnabled && connectorTypeIsInboundOnly(actionType.id)) {
      return <InboundEventsSaveToGenerateCallout />;
    }
    if (connectorTypeIsDual(actionType.id) && isClusterInboundEventsEnabled) {
      return <InboundEventsSaveToGenerateCallout />;
    }
    return undefined;
  }, [actionType, isClusterInboundEventsEnabled]);

  // `initialConnector` gives the type before the action types load, so a host-preselected type
  // starts as a managed flyout and is never remounted.
  const setupGuideTypeId = actionType?.id ?? initialConnector?.actionTypeId;
  const setupGuide = setupGuideTypeId ? getConnectorSetupGuide(setupGuideTypeId) : undefined;
  const [isSetupGuideOpen, setIsSetupGuideOpen] = useState(false);
  const openSetupGuide = useCallback(() => setIsSetupGuideOpen(true), []);
  const closeSetupGuide = useCallback(() => setIsSetupGuideOpen(false), []);
  const flyoutHistoryKeyRef = useRef(Symbol('create-connector-flyout'));
  const setupGuideTitleId = useGeneratedHtmlId({ prefix: 'createConnectorSetupGuideTitle' });

  useEffect(() => {
    setIsSetupGuideOpen(false);
  }, [setupGuide]);

  const settingsTitleAction = useMemo(
    () =>
      setupGuide ? (
        <EuiButtonEmpty
          size="xs"
          iconType="documentation"
          onClick={openSetupGuide}
          data-test-subj="create-connector-flyout-setup-guide-button"
        >
          {setupGuide.buttonLabel}
        </EuiButtonEmpty>
      ) : undefined,
    [setupGuide, openSetupGuide]
  );

  const beforeCloseRef = useRef<() => void>(() => undefined);

  const handleEmbeddedConnectorUpdated = useCallback(
    (updated: ActionConnector) => {
      setConnectorToTest(updated);
      onConnectorUpdated?.(updated);
    },
    [onConnectorUpdated]
  );

  const onFlyoutClose = useCallback(() => {
    if (connectorToTest && isFormModified) {
      setShowConfirmModal(true);
      return;
    }
    beforeCloseRef.current();
    onClose();
  }, [connectorToTest, isFormModified, onClose]);

  if (connectorToTest) {
    return (
      <EuiFlyout
        onClose={onFlyoutClose}
        aria-labelledby="flyoutTitle"
        size="m"
        data-test-subj="edit-connector-flyout"
      >
        <EditConnectorFlyoutContent
          actionTypeRegistry={actionTypeRegistry}
          connector={connectorToTest}
          onClose={onClose}
          tab={editTab}
          onConnectorUpdated={handleEmbeddedConnectorUpdated}
          icon={icon}
          isFormModified={isFormModified}
          onFormModifiedChange={setIsFormModified}
          onCloseAttempt={onFlyoutClose}
          showConfirmModal={showConfirmModal}
          onConfirmModalCancel={() => setShowConfirmModal(false)}
          beforeCloseRef={beforeCloseRef}
        />
      </EuiFlyout>
    );
  }

  return (
    <>
      <EuiFlyout
        // The setup guide opens as a managed child flyout, so the main flyout must then start a
        // session. EUI closes a flyout that switches from standard to managed, so remount instead.
        key={setupGuide ? 'managed' : 'standard'}
        onClose={onClose}
        session={setupGuide ? 'start' : undefined}
        historyKey={setupGuide ? flyoutHistoryKeyRef.current : undefined}
        // EUI registers a managed flyout under its title (`flyoutMenuProps.title`, else the
        // changing `aria-label`). A new title re-registers it, and it then loses its measured
        // width, so the setup guide would open behind it instead of beside it.
        flyoutMenuProps={setupGuide ? managedFlyoutMenuProps : undefined}
        data-test-subj="create-connector-flyout"
        aria-label={i18n.translate('xpack.triggersActionsUI.createConnectorFlyout', {
          defaultMessage: '{headerName} flyout',
          values: {
            headerName: flyoutHeaderName,
          },
        })}
        size={size}
      >
        <FlyoutHeader
          icon={icon ?? actionTypeModel?.iconClass}
          actionTypeName={flyoutHeaderName}
          actionTypeMessage={actionTypeModel?.selectMessage}
          compatibility={getConnectorCompatibility(actionType?.supportedFeatureIds)}
          isExperimental={actionTypeModel?.isExperimental}
          docsUrl={actionTypeModel?.docsUrl}
          selectConnectorDocsUrl={
            featureId === AgentBuilderConnectorFeatureId
              ? docLinks.links.alerting.agentBuilderConnectors
              : undefined
          }
          tabs={
            showAccessTab ? (
              <ConnectorFormTabs
                tabs={[EditConnectorTabs.Configuration, EditConnectorTabs.Access]}
                selectedTab={selectedTab}
                setTab={setSelectedTab}
              />
            ) : undefined
          }
        />
        <EuiFlyoutBody
          banner={!actionType && hasActionsUpgradeableByTrial ? <UpgradeLicenseCallOut /> : null}
        >
          {!hasConnectorTypeSelected && (
            <>
              <CreateConnectorFilter
                searchValue={searchValue}
                onSearchValueChange={handleSearchValueChange}
                selectedFeatureIds={selectedFeatureIds}
                onSelectedFeatureIdsChange={handleSelectedFeatureIdsChange}
                featureOptions={featureFilterOptions}
                featureFilterDisabled={Boolean(featureId)}
              />
              <EuiSpacer size="m" />
            </>
          )}

          {hasConnectorTypeSelected ? (
            <>
              <div hidden={isAccessTabSelected}>
                {groupActionButtons.length > 0 && (
                  <>
                    <EuiButtonGroup
                      isFullWidth
                      buttonSize="m"
                      legend=""
                      options={groupActionButtons}
                      idSelected={actionType.id}
                      onChange={onChangeGroupAction}
                      data-test-subj="slackTypeChangeButton"
                    />
                    <EuiSpacer size="xs" />
                  </>
                )}

                {showLoadingSpinner && (
                  <EuiFlexGroup
                    direction="column"
                    justifyContent="center"
                    alignItems="center"
                    style={{ minHeight: 200 }}
                  >
                    <EuiFlexItem grow={false}>
                      <EuiLoadingSpinner size="xl" />
                    </EuiFlexItem>
                    <EuiFlexItem grow={false}>
                      {i18n.translate(
                        'xpack.triggersActionsUI.sections.actionConnectorAdd.loadingConnectorConfiguration',
                        {
                          defaultMessage: 'Loading connector configuration...',
                        }
                      )}
                    </EuiFlexItem>
                  </EuiFlexGroup>
                )}

                {actionTypeModelError && (
                  <>
                    <EuiCallOut
                      announceOnMount
                      size="s"
                      color="danger"
                      iconType="error"
                      data-test-subj="connector-spec-load-error"
                      title={i18n.translate(
                        'xpack.triggersActionsUI.sections.actionConnectorAdd.specLoadError',
                        {
                          defaultMessage: 'Failed to load connector configuration',
                        }
                      )}
                    >
                      <p>
                        {i18n.translate(
                          'xpack.triggersActionsUI.sections.actionConnectorAdd.specLoadErrorDescription',
                          {
                            defaultMessage:
                              'The connector form could not be loaded. Try again, or contact your administrator if the problem persists.',
                          }
                        )}
                      </p>
                      <EuiSpacer size="s" />
                      <EuiButton
                        color="danger"
                        data-test-subj="connector-spec-load-retry"
                        onClick={() => refetchConnectorSpec()}
                      >
                        {i18n.translate(
                          'xpack.triggersActionsUI.sections.actionConnectorAdd.specLoadErrorRetry',
                          { defaultMessage: 'Retry' }
                        )}
                      </EuiButton>
                    </EuiCallOut>
                    <EuiSpacer size="m" />
                  </>
                )}

                {isLLMConnectorTypeId(actionType.id) && (
                  <>
                    <EuiCallOut
                      announceOnMount={false}
                      size="s"
                      color="warning"
                      iconType="warning"
                      data-test-subj="deprecatedLLMConnectorCallout"
                      title={DEPRECATED_LLM_CONNECTOR_CALLOUT_TITLE}
                    >
                      {DEPRECATED_LLM_CONNECTOR_INFO}
                    </EuiCallOut>
                    <EuiSpacer size="m" />
                  </>
                )}

                {showFormErrors && (
                  <>
                    <EuiCallOut
                      tabIndex={-1}
                      announceOnMount
                      ref={handleErrorFocus}
                      size="s"
                      color="danger"
                      iconType="warning"
                      data-test-subj="connector-form-header-error-label"
                      role="alert"
                      aria-label={i18n.translate(
                        'xpack.triggersActionsUI.sections.actionConnectorAdd.connectorFormErrorDialog',
                        {
                          defaultMessage: 'Connector form error notification',
                        }
                      )}
                      title={i18n.translate(
                        'xpack.triggersActionsUI.sections.actionConnectorAdd.headerFormLabel',
                        {
                          defaultMessage: 'There are errors in the form',
                        }
                      )}
                    />
                    <EuiSpacer size="m" />
                  </>
                )}

                {createConnectorError && (
                  <>
                    <EuiCallOut
                      announceOnMount
                      size="s"
                      color="danger"
                      iconType="error"
                      data-test-subj="create-connector-api-error"
                      title={createConnectorError.title}
                    >
                      <p>{createConnectorError.message}</p>
                    </EuiCallOut>
                    <EuiSpacer size="m" />
                  </>
                )}

                {!isLoadingActionTypeModel &&
                  !showLoadingSpinner &&
                  !actionTypeModelError &&
                  actionTypeModel && (
                    <>
                      <ConnectorForm
                        actionTypeModel={actionTypeModel}
                        connector={defaultConnector}
                        isEdit={false}
                        onChange={setFormState}
                        setResetForm={setResetForm}
                        settingsContent={inboundSettingsContent}
                        settingsTitleAction={settingsTitleAction}
                        hiddenSections={hiddenSections}
                      />
                      {!!preSubmitValidationErrorMessage && (
                        <p>{preSubmitValidationErrorMessage}</p>
                      )}
                    </>
                  )}
              </div>
              {accessPolicy.data?.enabled && accessDraft ? (
                <div hidden={!isAccessTabSelected}>
                  <ConnectorAccessSection
                    policy={accessPolicy.data}
                    value={accessDraft}
                    onChange={setAccessDraft}
                    isDisabled={isSaving}
                  />
                </div>
              ) : null}
            </>
          ) : (
            <Suspense
              fallback={
                <SectionLoading>
                  {i18n.translate(
                    'xpack.triggersActionsUI.sections.actionsConnectorsList.loadingConnectorTypesDescription',
                    { defaultMessage: 'Loading connector types…' }
                  )}
                </SectionLoading>
              }
            >
              <ActionTypeMenu
                featureId={featureId}
                onActionTypeChange={setActionType}
                setHasActionsUpgradeableByTrial={setHasActionsUpgradeableByTrial}
                setAllActionTypes={setAllActionTypes}
                actionTypeRegistry={actionTypeRegistry}
                searchValue={searchValue}
                selectedFeatureIds={selectedFeatureIds}
              />
            </Suspense>
          )}
        </EuiFlyoutBody>
        <FlyoutFooter
          hasConnectorTypeSelected={hasConnectorTypeSelected}
          onBack={resetActionType}
          onCancel={onClose}
          isUsingInitialConnector={isUsingInitialConnector}
          onTestConnector={onTestConnector}
          disabled={disabled}
          isSaving={isSaving || isRotating}
          onSubmit={onSubmit}
          testConnector={testConnector}
          isTestable={isTestable}
        />
      </EuiFlyout>
      {setupGuide && isSetupGuideOpen ? (
        <EuiFlyout
          session="inherit"
          historyKey={flyoutHistoryKeyRef.current}
          size="s"
          onClose={closeSetupGuide}
          aria-labelledby={setupGuideTitleId}
          data-test-subj="create-connector-setup-guide-flyout"
        >
          <EuiFlyoutHeader hasBorder>
            <EuiTitle size="m">
              <h2 id={setupGuideTitleId}>{setupGuide.title}</h2>
            </EuiTitle>
          </EuiFlyoutHeader>
          <EuiFlyoutBody>
            <EuiMarkdownFormat textSize="s">{setupGuide.content}</EuiMarkdownFormat>
          </EuiFlyoutBody>
        </EuiFlyout>
      ) : null}
    </>
  );
};

export const CreateConnectorFlyout = memo(CreateConnectorFlyoutComponent);

// eslint-disable-next-line import/no-default-export
export { CreateConnectorFlyout as default };
