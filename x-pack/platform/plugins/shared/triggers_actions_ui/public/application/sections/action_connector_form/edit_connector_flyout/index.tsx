/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import React, { memo, useCallback, useContext, useEffect, useRef, useMemo, useState } from 'react';
import useDebounce from 'react-use/lib/useDebounce';
import type { IconType } from '@elastic/eui';
import {
  EuiButton,
  EuiFlyout,
  EuiFlyoutBody,
  EuiConfirmModal,
  EuiCallOut,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiSpacer,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { i18n } from '@kbn/i18n';
import type { ActionTypeExecutorResult } from '@kbn/actions-plugin/common';
import { isActionTypeExecutorResult } from '@kbn/actions-plugin/common';
import type { Option } from 'fp-ts/Option';
import { none, some } from 'fp-ts/Option';
import type { ConnectorFormHiddenSection, ConnectorFormSchema } from '@kbn/alerts-ui-shared';
import { useActionTypeModel } from '@kbn/alerts-ui-shared/src/common/hooks/use_action_type_model';
import { connectorTypeIsDual } from '@kbn/connector-specs';
import { KbnInfoCallout } from '@kbn/ui-callout';
import { ReadOnlyConnectorMessage } from './read_only';
import type {
  ActionConnector,
  ActionTypeRegistryContract,
  UserConfiguredActionConnector,
} from '../../../../types';
import { EditConnectorTabs } from '../../../../types';
import type { ConnectorFormState } from '../connector_form';
import { ConnectorForm } from '../connector_form';
import { useUpdateConnector } from '../../../hooks/use_edit_connector';
import { useKibana } from '../../../../common/lib/kibana';
import { ConnectorContext } from '../../../context/connector_context';
import { hasSaveActionsCapability } from '../../../lib/capabilities';
import { getSpecConnectorTestExecutionParams } from '../../../lib/get_spec_connector_test_execution_params';
import { TestConnectorForm } from '../test_connector_form';
import { ConnectorRulesList } from '../connector_rules_list';
import { useExecuteConnector } from '../../../hooks/use_execute_connector';
import { FlyoutHeader } from './header';
import { FlyoutFooter } from './footer';
import { InboundIngressCredentials } from '../inbound_ingress_credentials';
import { InboundEventsSaveToGenerateCallout } from '../inbound_events_save_to_generate_callout';
import {
  getInboundIngestToken,
  isInboundEventsEnabledPayload,
  readClusterInboundEventsEnabled,
  isInboundIngressConnector,
} from '../../../lib/inbound_ingress';
import {
  getOutboundSubmitValues,
  isSavingWithNoDirectionOn,
  noDirectionOnMessage,
  isOutboundActionsEnabledPayload,
} from '../../../lib/outbound_actions';
import { useRotateInboundIngress } from '../../../hooks/use_rotate_inbound_ingress';
import { useConnectorSetupGuide } from '../connector_setup_guide';
import { PreSubmitValidationError } from '../pre_submit_validation_error';

export interface EditConnectorFlyoutProps {
  actionTypeRegistry: ActionTypeRegistryContract;
  connector: ActionConnector;
  onClose: () => void;
  tab?: EditConnectorTabs;
  onConnectorUpdated?: (connector: ActionConnector) => void;
  isServerless?: boolean;
  icon?: IconType;
  hideRulesTab?: boolean;
  /**
   * Sections of the connector form to hide. A hidden section keeps its form value, so the
   * connector is still saved with it.
   */
  hiddenSections?: ConnectorFormHiddenSection[];
}

interface EditConnectorFlyoutContentProps extends EditConnectorFlyoutProps {
  settingsTitleAction?: ReactNode;
  onTabChange?: (tab: EditConnectorTabs) => void;
  isFormModified: boolean;
  onFormModifiedChange: (isModified: boolean) => void;
  onCloseAttempt: () => void;
  showConfirmModal: boolean;
  onConfirmModalCancel: () => void;
  beforeCloseRef: React.MutableRefObject<() => void>;
}

const managedEditFlyoutTitle = i18n.translate(
  'xpack.triggersActionsUI.editConnectorFlyout.managedFlyoutTitle',
  {
    defaultMessage: 'Edit connector',
  }
);

/**
 * A connector created with outbound off has no saved auth type, so its auth mode is not chosen
 * yet and every auth choice stays open.
 */
const isAuthModeNotChosen = (
  connector: UserConfiguredActionConnector<Record<string, unknown>, Record<string, unknown>>
): boolean =>
  connector.isOutboundActionsEnabled === false && connector.config?.authType === undefined;

const getConnectorWithoutSecrets = (
  connector: UserConfiguredActionConnector<Record<string, unknown>, Record<string, unknown>>
) => ({
  ...connector,
  isMissingSecrets: connector.isMissingSecrets ?? false,
  secrets: {},
  authMode: isAuthModeNotChosen(connector) ? undefined : (connector.authMode ?? 'shared'),
});

interface ConnectorSpecLoadStateProps {
  showLoadingSpinner: boolean;
  actionTypeModelError: Error | null;
  onRetry: () => void;
}

/**
 * Loading spinner and load-error callout shared by the configuration and
 * test tabs while the connector spec is being fetched.
 */
const ConnectorSpecLoadState: React.FC<ConnectorSpecLoadStateProps> = ({
  showLoadingSpinner,
  actionTypeModelError,
  onRetry,
}) => (
  <>
    {showLoadingSpinner && (
      <EuiFlexGroup
        direction="column"
        justifyContent="center"
        alignItems="center"
        style={{ minHeight: 200 }}
        aria-live="polite"
      >
        <EuiFlexItem grow={false}>
          <EuiLoadingSpinner size="xl" />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          {i18n.translate(
            'xpack.triggersActionsUI.sections.editConnectorForm.loadingConnectorConfiguration',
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
              'xpack.triggersActionsUI.sections.editConnectorForm.specLoadErrorDescription',
              {
                defaultMessage:
                  'The connector form could not be loaded. Try again, or contact your administrator if the problem persists.',
              }
            )}
          </p>
          <EuiSpacer size="s" />
          <EuiButton color="danger" data-test-subj="connector-spec-load-retry" onClick={onRetry}>
            {i18n.translate(
              'xpack.triggersActionsUI.sections.editConnectorForm.specLoadErrorRetry',
              {
                defaultMessage: 'Retry',
              }
            )}
          </EuiButton>
        </EuiCallOut>
        <EuiSpacer size="m" />
      </>
    )}
  </>
);

export const EditConnectorFlyoutContent: React.FC<EditConnectorFlyoutContentProps> = ({
  actionTypeRegistry,
  connector,
  onClose,
  tab = EditConnectorTabs.Configuration,
  onConnectorUpdated,
  icon,
  hideRulesTab = false,
  hiddenSections,
  settingsTitleAction,
  onTabChange,
  isFormModified,
  onFormModifiedChange: onFormModifiedChangeProp,
  onCloseAttempt,
  showConfirmModal,
  onConfirmModalCancel,
  beforeCloseRef,
}) => {
  const confirmModalTitleId = useGeneratedHtmlId();

  const services = useKibana().services;
  const connectorContext = useContext(ConnectorContext);
  const {
    docLinks,
    http,
    uiSettings,
    application: { capabilities },
  } = services;
  const isClusterInboundEventsEnabled = readClusterInboundEventsEnabled(
    services,
    connectorContext?.services
  );

  const isCatalogEnabled =
    connectorContext?.services.isCatalogEnabled ?? services.actions?.isCatalogEnabled;

  const isMounted = useRef(false);
  const canSave = hasSaveActionsCapability(capabilities);
  const { isLoading: isUpdatingConnector, updateConnector } = useUpdateConnector();
  const { isLoading: isExecutingConnector, executeConnector } = useExecuteConnector();
  const { isLoading: isRotating, rotateIngress } = useRotateInboundIngress();
  const [showFormErrors, setShowFormErrors] = useState<boolean>(false);

  const [preSubmitValidationErrorMessage, setPreSubmitValidationErrorMessage] =
    useState<ReactNode>(null);

  const [formState, setFormState] = useState<ConnectorFormState>({
    isSubmitted: false,
    isSubmitting: false,
    isValid: undefined,
    submit: async () => ({ isValid: false, data: {} as ConnectorFormSchema }),
    preSubmitValidator: null,
  });

  const [selectedTab, setTab] = useState<EditConnectorTabs>(tab);
  /**
   * Test connector
   */

  const [testExecutionActionParams, setTestExecutionActionParams] = useState<
    Record<string, unknown>
  >({});

  const onEditAction = useCallback(
    (field: string, value: unknown) =>
      setTestExecutionActionParams((oldParams) => ({ ...oldParams, [field]: value })),
    []
  );

  const [testExecutionResult, setTestExecutionResult] =
    useState<Option<ActionTypeExecutorResult<unknown> | undefined>>(none);

  const handleSetTab = useCallback(
    (nextPage: EditConnectorTabs) => {
      if (nextPage === EditConnectorTabs.Configuration && testExecutionResult !== none) {
        setTestExecutionResult(none);
      }
      setShowFormErrors(false);
      setTab(nextPage);
      onTabChange?.(nextPage);
    },
    [testExecutionResult, setTestExecutionResult, onTabChange]
  );

  const [isEdit] = useState<boolean>(true);
  const [isSaved, setIsSaved] = useState<boolean>(false);
  // Bumped after each save so the form remounts against the saved connector.
  const [formRevision, setFormRevision] = useState(0);
  const [formConnector, setFormConnector] = useState<ActionConnector | null>(null);
  // One-time ingest token. Parents unmount the flyout from onConnectorUpdated, so notify on close.
  const [revealedInboundConnector, setRevealedInboundConnector] = useState<ActionConnector | null>(
    null
  );
  const savedConnector = formConnector ?? connector;
  const specVersion = isCatalogEnabled ? savedConnector.specVersion : undefined;
  const { preSubmitValidator, submit, isValid: isFormValid, isSubmitting } = formState;
  const hasErrors = isFormValid === false;
  const isSaving = isUpdatingConnector || isSubmitting || isExecutingConnector || isRotating;

  const {
    actionTypeModel,
    isLoading: isLoadingActionTypeModel,
    error: actionTypeModelError,
    refetch: refetchConnectorSpec,
  } = useActionTypeModel({
    actionTypeRegistry,
    actionTypeId: connector.actionTypeId,
    http,
    docLinks,
    uiSettings,
    specVersion,
  });

  const isSpecConnector = !actionTypeRegistry.has(connector.actionTypeId);
  // A connector with outbound off cannot run or test actions.
  const isTestable =
    (actionTypeModel?.isTestable ?? actionTypeRegistry.has(connector.actionTypeId)) &&
    (formConnector ?? connector).isOutboundActionsEnabled !== false;

  // The Run actions switch is hidden when the cluster has inbound events off, so an off connector
  // cannot be turned on from the form.
  const isOutboundLockedOffByCluster =
    !isClusterInboundEventsEnabled &&
    connectorTypeIsDual(connector.actionTypeId) &&
    (formConnector ?? connector).isOutboundActionsEnabled === false;

  const onIngestTokenRotated = useCallback(
    (ingestToken: string) => {
      setRevealedInboundConnector((current) => {
        const base = current ?? formConnector ?? connector;
        return { ...base, secrets: { ingestToken } } as ActionConnector;
      });
    },
    [connector, formConnector]
  );

  const inboundSettingsContent = useMemo(() => {
    const inboundConnector = revealedInboundConnector ?? formConnector ?? connector;
    if (
      isClusterInboundEventsEnabled &&
      isInboundIngressConnector(inboundConnector) &&
      !connectorTypeIsDual(inboundConnector.actionTypeId)
    ) {
      return (
        <InboundIngressCredentials
          connector={inboundConnector}
          allowRotate={canSave && !inboundConnector.isPreconfigured}
          onIngestTokenRotated={onIngestTokenRotated}
        />
      );
    }
    if (connectorTypeIsDual(inboundConnector.actionTypeId) && isClusterInboundEventsEnabled) {
      if (inboundConnector.isInboundEventsEnabled === true) {
        return (
          <InboundIngressCredentials
            connector={inboundConnector}
            allowRotate={canSave && !inboundConnector.isPreconfigured}
            onIngestTokenRotated={onIngestTokenRotated}
          />
        );
      }
      return <InboundEventsSaveToGenerateCallout />;
    }
    return undefined;
  }, [
    canSave,
    connector,
    formConnector,
    isClusterInboundEventsEnabled,
    onIngestTokenRotated,
    revealedInboundConnector,
  ]);

  // Delay the spinner so quick spec loads don't flash a loading state.
  const [showLoadingSpinner, setShowLoadingSpinner] = useState(false);
  useDebounce(() => setShowLoadingSpinner(isLoadingActionTypeModel), 300, [
    isLoadingActionTypeModel,
  ]);

  const showButtons =
    canSave &&
    actionTypeModel &&
    !connector.isPreconfigured &&
    !isLoadingActionTypeModel &&
    !actionTypeModelError;
  const disabled =
    !isFormModified ||
    hasErrors ||
    isSaving ||
    isLoadingActionTypeModel ||
    !!actionTypeModelError ||
    !actionTypeModel;

  const connectorWithoutSecrets = useMemo(
    () =>
      getConnectorWithoutSecrets(
        (formConnector ?? connector) as UserConfiguredActionConnector<
          Record<string, unknown>,
          Record<string, unknown>
        >
      ),
    [connector, formConnector]
  );

  const resolvedTestExecutionActionParams = useMemo(
    () =>
      getSpecConnectorTestExecutionParams(testExecutionActionParams, {
        isSpec: isSpecConnector,
        isTestable,
      }),
    [isSpecConnector, isTestable, testExecutionActionParams]
  );

  const onExecutionAction = useCallback(async () => {
    try {
      const res = await executeConnector({
        connectorId: connector.id,
        params: resolvedTestExecutionActionParams,
      });

      setTestExecutionResult(some(res));
    } catch (error) {
      const result: ActionTypeExecutorResult<unknown> = isActionTypeExecutorResult(error)
        ? error
        : {
            actionId: connector.id,
            status: 'error',
            message: error.message,
          };
      setTestExecutionResult(some(result));
    }
  }, [connector.id, executeConnector, resolvedTestExecutionActionParams]);

  const onFormModifiedChange = useCallback(
    (formModified: boolean) => {
      if (formModified) {
        setIsSaved(false);
      }
      onFormModifiedChangeProp(formModified);
      setTestExecutionResult(none);
    },
    [onFormModifiedChangeProp]
  );

  const onClickSave = useCallback(async () => {
    setPreSubmitValidationErrorMessage(null);
    setShowFormErrors(false);

    const { isValid, data } = await submit();
    if (!isMounted.current) {
      // User has closed the flyout meanwhile submitting the form
      return;
    }

    if (isValid) {
      if (preSubmitValidator) {
        const validatorRes = await preSubmitValidator();

        if (validatorRes) {
          setPreSubmitValidationErrorMessage(validatorRes.message);
          return;
        }
      }

      /**
       * At this point the form is valid
       * and there are no pre submit error messages.
       */
      const {
        name,
        config,
        secrets,
        isInboundEventsEnabled,
        isOutboundActionsEnabled: isOutboundEnabled,
      } = data;
      const savedConnectorForSubmit = formConnector ?? connector;
      if (
        isSavingWithNoDirectionOn({
          actionTypeId: connector.actionTypeId,
          isInboundEventsEnabled,
          isOutboundActionsEnabled: isOutboundEnabled,
          isClusterInboundEventsEnabled,
          wasOffInBothDirections:
            savedConnectorForSubmit.isInboundEventsEnabled !== true &&
            savedConnectorForSubmit.isOutboundActionsEnabled === false,
        })
      ) {
        setPreSubmitValidationErrorMessage(noDirectionOnMessage);
        return;
      }
      const validConnector = {
        id: connector.id,
        name: name ?? '',
        ...getOutboundSubmitValues({
          isOutboundActionsEnabled: isOutboundEnabled,
          formConfig: config,
          formSecrets: secrets,
          savedConfig:
            'config' in savedConnectorForSubmit ? savedConnectorForSubmit.config : undefined,
        }),
        ...(specVersion !== undefined ? { specVersion } : {}),
        ...isInboundEventsEnabledPayload(
          connector.actionTypeId,
          isInboundEventsEnabled,
          isClusterInboundEventsEnabled
        ),
        ...isOutboundActionsEnabledPayload(
          connector.actionTypeId,
          isOutboundEnabled,
          isClusterInboundEventsEnabled
        ),
      };

      const updatedConnector = await updateConnector(validConnector);

      if (updatedConnector) {
        /**
         * ConnectorFormSchema has been saved.
         * Set the from to clean state.
         */
        const heldConnector = revealedInboundConnector;
        const previousEnabled =
          (heldConnector ?? formConnector ?? connector).isInboundEventsEnabled === true;
        const enablingNow =
          connectorTypeIsDual(connector.actionTypeId) &&
          isInboundEventsEnabled === true &&
          !previousEnabled;

        let nextConnector = updatedConnector;
        if (enablingNow) {
          try {
            const rotated = await rotateIngress(updatedConnector.id);
            nextConnector = {
              ...updatedConnector,
              secrets: { ingestToken: rotated.ingestToken },
            } as ActionConnector;
          } catch {
            // Danger toast is shown by the rotate hook. Inbound is on; user can rotate.
          }
          setRevealedInboundConnector(nextConnector);
        } else if (heldConnector) {
          const ingestToken =
            nextConnector.isInboundEventsEnabled === true
              ? getInboundIngestToken(heldConnector)
              : undefined;
          setRevealedInboundConnector(
            ingestToken
              ? ({ ...nextConnector, secrets: { ingestToken } } as ActionConnector)
              : nextConnector
          );
        } else if (onConnectorUpdated) {
          const ingestToken =
            nextConnector.isInboundEventsEnabled === true
              ? getInboundIngestToken(connector)
              : undefined;
          const published = ingestToken
            ? ({ ...nextConnector, secrets: { ingestToken } } as ActionConnector)
            : nextConnector;
          if (ingestToken) {
            setRevealedInboundConnector(published);
          }
          onConnectorUpdated(published);
        }
        setFormConnector(nextConnector);
        setFormRevision((revision) => revision + 1);
        onFormModifiedChange(false);
        setIsSaved(true);
      }

      return updatedConnector;
    } else {
      setShowFormErrors(true);
    }
  }, [
    submit,
    preSubmitValidator,
    connector,
    isClusterInboundEventsEnabled,
    specVersion,
    updateConnector,
    onFormModifiedChange,
    revealedInboundConnector,
    formConnector,
    onConnectorUpdated,
    rotateIngress,
  ]);

  const notifyRevealedInboundConnector = useCallback(() => {
    if (revealedInboundConnector && onConnectorUpdated) {
      onConnectorUpdated(revealedInboundConnector);
    }
  }, [onConnectorUpdated, revealedInboundConnector]);

  const handleDiscardAndClose = useCallback(() => {
    notifyRevealedInboundConnector();
    onClose();
  }, [notifyRevealedInboundConnector, onClose]);

  useEffect(() => {
    beforeCloseRef.current = notifyRevealedInboundConnector;
    return () => {
      beforeCloseRef.current = () => undefined;
    };
  }, [beforeCloseRef, notifyRevealedInboundConnector]);

  useEffect(() => {
    isMounted.current = true;

    return () => {
      isMounted.current = false;
    };
  }, []);

  const renderConfigurationTab = useCallback(() => {
    if (!connector.isPreconfigured && !connector.isSystemAction) {
      return (
        <>
          {isEdit && (
            <>
              {showFormErrors && (
                <>
                  <EuiCallOut
                    announceOnMount
                    size="s"
                    color="danger"
                    iconType="warning"
                    data-test-subj="connector-form-header-error-label"
                    title={i18n.translate(
                      'xpack.triggersActionsUI.sections.editConnectorForm.headerFormLabel',
                      {
                        defaultMessage: 'There are errors in the form',
                      }
                    )}
                  />
                  <EuiSpacer size="m" />
                </>
              )}
              {isOutboundLockedOffByCluster && (
                <>
                  <KbnInfoCallout
                    announceOnMount
                    size="s"
                    data-test-subj="outbound-actions-off-cluster-callout"
                    title={i18n.translate(
                      'xpack.triggersActionsUI.sections.editConnectorForm.outboundActionsOffClusterTitle',
                      { defaultMessage: 'Actions are off for this connector' }
                    )}
                    text={i18n.translate(
                      'xpack.triggersActionsUI.sections.editConnectorForm.outboundActionsOffClusterDescription',
                      {
                        defaultMessage:
                          'Rules, workflows and agents cannot run actions with this connector. Actions cannot be turned on while inbound events are disabled in the Kibana config.',
                      }
                    )}
                  />
                  <EuiSpacer size="m" />
                </>
              )}
              <ConnectorSpecLoadState
                showLoadingSpinner={showLoadingSpinner}
                actionTypeModelError={actionTypeModelError}
                onRetry={refetchConnectorSpec}
              />

              {actionTypeModel && !isLoadingActionTypeModel && !actionTypeModelError && (
                <>
                  <ConnectorForm
                    key={formRevision}
                    actionTypeModel={actionTypeModel}
                    connector={connectorWithoutSecrets}
                    isEdit={isEdit}
                    onChange={setFormState}
                    onFormModifiedChange={onFormModifiedChange}
                    settingsContent={inboundSettingsContent}
                    settingsTitleAction={settingsTitleAction}
                    hiddenSections={hiddenSections}
                  />
                  <PreSubmitValidationError message={preSubmitValidationErrorMessage} />
                </>
              )}
            </>
          )}
        </>
      );
    }

    return (
      <ReadOnlyConnectorMessage
        href={docLinks.links.alerting.preconfiguredConnectors}
        extraComponent={actionTypeModel?.actionReadOnlyExtraComponent}
        connectorId={connector.id}
        connectorName={connector.name}
      />
    );
  }, [
    connector,
    connectorWithoutSecrets,
    docLinks.links.alerting.preconfiguredConnectors,
    actionTypeModel,
    actionTypeModelError,
    isEdit,
    isLoadingActionTypeModel,
    showLoadingSpinner,
    showFormErrors,
    onFormModifiedChange,
    preSubmitValidationErrorMessage,
    refetchConnectorSpec,
    inboundSettingsContent,
    settingsTitleAction,
    hiddenSections,
    formRevision,
    isOutboundLockedOffByCluster,
  ]);

  const renderTestTab = useCallback(() => {
    return (
      <>
        <ConnectorSpecLoadState
          showLoadingSpinner={showLoadingSpinner}
          actionTypeModelError={actionTypeModelError}
          onRetry={refetchConnectorSpec}
        />

        {actionTypeModel && !isLoadingActionTypeModel && !actionTypeModelError && (
          <TestConnectorForm
            connector={connectorWithoutSecrets}
            executeEnabled={!isFormModified}
            actionParams={resolvedTestExecutionActionParams}
            onEditAction={onEditAction}
            onExecutionAction={onExecutionAction}
            isExecutingAction={isExecutingConnector}
            executionResult={testExecutionResult}
            actionTypeModel={actionTypeModel}
            hideActionParamsStep={isSpecConnector}
          />
        )}
      </>
    );
  }, [
    connectorWithoutSecrets,
    isFormModified,
    resolvedTestExecutionActionParams,
    onEditAction,
    onExecutionAction,
    isExecutingConnector,
    testExecutionResult,
    actionTypeModel,
    isLoadingActionTypeModel,
    actionTypeModelError,
    showLoadingSpinner,
    refetchConnectorSpec,
    isSpecConnector,
  ]);

  const renderConnectorRulesList = useCallback(() => {
    return <ConnectorRulesList connector={connector} />;
  }, [connector]);

  // This specific logic can be removed once inference connectors are no longer experimental. Tracked here https://github.com/elastic/kibana/issues/244985
  const isExperimental: boolean | undefined = useMemo(() => {
    if (
      connector &&
      'config' in connector &&
      connector.config?.inferenceId === '.rainbow-sprinkles-elastic'
    ) {
      return false;
    }
    return actionTypeModel?.isExperimental;
  }, [actionTypeModel, connector]);

  return (
    <>
      <FlyoutHeader
        isPreconfigured={savedConnector.isPreconfigured}
        connectorName={savedConnector.name}
        connectorTypeDesc={
          actionTypeModel?.selectMessagePreconfigured || actionTypeModel?.selectMessage || ''
        }
        setTab={handleSetTab}
        selectedTab={selectedTab}
        icon={icon ?? actionTypeModel?.iconClass}
        isExperimental={isExperimental}
        subFeature={actionTypeModel?.subFeature}
        isTestable={isTestable}
        hideRulesTab={hideRulesTab}
        docsUrl={actionTypeModel?.docsUrl}
      />
      <EuiFlyoutBody>
        {selectedTab === EditConnectorTabs.Configuration && renderConfigurationTab()}
        {selectedTab === EditConnectorTabs.Test && renderTestTab()}
        {selectedTab === EditConnectorTabs.Rules && renderConnectorRulesList()}
      </EuiFlyoutBody>
      <FlyoutFooter
        onClose={onCloseAttempt}
        isSaving={isSaving}
        isSaved={isSaved}
        disabled={disabled}
        showButtons={showButtons}
        onClickSave={onClickSave}
      />
      {showConfirmModal && (
        <EuiConfirmModal
          aria-labelledby={confirmModalTitleId}
          titleProps={{ id: confirmModalTitleId }}
          buttonColor="danger"
          data-test-subj="closeConnectorEditConfirm"
          title={i18n.translate(
            'xpack.triggersActionsUI.sections.confirmConnectorEditClose.title',
            {
              defaultMessage: 'Discard unsaved changes to connector?',
            }
          )}
          onCancel={() => {
            onConfirmModalCancel();
          }}
          onConfirm={handleDiscardAndClose}
          cancelButtonText={i18n.translate(
            'xpack.triggersActionsUI.sections.confirmConnectorEditClose.cancelButtonLabel',
            {
              defaultMessage: 'Cancel',
            }
          )}
          confirmButtonText={i18n.translate(
            'xpack.triggersActionsUI.sections.confirmConnectorEditClose.discardButtonLabel',
            {
              defaultMessage: 'Discard Changes',
            }
          )}
        >
          <FormattedMessage
            id="xpack.triggersActionsUI.sections.confirmConnectorEditClose.confirmConnectorCloseMessage"
            defaultMessage="You can't recover unsaved changes."
          />
        </EuiConfirmModal>
      )}
    </>
  );
};

const EditConnectorFlyoutComponent: React.FC<EditConnectorFlyoutProps> = ({
  actionTypeRegistry,
  connector,
  onClose,
  tab = EditConnectorTabs.Configuration,
  onConnectorUpdated,
  icon,
  hideRulesTab = false,
  hiddenSections,
}) => {
  const [isFormModified, setIsFormModified] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const beforeCloseRef = useRef<() => void>(() => undefined);

  const {
    hasSetupGuide,
    closeSetupGuide,
    managedFlyoutProps,
    settingsTitleAction,
    setupGuideFlyout,
  } = useConnectorSetupGuide({
    actionTypeId: connector.actionTypeId,
    enabled: !connector.isPreconfigured && !connector.isSystemAction,
    buttonTestSubj: 'edit-connector-flyout-setup-guide-button',
    flyoutTestSubj: 'edit-connector-setup-guide-flyout',
    managedFlyoutTitle: managedEditFlyoutTitle,
  });

  const handleTabChange = useCallback(
    (nextTab: EditConnectorTabs) => {
      if (nextTab !== EditConnectorTabs.Configuration) {
        closeSetupGuide();
      }
    },
    [closeSetupGuide]
  );

  const onFlyoutClose = useCallback(() => {
    if (isFormModified) {
      setShowConfirmModal(true);
      return;
    }
    beforeCloseRef.current();
    onClose();
  }, [isFormModified, onClose]);

  return (
    <>
      <EuiFlyout
        // The setup guide opens as a managed child flyout, so the main flyout must then start a
        // session. EUI closes a flyout that switches from standard to managed, so remount instead.
        key={hasSetupGuide ? 'managed' : 'standard'}
        onClose={onFlyoutClose}
        {...managedFlyoutProps}
        aria-labelledby="flyoutActionEditTitle"
        size="m"
        data-test-subj="edit-connector-flyout"
      >
        <EditConnectorFlyoutContent
          actionTypeRegistry={actionTypeRegistry}
          connector={connector}
          onClose={onClose}
          tab={tab}
          onConnectorUpdated={onConnectorUpdated}
          icon={icon}
          hideRulesTab={hideRulesTab}
          hiddenSections={hiddenSections}
          settingsTitleAction={settingsTitleAction}
          onTabChange={handleTabChange}
          isFormModified={isFormModified}
          onFormModifiedChange={setIsFormModified}
          onCloseAttempt={onFlyoutClose}
          showConfirmModal={showConfirmModal}
          onConfirmModalCancel={() => setShowConfirmModal(false)}
          beforeCloseRef={beforeCloseRef}
        />
      </EuiFlyout>
      {setupGuideFlyout}
    </>
  );
};

export const EditConnectorFlyout = memo(EditConnectorFlyoutComponent);

// eslint-disable-next-line import/no-default-export
export { EditConnectorFlyout as default };
