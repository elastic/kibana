/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { KibanaRequest, SavedObjectsClientContract } from '@kbn/core/server';
import type { EncryptedSavedObjectsClient } from '@kbn/encrypted-saved-objects-plugin/server';
import { WorkflowsManagementOperationPrivileges } from '@kbn/workflows';
import type { WorkflowAccessOperation } from '@kbn/workflows';
import {
  getWorkflowFormSavedObjectId,
  partiallyUpdateWorkflowForm,
  WORKFLOW_FORM_SAVED_OBJECT_TYPE,
} from './form_saved_object';
import type {
  PartiallyUpdatableWorkflowFormAttributes,
  WorkflowFormAccess,
  WorkflowFormAttributes,
} from './form_saved_object';
import { computeFormSecretHash, generateFormSecret } from './form_secret';
import type { WorkflowFormRef } from './form_secret';
import type {
  AssertWorkflowAccess,
  WorkflowFormAuditLog,
  WorkflowFormDto,
  WorkflowFormKey,
  WorkflowFormOperation,
} from './types';
import { getFormOrUndefined, namespaceOf, toFormDto, toFormError } from './utils';
import { WorkflowFormNotFoundError } from './workflow_form_not_found_error';
import { WorkflowFormPrivilegesError } from './workflow_form_privileges_error';
import { WorkflowFormsUnavailableError } from './workflow_forms_unavailable_error';
import type { WorkflowFormPublishCheck } from '../../common/forms';

/**
 * The workflow ACL operation that every form operation needs. Anyone who can run the
 * workflow can serve its form, so disabling a form needs no workflow edit access.
 */
const FORM_WORKFLOW_ACCESS_OPERATION: WorkflowAccessOperation = 'execute';

/**
 * Form operations for one request, in the request's space.
 * Every method checks the caller's Kibana privileges and the workflow ACL first, so a
 * caller that skips the route checks cannot bypass them.
 */
export interface WorkflowFormsClient {
  get(key: WorkflowFormKey): Promise<WorkflowFormDto>;
  /** Decrypts the secret for the Share link. The only operation that decrypts. */
  getSecret(key: WorkflowFormKey): Promise<string>;
  /** Replaces the secret. The old link fails at once. Returns the new secret. */
  rotateSecret(key: WorkflowFormKey): Promise<string>;
  /**
   * Sets the access level. `null` removes it, which takes the form offline. Publishing decides
   * who can run the workflow, so it also needs the rights to bind a service account.
   */
  setAccess(key: WorkflowFormKey, access: WorkflowFormAccess | null): Promise<WorkflowFormDto>;
  /** Whether `setAccess` passes its publish check for the caller. A hint for the UI only. */
  canPublish(): Promise<WorkflowFormPublishCheck>;
  /** Enables or disables the form. A kill switch, so it needs no service account rights. */
  setEnabled(key: WorkflowFormKey, enabled: boolean): Promise<WorkflowFormDto>;
}

export interface WorkflowFormsClientDeps {
  request: KibanaRequest;
  spaceId: string;
  /** The caller's Kibana privileges per form operation, resolved when the client is built. */
  privileges: Readonly<Record<WorkflowFormOperation, boolean>>;
  canEncrypt: boolean;
  /** Internal client with the form type. Reads use it after the checks. */
  internalClient: SavedObjectsClientContract;
  /**
   * Request-scoped client with the form type. Writes use it, so core sets `updated_by`.
   * Its spaces extension uses the request's space and rejects a `namespace` option.
   */
  scopedClient: SavedObjectsClientContract;
  encryptedClient: EncryptedSavedObjectsClient;
  assertWorkflowAccess: AssertWorkflowAccess;
  /** Throws unless the caller can bind a service account to a workflow. */
  assertCanPublish: () => Promise<void>;
  audit: WorkflowFormAuditLog;
}

export class WorkflowFormsClientImpl implements WorkflowFormsClient {
  constructor(private readonly deps: WorkflowFormsClientDeps) {}

  async get(key: WorkflowFormKey): Promise<WorkflowFormDto> {
    const ref = this.toRef(key);
    await this.authorize(ref, 'readForm');
    const form = await getFormOrUndefined(
      this.deps.internalClient,
      ref.spaceId,
      getWorkflowFormSavedObjectId(ref)
    );
    if (!form) {
      // Without an encryption key, saving a form trigger cannot create its form.
      this.assertCanEncrypt();
      throw new WorkflowFormNotFoundError(ref.formId, ref.workflowId);
    }
    return toFormDto(form, this.deps.canEncrypt);
  }

  async getSecret(key: WorkflowFormKey): Promise<string> {
    const ref = this.toRef(key);
    const { request, audit, encryptedClient } = this.deps;
    try {
      this.assertCanEncrypt();
      await this.authorize(ref, 'readForm');
      const { attributes } =
        await encryptedClient.getDecryptedAsInternalUser<WorkflowFormAttributes>(
          WORKFLOW_FORM_SAVED_OBJECT_TYPE,
          getWorkflowFormSavedObjectId(ref),
          { namespace: namespaceOf(ref.spaceId) }
        );
      audit.logFormLinkRead(request, ref);
      return attributes.secret;
    } catch (error) {
      audit.logFormLinkRead(request, { ...ref, error });
      throw toFormError(error, ref);
    }
  }

  async rotateSecret(key: WorkflowFormKey): Promise<string> {
    const ref = this.toRef(key);
    const { request, audit, scopedClient } = this.deps;
    try {
      this.assertCanEncrypt();
      await this.authorize(ref, 'manageForm');
      const id = getWorkflowFormSavedObjectId(ref);
      const { version } = await scopedClient.get<WorkflowFormAttributes>(
        WORKFLOW_FORM_SAVED_OBJECT_TYPE,
        id
      );
      const secret = generateFormSecret();
      // Writes the secret with every AAD attribute, so ESO encrypts it with the full AAD.
      // The `version` makes a concurrent rotation fail instead of losing a secret.
      await scopedClient.update<WorkflowFormAttributes>(
        WORKFLOW_FORM_SAVED_OBJECT_TYPE,
        id,
        {
          workflowId: ref.workflowId,
          formId: ref.formId,
          secret,
          secretHash: computeFormSecretHash(ref, secret),
        },
        { version, refresh: 'wait_for' }
      );
      audit.logFormSecretRotated(request, ref);
      return secret;
    } catch (error) {
      audit.logFormSecretRotated(request, { ...ref, error });
      throw toFormError(error, ref);
    }
  }

  async setAccess(
    key: WorkflowFormKey,
    access: WorkflowFormAccess | null
  ): Promise<WorkflowFormDto> {
    const ref = this.toRef(key);
    return this.partialUpdate(
      ref,
      { access },
      (error) => this.deps.audit.logFormAccessChanged(this.deps.request, { ...ref, access, error }),
      async () => {
        await this.authorize(ref, 'manageForm');
        await this.deps.assertCanPublish();
      }
    );
  }

  async canPublish(): Promise<WorkflowFormPublishCheck> {
    try {
      // The same check as `setAccess`, so the hint cannot drift from the gate.
      await this.deps.assertCanPublish();
      return { canPublish: true };
    } catch (error) {
      // Without security the gate refuses every user, so an administrator is no help.
      if (error instanceof WorkflowFormsUnavailableError) {
        return { canPublish: false, cannotPublishReason: 'security_disabled' };
      }
      if (Boom.isBoom(error) && error.output.statusCode === 403) {
        return { canPublish: false, cannotPublishReason: 'missing_privilege' };
      }
      // Only a refusal counts. After any other error the user can still try, and the gate answers.
      return { canPublish: true };
    }
  }

  async setEnabled(key: WorkflowFormKey, enabled: boolean): Promise<WorkflowFormDto> {
    const ref = this.toRef(key);
    return this.partialUpdate(ref, { enabled }, (error) =>
      this.deps.audit.logFormEnabledChanged(this.deps.request, { ...ref, enabled, error })
    );
  }

  /**
   * Checks the caller before a form operation, in two steps:
   * 1. Kibana privileges: the role grants the operation in the client's space.
   * 2. Workflow ACL: the user can run this workflow.
   */
  private async authorize(ref: WorkflowFormRef, operation: WorkflowFormOperation): Promise<void> {
    if (!this.deps.privileges[operation]) {
      throw new WorkflowFormPrivilegesError(
        operation,
        WorkflowsManagementOperationPrivileges[operation]
      );
    }
    await this.deps.assertWorkflowAccess(
      { workflowId: ref.workflowId, spaceId: ref.spaceId },
      FORM_WORKFLOW_ACCESS_OPERATION,
      this.deps.request
    );
  }

  private async partialUpdate(
    ref: WorkflowFormRef,
    attributes: PartiallyUpdatableWorkflowFormAttributes,
    audit: (error?: unknown) => void,
    authorize: () => Promise<void> = () => this.authorize(ref, 'manageForm')
  ): Promise<WorkflowFormDto> {
    const { scopedClient, canEncrypt } = this.deps;
    try {
      await authorize();
      const id = getWorkflowFormSavedObjectId(ref);
      // Reads first, so an update cannot create a form that the lifecycle never made.
      const existing = await scopedClient.get<WorkflowFormAttributes>(
        WORKFLOW_FORM_SAVED_OBJECT_TYPE,
        id
      );
      const updated = await partiallyUpdateWorkflowForm(scopedClient, id, attributes, {
        version: existing.version,
        refresh: 'wait_for',
      });
      audit();
      return toFormDto(
        { ...existing, ...updated, attributes: { ...existing.attributes, ...attributes } },
        canEncrypt
      );
    } catch (error) {
      audit(error);
      throw toFormError(error, ref);
    }
  }

  private toRef({ workflowId, formId }: WorkflowFormKey): WorkflowFormRef {
    return { workflowId, formId, spaceId: this.deps.spaceId };
  }

  private assertCanEncrypt(): void {
    if (!this.deps.canEncrypt) {
      throw new WorkflowFormsUnavailableError();
    }
  }
}
