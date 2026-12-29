/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { WorkflowAccessOperation } from '@kbn/workflows';
import type { WorkflowFormAccess } from './form_saved_object';
import type { WorkflowFormRef } from './form_secret';
import type { WorkflowFormAccountReason } from '../../common/forms';

/** Why a form URL did not resolve. For the audit log only: the visitor always gets a plain 404. */
export type WorkflowFormMissReason =
  | 'global_space'
  | 'form_not_found'
  | 'form_offline'
  | 'secret_mismatch'
  | 'workflow_not_found'
  | 'stale_form'
  | 'workflow_disabled'
  | 'workflow_invalid'
  | 'trigger_missing'
  | 'workflow_private'
  | WorkflowFormAccountReason;

/** What callers see of a form. Never holds the secret or its hash. */
export interface WorkflowFormDto {
  workflowId: string;
  formId: string;
  access: WorkflowFormAccess | null;
  /** The form switch. A disabled form is offline while its workflow keeps running. */
  enabled: boolean;
  /**
   * True when the form itself allows serving: enabled, with an access level and an encryption
   * key. The public route also needs the workflow to be enabled, valid, and bound.
   */
  online: boolean;
  createdAt?: string;
  createdBy?: string;
  updatedAt?: string;
  updatedBy?: string;
}

/** A form in the client's space. The space comes from the request. */
export type WorkflowFormKey = Omit<WorkflowFormRef, 'spaceId'>;

/** The form operations, keyed like `WorkflowsManagementOperationPrivileges`. */
export type WorkflowFormOperation = 'readForm' | 'manageForm';

export type WorkflowFormAuditParams = WorkflowFormRef & { error?: unknown };

/** Why a form was retired. */
export type WorkflowFormRetireReason =
  | 'trigger_removed'
  | 'workflow_deleted'
  | 'workflow_moved'
  | 'workflow_revived'
  | 'stale_workflow';

/**
 * The audit events of forms. The lifecycle events take no request when a write runs without one,
 * and the actor is then the system.
 */
export interface WorkflowFormAuditLog {
  logFormCreated(request: KibanaRequest | undefined, params: WorkflowFormAuditParams): void;
  logFormRetired(
    request: KibanaRequest | undefined,
    params: WorkflowFormAuditParams & { reason: WorkflowFormRetireReason }
  ): void;
  logFormLinkRead(request: KibanaRequest, params: WorkflowFormAuditParams): void;
  logFormSecretRotated(request: KibanaRequest, params: WorkflowFormAuditParams): void;
  logFormAccessChanged(
    request: KibanaRequest | undefined,
    params: WorkflowFormAuditParams & { access: WorkflowFormAccess | null }
  ): void;
  logFormEnabledChanged(
    request: KibanaRequest,
    params: WorkflowFormAuditParams & { enabled: boolean }
  ): void;
}

/** Throws when the workflow is missing or its ACL denies the operation to the caller. */
export type AssertWorkflowAccess = (
  workflow: { workflowId: string; spaceId: string },
  operation: WorkflowAccessOperation,
  request: KibanaRequest
) => Promise<void>;
