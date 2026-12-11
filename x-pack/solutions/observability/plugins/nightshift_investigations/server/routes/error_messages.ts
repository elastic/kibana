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

export const getSlackFiltersTooLongMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.slackFiltersTooLong', {
    defaultMessage: 'The Slack filters are too long. Remove some channels, users or apps.',
  });

export const getAlertSourceFiltersTooLongMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.routes.alertSourceFiltersTooLong', {
    defaultMessage: 'The alert source filters are too long. Remove some sources.',
  });

export const getHealthFlagOffMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.health.flagOff', {
    defaultMessage: 'Nightshift is turned off.',
  });

export const getHealthMissingPluginMessage = (plugin: string) =>
  i18n.translate('xpack.nightshiftInvestigations.health.missingPlugin', {
    defaultMessage: 'Required plugin is missing: {plugin}.',
    values: { plugin },
  });

export const getHealthServiceAccountsDisabledMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.health.serviceAccountsDisabled', {
    defaultMessage: 'Service accounts are disabled.',
  });

export const getHealthServiceAccountNotSetUpMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.health.serviceAccountNotSetUp', {
    defaultMessage: 'The Nightshift service account is not set up.',
  });

export const getHealthEntryPointNotReadyMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.health.entryPointNotReady', {
    defaultMessage: 'The investigation workflow is missing, disabled or invalid.',
  });

export const getHealthAgentMissingMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.health.agentMissing', {
    defaultMessage: 'The investigation agent is missing.',
  });

export const getHealthAutomationWorkflowMissingMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.health.automationWorkflowMissing', {
    defaultMessage: 'The automation workflow is missing.',
  });

export const getHealthAutomationWorkflowDisabledMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.health.automationWorkflowDisabled', {
    defaultMessage: 'The automation workflow is disabled.',
  });

export const getHealthAutomationDisabledMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.health.automationDisabled', {
    defaultMessage: 'The automation is disabled.',
  });

export const getHealthAutomationRunsAsAuthorMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.health.automationRunsAsAuthor', {
    defaultMessage: 'The automation still runs as its author.',
  });

export const getHealthSlackChannelNotConnectedMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.health.slackChannelNotConnected', {
    defaultMessage: 'The Slack channel is not connected.',
  });

export const getHealthModelUnresolvedMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.health.modelUnresolved', {
    defaultMessage: 'The model cannot be resolved.',
  });

export const getHealthConnectorBrokenMessage = (connectorId: string) =>
  i18n.translate('xpack.nightshiftInvestigations.health.connectorBroken', {
    defaultMessage: 'The connector {connectorId} is missing or lacks secrets.',
    values: { connectorId },
  });

export const getHealthNoMatchingRuleMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.health.noMatchingRule', {
    defaultMessage: 'No rule matches this trigger.',
  });

export const getHealthMatchingRulesFailingMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.health.matchingRulesFailing', {
    defaultMessage: 'The only matching rule is disabled or failing.',
  });

export const getHealthRuleTypeNoAutoRecoverMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.health.ruleTypeNoAutoRecover', {
    defaultMessage: 'The matching rule type does not auto-recover alerts.',
  });

export const getHealthUnverifiedMessage = () =>
  i18n.translate('xpack.nightshiftInvestigations.health.unverified', {
    defaultMessage: 'This check could not be verified.',
  });
