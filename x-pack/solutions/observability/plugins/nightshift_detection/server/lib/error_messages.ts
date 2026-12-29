/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const DETECTION_PLAN_MISMATCH = 'Detection case evidence plan mismatch.';
export const DETECTION_GROUNDING_FAILURE = 'Detection case access or plan verification failed.';

const RETRY_STATUS_CODE = 500;

export const getInstallWorkflowFailedMessage = ({
  workflowId,
  reason,
  statusCode,
}: {
  workflowId: string;
  reason: string;
  statusCode: number;
}) =>
  statusCode >= RETRY_STATUS_CODE
    ? i18n.translate('xpack.nightshiftDetection.installWorkflowFailedRetry', {
        defaultMessage:
          'Installing workflow [{workflowId}] failed: {reason}. Call {action} again to retry.',
        values: { workflowId, reason, action: '_enable' },
      })
    : i18n.translate('xpack.nightshiftDetection.installWorkflowFailed', {
        defaultMessage: 'Installing workflow [{workflowId}] failed: {reason}.',
        values: { workflowId, reason },
      });

export const getEnableWorkflowFailedMessage = ({
  workflowId,
  reason,
  statusCode,
}: {
  workflowId: string;
  reason: string;
  statusCode: number;
}) =>
  statusCode >= RETRY_STATUS_CODE
    ? i18n.translate('xpack.nightshiftDetection.enableWorkflowFailedRetry', {
        defaultMessage:
          'Turning on workflow [{workflowId}] failed: {reason}. Call {action} again to retry.',
        values: { workflowId, reason, action: '_enable' },
      })
    : i18n.translate('xpack.nightshiftDetection.enableWorkflowFailed', {
        defaultMessage: 'Turning on workflow [{workflowId}] failed: {reason}.',
        values: { workflowId, reason },
      });

export const getWorkflowNotBoundMessage = ({
  spaceId,
  workflowId,
  serviceAccountId,
}: {
  spaceId: string;
  workflowId: string;
  serviceAccountId: string;
}) =>
  i18n.translate('xpack.nightshiftDetection.workflowNotBound', {
    defaultMessage:
      'Setting up space [{spaceId}] did not bind [{workflowId}] to [{serviceAccountId}]. Call {action} again to retry.',
    values: { spaceId, workflowId, serviceAccountId, action: '_enable' },
  });

export const getNotDetectionAccountMessage = (serviceAccountId: string) =>
  i18n.translate('xpack.nightshiftDetection.notDetectionAccount', {
    defaultMessage:
      'Service account [{serviceAccountId}] is not the detection engine account of this space',
    values: { serviceAccountId },
  });

export const getServiceAccountsDisabledMessage = () =>
  i18n.translate('xpack.nightshiftDetection.serviceAccountsDisabled', {
    defaultMessage: 'Service accounts are disabled. Set {setting}: true.',
    values: { setting: 'xpack.security.serviceAccounts.enabled' },
  });

export const getSetupRequiresManageSecurityMessage = () =>
  i18n.translate('xpack.nightshiftDetection.setupRequiresManageSecurity', {
    defaultMessage:
      'Setting up the detection engine service account requires the {privilege} cluster privilege.',
    values: { privilege: 'manage_security' },
  });

export const getSetupInProgressMessage = (spaceId: string) =>
  i18n.translate('xpack.nightshiftDetection.setupInProgress', {
    defaultMessage:
      'Another setup of space [{spaceId}] is in progress. Call {action} again once it has finished.',
    values: { spaceId, action: '_enable' },
  });

export const getConcurrentEnableMessage = ({
  spaceId,
  currentAccountId,
  serviceAccountId,
}: {
  spaceId: string;
  currentAccountId: string | undefined;
  serviceAccountId: string;
}) =>
  i18n.translate('xpack.nightshiftDetection.concurrentEnable', {
    defaultMessage:
      'The detection engine of space [{spaceId}] is now bound to [{currentAccountId}] instead of [{serviceAccountId}], so a concurrent {action} replaced this one. Call {action} again with the account you want.',
    values: {
      spaceId,
      currentAccountId: String(currentAccountId),
      serviceAccountId,
      action: '_enable',
    },
  });

export const getSpaceNotFoundMessage = (spaceId: string) =>
  i18n.translate('xpack.nightshiftDetection.spaceNotFound', {
    defaultMessage: 'Space [{spaceId}] does not exist.',
    values: { spaceId },
  });

export const getRoleNotFoundMessage = (role: string) =>
  i18n.translate('xpack.nightshiftDetection.roleNotFound', {
    defaultMessage:
      'The role [{role}] of the detection engine service account does not exist. Create it (see the plugin README, "Setting up a space"), then call {action} again.',
    values: { role, action: '_enable' },
  });

export const getServiceAccountNotFoundMessage = ({
  serviceAccountId,
  expectedName,
}: {
  serviceAccountId: string;
  expectedName: string;
}) =>
  i18n.translate('xpack.nightshiftDetection.serviceAccountNotFound', {
    defaultMessage:
      'Service account [{serviceAccountId}] does not exist. Use the id of the [{expectedName}] account.',
    values: { serviceAccountId, expectedName },
  });

export const getServiceAccountNoCredentialMessage = ({
  serviceAccountId,
  expectedName,
}: {
  serviceAccountId: string;
  expectedName: string;
}) =>
  i18n.translate('xpack.nightshiftDetection.serviceAccountNoCredential', {
    defaultMessage:
      'Service account [{serviceAccountId}] is [{expectedName}], but Kibana holds no credential to run as it. Create the account through the Kibana service accounts API and use its id.',
    values: { serviceAccountId, expectedName },
  });

export const getServiceAccountNotUsableMessage = ({
  serviceAccountId,
  expectedName,
  name,
  enabled,
}: {
  serviceAccountId: string;
  expectedName: string;
  name: string;
  enabled: boolean;
}) =>
  enabled
    ? i18n.translate('xpack.nightshiftDetection.serviceAccountNotUsable', {
        defaultMessage:
          'Service account [{serviceAccountId}] is [{name}], not an enabled [{expectedName}] account. Use the id of the [{expectedName}] account.',
        values: { serviceAccountId, expectedName, name },
      })
    : i18n.translate('xpack.nightshiftDetection.serviceAccountDisabled', {
        defaultMessage:
          'Service account [{serviceAccountId}] is [{name}] and disabled, not an enabled [{expectedName}] account. Use the id of the [{expectedName}] account.',
        values: { serviceAccountId, expectedName, name },
      });

export const getTooManySourcesMessage = ({ total, max }: { total: number; max: number }) =>
  i18n.translate('xpack.nightshiftDetection.tooManySources', {
    defaultMessage: 'The space has {total} sources, more than the {max} the engine reads.',
    values: { total, max },
  });

export const getNotSetUpMessage = () =>
  i18n.translate('xpack.nightshiftDetection.notSetUp', {
    defaultMessage:
      'Nightshift is not set up in this space. A user with the {privilege} cluster privilege and the Nightshift manage privilege must set it up: {command} in this space.',
    values: {
      command: 'POST /internal/nightshift/detection/service_account/_enable',
      privilege: 'manage_security',
    },
  });

export const getNotSetUpServiceAccountsDisabledMessage = () =>
  i18n.translate('xpack.nightshiftDetection.notSetUpServiceAccountsDisabled', {
    defaultMessage:
      'Nightshift is not set up in this space: service accounts are disabled in this deployment. Set {setting}: true, then set the space up.',
    values: { setting: 'xpack.security.serviceAccounts.enabled' },
  });

export const getDetectionUnavailableMessage = () =>
  i18n.translate('xpack.nightshiftDetection.detectionUnavailable', {
    defaultMessage: 'Nightshift detection is not available.',
  });

export const getDetectionCaseForbiddenMessage = () =>
  i18n.translate('xpack.nightshiftDetection.detectionCaseForbidden', {
    defaultMessage: 'Building a detection case requires the {privilege} privilege in this space.',
    values: { privilege: 'Nightshift manage' },
  });

export const getInvalidCaseOriginMessage = ({ reason }: { reason: string }) =>
  i18n.translate('xpack.nightshiftDetection.invalidCaseOrigin', {
    defaultMessage:
      'The origin of a detection case must be a significant-events detection as JSON: {reason}',
    values: { reason },
  });

export const getInvalidBatchMessage = ({ reason }: { reason: string }) =>
  i18n.translate('xpack.nightshiftDetection.invalidBatch', {
    defaultMessage: 'A batch of detection cases is rejected before any model call: {reason}',
    values: { reason },
  });

export const getDetectionNotMappedMessage = ({
  detectionId,
  reason,
}: {
  detectionId: string;
  reason: string;
}) =>
  i18n.translate('xpack.nightshiftDetection.detectionNotMapped', {
    defaultMessage: 'Detection [{detectionId}] gives no signal to triage: {reason}.',
    values: { detectionId, reason },
  });

export const getWrongTriagerTypeMessage = () =>
  i18n.translate('xpack.nightshiftDetection.triagerWrongAgentType', {
    defaultMessage: 'The detection triager profile has the wrong agent type.',
  });

export const getUntrustedTriagerProfileMessage = () =>
  i18n.translate('xpack.nightshiftDetection.triagerUntrustedProfile', {
    defaultMessage:
      'Cannot bind an untrusted detection triager profile. Save any edits, delete the profile in Agent Builder, and rerun setup to reinstall it.',
  });

export const getTriagerBindingAccessMessage = () =>
  i18n.translate('xpack.nightshiftDetection.triagerBindingAccess', {
    defaultMessage:
      'Ask an Agent Builder administrator with manage_security and write access to the detection triager profile to rerun setup.',
  });

export const getTriagerBindingFailedMessage = () =>
  i18n.translate('xpack.nightshiftDetection.triagerBindingFailed', {
    defaultMessage:
      'Could not bind the detection triager. Check the Kibana server log and rerun setup.',
  });
