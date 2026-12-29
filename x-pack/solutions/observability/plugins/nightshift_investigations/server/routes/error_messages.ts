/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_SUPPORTED_SPACE_ID } from '@kbn/nightshift-shared';

export const getWikiNotEnabledMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.wikiNotEnabled', {
    defaultMessage: 'Wiki is not enabled',
  });

export const getMemoryNotEnabledMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.memoryNotEnabled', {
    defaultMessage: 'Semantic Memory is not enabled',
  });

export const getDecisionTreesNotEnabledMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.decisionTreesNotEnabled', {
    defaultMessage: 'Decision trees are not enabled',
  });

export const getMemoryChangedMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.memoryChanged', {
    defaultMessage: 'The memory changed while you were reviewing it. Reload and try again.',
  });

export const getWikiPageNotFoundMessage = (id: string) =>
  i18n.translate('xpack.nightshiftInvestigations.routes.wikiPageNotFound', {
    defaultMessage: 'Wiki page {id} was not found',
    values: { id },
  });

export const getMemoryPageNotFoundMessage = (id: string) =>
  i18n.translate('xpack.nightshiftInvestigations.routes.memoryPageNotFound', {
    defaultMessage: 'Semantic Memory page {id} was not found',
    values: { id },
  });

export const getDecisionTreeNotFoundMessage = (symptom: string) =>
  i18n.translate('xpack.nightshiftInvestigations.routes.decisionTreeNotFound', {
    defaultMessage: 'Decision tree {symptom} was not found',
    values: { symptom },
  });

export const getWorkflowsManagementUnavailableMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.workflowsManagementUnavailable', {
    defaultMessage: 'Workflows management is not available',
  });

export const getBackingWorkflowMissingMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.backingWorkflowMissing', {
    defaultMessage: 'The backing workflow is missing. Open the automation and use Repair.',
  });

export const getAlertLookupUnavailableMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.alertLookupUnavailable', {
    defaultMessage: 'Alert lookup is unavailable',
  });

export const getInvestigationsUnavailableMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.investigationsUnavailable', {
    defaultMessage: 'Investigations are not available',
  });

export const getInvestigationQuotaCheckUnavailableMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.investigationQuotaCheckUnavailable', {
    defaultMessage: 'The investigation quota check is unavailable',
  });

export const getServiceAccountRequiredMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.serviceAccountRequired', {
    defaultMessage:
      'Nightshift is not set up in this space. An admin with {privilege} must enable the nightshift service account.',
    values: { privilege: 'manage_security' },
  });

export const getNotRunAsInvestigatorMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.notRunAsInvestigator', {
    defaultMessage:
      'Investigations only run as the nightshift service account, through the entry point of the space.',
  });

export const getDependencyUnavailableMessage = (dependency: string) =>
  i18n.translate('xpack.nightshiftInvestigations.routes.dependencyUnavailable', {
    defaultMessage: '{dependency} is not available',
    values: { dependency },
  });

export const getUnsupportedSpaceMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.unsupportedSpace', {
    defaultMessage: 'Nightshift is only available in the "{spaceId}" space.',
    values: { spaceId: NIGHTSHIFT_SUPPORTED_SPACE_ID },
  });

export const getWorkflowsUnavailableMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.workflowsUnavailable', {
    defaultMessage: 'Workflows are not available',
  });

export const getConnectorsUnavailableMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.connectorsUnavailable', {
    defaultMessage: 'Connectors are not available',
  });

export const getOnboardingWorkflowNotInstalledMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.onboardingWorkflowNotInstalled', {
    defaultMessage: 'The onboarding workflow is not installed',
  });

export const getElasticsearchUrlUnresolvedMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.elasticsearchUrlUnresolved', {
    defaultMessage: 'The Elasticsearch URL could not be resolved',
  });

export const getLocalConnectorApiKeyFailedMessage = (reason: string) =>
  i18n.translate('xpack.nightshiftInvestigations.routes.localConnectorApiKeyFailed', {
    defaultMessage: 'Could not create the Elasticsearch API key for the local connector: {reason}',
    values: { reason },
  });

export const getOnlyScheduleRunnableMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.onlyScheduleRunnable', {
    defaultMessage:
      'Only automations with a schedule trigger and no other triggers can be run manually.',
  });

export const getSlackThreadRequiredMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.slackThreadRequired', {
    defaultMessage: 'Slack thread investigations require slack_thread.',
  });

export const getSlackThreadSubjectIdConflictMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.slackThreadSubjectIdConflict', {
    defaultMessage: 'Slack thread investigations take their subject ID from slack_thread.',
  });

export const getSlackThreadMessageRequiredMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.slackThreadMessageRequired', {
    defaultMessage: 'Slack thread investigations require a message.',
  });

export const getManualMessageRequiredMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.manualMessageRequired', {
    defaultMessage: 'Manual investigations require a message.',
  });

export const getSubjectIdRequiredMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.subjectIdRequired', {
    defaultMessage: 'Alert and significant event investigations require a subject ID.',
  });

export const getAutomationWorkflowMismatchMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.automationWorkflowMismatch', {
    defaultMessage: 'The automation does not belong to this workflow.',
  });

export const getManualRunSubjectMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.manualRunSubject', {
    defaultMessage: 'Manual automation runs require a manual question subject.',
  });

export const getNoAvailableAlertTriggerMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.noAvailableAlertTrigger', {
    defaultMessage: 'The selected alert sources have no available trigger. Select another source.',
  });

export const getSignificantEventTriggerUnavailableMessage = () =>
  i18n.translate(
    'xpack.nightshiftInvestigations.routes.significantEventTriggerUnavailableErrorMessage',
    {
      defaultMessage: 'The Significant event raised trigger is unavailable on this deployment.',
    }
  );

export const getSlackFiltersTooLongMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.slackFiltersTooLong', {
    defaultMessage: 'The Slack filters are too long. Remove some channels, users or apps.',
  });

export const getAlertSourceFiltersTooLongMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.alertSourceFiltersTooLong', {
    defaultMessage: 'The alert source filters are too long. Remove some sources.',
  });

export const getInvestigationTimedOutMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.investigationTimedOut', {
    defaultMessage: 'The investigation timed out.',
  });

export const getInvestigationCancelledMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.investigationCancelled', {
    defaultMessage: 'The investigation was cancelled.',
  });
