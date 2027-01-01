/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildPath } from '@kbn/core-http-browser';
import { i18n } from '@kbn/i18n';
import type {
  WorkflowFormOfflineReason,
  WorkflowFormPublishCheck,
  WorkflowFormResponse,
} from '../../../../common/forms';

export const WORKFLOW_FORM_API_VERSION = { version: '1' } as const;

/** Under the workflow's key, so saving or toggling the workflow also refreshes the form status. */
export const workflowFormQueryKey = (workflowId: string, formId: string) =>
  ['workflows', workflowId, 'form', formId] as const;

export const workflowFormApiPath = (workflowId: string, formId: string, suffix = ''): string =>
  buildPath(`/internal/workflows/workflow/{id}/forms/{formId}${suffix}`, {
    id: workflowId,
    formId,
  });

/** Reasons the author must fix elsewhere before the form can run. */
const BLOCKING_REASONS = new Set<WorkflowFormOfflineReason>([
  'no_service_account',
  'service_accounts_disabled',
  'not_bound',
  'service_account_missing',
  'service_account_disabled',
  'service_account_not_assumable',
  'workflow_invalid',
  'workflow_private',
  'encryption_unavailable',
]);

export const isBlockingFormReason = (reason: WorkflowFormOfflineReason): boolean =>
  BLOCKING_REASONS.has(reason);

/** One sentence per reason, so an Offline badge always has an explanation. */
export const FORM_OFFLINE_REASON_TEXT: Record<WorkflowFormOfflineReason, string> = {
  no_service_account: i18n.translate('workflows.formShare.reason.noServiceAccount', {
    defaultMessage: 'Set settings.run_as to a service account, then save the workflow.',
  }),
  service_accounts_disabled: i18n.translate('workflows.formShare.reason.serviceAccountsOff', {
    defaultMessage: 'Service accounts are turned off in this deployment.',
  }),
  not_bound: i18n.translate('workflows.formShare.reason.notBound', {
    defaultMessage: 'Save the workflow to bind its service account.',
  }),
  service_account_missing: i18n.translate('workflows.formShare.reason.accountMissing', {
    defaultMessage: 'The service account does not exist. Create it, or change settings.run_as.',
  }),
  service_account_disabled: i18n.translate('workflows.formShare.reason.accountDisabled', {
    defaultMessage: 'The service account is disabled.',
  }),
  service_account_not_assumable: i18n.translate('workflows.formShare.reason.notAssumable', {
    defaultMessage: 'Kibana has no credential for the service account. Ask an administrator.',
  }),
  workflow_private: i18n.translate('workflows.formShare.reason.private', {
    defaultMessage: "A private workflow can't have a form yet. Make the workflow public.",
  }),
  workflow_invalid: i18n.translate('workflows.formShare.reason.invalid', {
    defaultMessage: 'Fix the errors in the workflow, then save it.',
  }),
  encryption_unavailable: i18n.translate('workflows.formShare.reason.encryption', {
    defaultMessage: 'An administrator must set an encryption key for saved objects.',
  }),
  workflow_disabled: i18n.translate('workflows.formShare.reason.workflowDisabled', {
    defaultMessage: 'The workflow is disabled. Enable it to accept submissions.',
  }),
  forms_disabled: i18n.translate('workflows.formShare.reason.formsDisabled', {
    defaultMessage: 'An administrator turned off all workflow forms in Advanced settings.',
  }),
  form_disabled: i18n.translate('workflows.formShare.reason.paused', {
    defaultMessage: 'The form is offline. Turning it back on keeps the same link.',
  }),
  no_access_level: i18n.translate('workflows.formShare.reason.notPublished', {
    defaultMessage: 'The form is not published, so there is no link yet.',
  }),
};

/**
 * Shown in place of a publish or unpublish control that the user may not use. Publishing decides
 * who can run the workflow, so it needs the rights to bind a service account.
 */
export const FORM_PUBLISH_PRIVILEGE_TEXT = {
  publish: i18n.translate('workflows.formShare.publishPrivilege.publish', {
    defaultMessage: 'Publishing needs a security administrator. Ask one to publish this form.',
  }),
  unpublish: i18n.translate('workflows.formShare.publishPrivilege.unpublish', {
    defaultMessage:
      'Unpublishing needs a security administrator. Ask one to unpublish this form, or turn off submissions.',
  }),
} as const;

/** The same, for a deployment without security. There, no administrator can publish. */
export const FORM_PUBLISH_SECURITY_OFF_TEXT = {
  publish: i18n.translate('workflows.formShare.publishSecurityOff.publish', {
    defaultMessage: 'Publishing needs Elasticsearch security.',
  }),
  unpublish: i18n.translate('workflows.formShare.publishSecurityOff.unpublish', {
    defaultMessage: 'Unpublishing needs Elasticsearch security.',
  }),
} as const;

/** Added to a hint that asks for a workflow save, for a user whose save the server refuses. */
export const FORM_FIX_PRIVILEGE_TEXT = i18n.translate('workflows.formShare.fixPrivilege', {
  defaultMessage: 'These changes need a security administrator.',
});

/** Reasons the author fixes with a workflow save. */
const SAVE_REASONS = new Set<WorkflowFormOfflineReason>([
  'no_service_account',
  'not_bound',
  'service_account_missing',
  'workflow_invalid',
  'workflow_private',
  'workflow_disabled',
]);

/** Why the user may not publish or unpublish, or undefined when they may. */
export const getFormPublishBlockText = ({
  canPublish,
  cannotPublishReason,
}: WorkflowFormPublishCheck): typeof FORM_PUBLISH_PRIVILEGE_TEXT | undefined => {
  if (canPublish) return undefined;
  return cannotPublishReason === 'security_disabled'
    ? FORM_PUBLISH_SECURITY_OFF_TEXT
    : FORM_PUBLISH_PRIVILEGE_TEXT;
};

/**
 * The sentence to show with the hints for `reasons`, or undefined when the user can follow them.
 * Saving a workflow that runs as a service account needs the same rights as publishing.
 */
export const getFormFixPrivilegeText = (
  { canPublish, cannotPublishReason }: WorkflowFormPublishCheck,
  reasons: readonly WorkflowFormOfflineReason[]
): string | undefined =>
  !canPublish &&
  cannotPublishReason !== 'security_disabled' &&
  reasons.some((reason) => SAVE_REASONS.has(reason))
    ? FORM_FIX_PRIVILEGE_TEXT
    : undefined;

export interface FormShareStatusView {
  label: string;
  color: 'success' | 'warning' | 'hollow';
  /** Omitted when the badge label already says the state, as with a paused form. */
  tooltip?: string;
}

/** Header labels name the form, so they stay distinct from the workflow Enabled switch. */
export const getFormShareStatusView = (
  form: WorkflowFormResponse,
  placement: 'header' | 'modal'
): FormShareStatusView => {
  if (form.status.online) {
    return {
      label:
        placement === 'header'
          ? i18n.translate('workflows.formShare.status.formLive', { defaultMessage: 'Form live' })
          : i18n.translate('workflows.formShare.status.live', { defaultMessage: 'Live' }),
      color: 'success',
      tooltip: i18n.translate('workflows.formShare.status.liveTooltip', {
        defaultMessage: 'The form is accepting submissions.',
      }),
    };
  }
  if (form.access == null) {
    return {
      label: i18n.translate('workflows.formShare.status.notPublished', {
        defaultMessage: 'Not published',
      }),
      color: 'hollow',
      tooltip: i18n.translate('workflows.formShare.status.notPublishedTooltip', {
        defaultMessage: 'Publish the form to get a link.',
      }),
    };
  }
  // Pausing is explained under the toggle, so it does not also become a hover tooltip.
  const explanation = form.status.reasons
    .filter((reason) => reason !== 'form_disabled' && reason !== 'no_access_level')
    .map((reason) => FORM_OFFLINE_REASON_TEXT[reason])
    .join(' ');
  return {
    label:
      placement === 'header'
        ? i18n.translate('workflows.formShare.status.formOffline', {
            defaultMessage: 'Form offline',
          })
        : i18n.translate('workflows.formShare.status.offline', { defaultMessage: 'Offline' }),
    color: 'warning',
    tooltip: explanation || undefined,
  };
};
