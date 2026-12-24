/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Why the form's service account can't run it. */
export type WorkflowFormAccountReason =
  | 'no_service_account'
  | 'service_accounts_disabled'
  | 'not_bound'
  | 'service_account_missing'
  | 'service_account_disabled'
  | 'service_account_not_assumable';

/** Why a form does not serve. The Share modal shows every reason that applies. */
export type WorkflowFormOfflineReason =
  | 'forms_disabled'
  | 'encryption_unavailable'
  | 'no_access_level'
  | 'form_disabled'
  | 'workflow_disabled'
  | 'workflow_invalid'
  | 'workflow_private'
  | WorkflowFormAccountReason;

export interface WorkflowFormStatus {
  online: boolean;
  reasons: WorkflowFormOfflineReason[];
}

/** The response of `GET` on the form API. */
export interface WorkflowFormResponse {
  workflowId: string;
  formId: string;
  access: { level: 'secret_link' } | null;
  /** The form switch. The URL stays the same while it is off. */
  enabled: boolean;
  /** The form URL, with the server base path and the space prefix. Null without an encryption key. */
  url: string | null;
  status: WorkflowFormStatus;
  /** Whether the current user may publish and unpublish. A fact about the user, not the form. */
  canPublish: boolean;
}
