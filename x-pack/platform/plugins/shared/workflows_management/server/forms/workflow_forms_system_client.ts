/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk, groupBy } from 'lodash';
import type {
  KibanaRequest,
  Logger,
  SavedObject,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { ALL_NAMESPACES_STRING } from '@kbn/core-saved-objects-utils-server';
import { nodeBuilder } from '@kbn/es-query';
import { getFormTriggerId, isFormTrigger } from '@kbn/workflows';
import type { WorkflowYaml } from '@kbn/workflows';
import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import {
  getWorkflowFormSavedObjectId,
  partiallyUpdateWorkflowForm,
  WORKFLOW_FORM_SAVED_OBJECT_TYPE,
} from './form_saved_object';
import type { WorkflowFormAttributes } from './form_saved_object';
import { computeFormSecretHash, generateFormSecret, isFormSecretValid } from './form_secret';
import type { WorkflowFormObjectRef, WorkflowFormRef } from './form_secret';
import type {
  WorkflowFormAuditLog,
  WorkflowFormMissReason,
  WorkflowFormRetireReason,
} from './types';
import { getFormOrUndefined, isFormOnline, namespaceOf } from './utils';
import { WorkflowFormsUnavailableError } from './workflow_forms_unavailable_error';

// A find returns at most 10,000 objects. 1,000 workflows leave room for stale forms.
const FIND_WORKFLOW_IDS_PER_REQUEST = 1_000;
const FIND_PER_PAGE = 10_000;

/** The form ids a definition asks for. Global workflows never get a form. */
const getWantedFormIds = (spaceId: string, definition: WorkflowYaml | null | undefined) =>
  spaceId === GLOBAL_WORKFLOW_SPACE_ID
    ? new Set<string>()
    : new Set((definition?.triggers ?? []).filter(isFormTrigger).map(getFormTriggerId));

export type VerifyFormSecretResult =
  | { ref: WorkflowFormRef; workflowCreatedAt: string }
  | {
      reason: Extract<
        WorkflowFormMissReason,
        'form_not_found' | 'form_offline' | 'secret_mismatch'
      >;
      /** Set once the secret matched, so the audit log names the real form. */
      ref?: WorkflowFormRef;
    };

/** Form operations that run without a user. Only workflows internals get this client. */
export interface WorkflowFormsSystemClient {
  /**
   * Makes the stored forms match the form triggers of a saved definition.
   * Creates a form for a new trigger: enabled, but offline until it gets an access level.
   * Retires the forms of removed triggers, so a trigger added back gets a new secret.
   * Skips invalid saves, so forms follow the last valid definition: a typo must not retire a
   * shared link, and the form is offline while the workflow is invalid anyway.
   */
  syncWorkflowForms(params: {
    workflowId: string;
    /** The workflow's `created_at`. Forms of an earlier workflow with the same id are retired. */
    workflowCreatedAt: string;
    spaceId: string;
    definition: WorkflowYaml | null | undefined;
    valid: boolean;
    request?: KibanaRequest;
  }): Promise<void>;
  /** Deletes the forms whose trigger the definition no longer has. Throws when a delete fails. */
  retireRemovedForms(params: {
    workflowId: string;
    spaceId: string;
    definition: WorkflowYaml | null | undefined;
    request?: KibanaRequest;
  }): Promise<void>;
  /**
   * Takes the forms of a workflow offline by clearing their access level. The secret stays, so
   * publishing again brings back the same link. Throws when an update fails.
   */
  unpublishWorkflowForms(params: {
    workflowId: string;
    spaceId: string;
    request?: KibanaRequest;
  }): Promise<void>;
  /** Deletes every form of the given workflows in the space. Throws when a delete fails. */
  retireWorkflowForms(params: {
    workflowIds: string[];
    spaceId: string;
    reason: WorkflowFormRetireReason;
    request?: KibanaRequest;
  }): Promise<void>;
  /**
   * Checks a secret from a form URL against the form it names, so a visitor without the secret
   * never reaches the workflow. Returns the form and the `created_at` of its workflow, or why it
   * failed. Never decrypts.
   */
  verifyFormSecret(form: WorkflowFormObjectRef, secret: string): Promise<VerifyFormSecretResult>;
}

export interface WorkflowFormsSystemClientDeps {
  logger: Logger;
  /** False without an encryption key. A sync that needs a new form throws, and every form is offline. */
  canEncrypt: boolean;
  /** Internal client with the form type. */
  savedObjectsClient: SavedObjectsClientContract;
  /** The internal client has no security extension, so the form lifecycle audits itself. */
  audit: Pick<WorkflowFormAuditLog, 'logFormCreated' | 'logFormRetired' | 'logFormAccessChanged'>;
}

export class WorkflowFormsSystemClientImpl implements WorkflowFormsSystemClient {
  constructor(private readonly deps: WorkflowFormsSystemClientDeps) {}

  async syncWorkflowForms({
    workflowId,
    workflowCreatedAt,
    spaceId,
    definition,
    valid,
    request,
  }: Parameters<WorkflowFormsSystemClient['syncWorkflowForms']>[0]): Promise<void> {
    if (!valid) {
      return;
    }
    const wanted = getWantedFormIds(spaceId, definition);
    // Workflow ids are unique across spaces, so a form of this workflow in another space is
    // left from a move into this space, such as a bulk overwrite, and must go.
    const existing = await this.findWorkflowForms([workflowId], ALL_NAMESPACES_STRING);

    const retireReason = ({
      attributes,
      namespaces,
    }: SavedObject<WorkflowFormAttributes>): WorkflowFormRetireReason | undefined => {
      if (namespaces?.[0] !== spaceId) return 'workflow_moved';
      if (attributes.workflowCreatedAt !== workflowCreatedAt) return 'stale_workflow';
      if (!wanted.has(attributes.formId)) return 'trigger_removed';
    };
    await this.deleteForms(
      existing.flatMap((form) => {
        const reason = retireReason(form);
        return reason ? [{ form, reason }] : [];
      }),
      request
    );

    const existingIds = new Set(
      existing.filter((form) => !retireReason(form)).map(({ attributes }) => attributes.formId)
    );
    const toCreate = [...wanted].filter((formId) => !existingIds.has(formId));
    if (toCreate.length === 0) {
      return;
    }
    if (!this.deps.canEncrypt) {
      throw new WorkflowFormsUnavailableError();
    }
    await Promise.all(
      toCreate.map((formId) =>
        this.createForm({ workflowId, spaceId, formId }, workflowCreatedAt, request)
      )
    );
  }

  async retireRemovedForms({
    workflowId,
    spaceId,
    definition,
    request,
  }: Parameters<WorkflowFormsSystemClient['retireRemovedForms']>[0]): Promise<void> {
    const wanted = getWantedFormIds(spaceId, definition);
    const forms = await this.findWorkflowForms([workflowId], spaceId);
    await this.deleteForms(
      forms
        .filter(({ attributes }) => !wanted.has(attributes.formId))
        .map((form) => ({ form, reason: 'trigger_removed' as const })),
      request
    );
  }

  async unpublishWorkflowForms({
    workflowId,
    spaceId,
    request,
  }: Parameters<WorkflowFormsSystemClient['unpublishWorkflowForms']>[0]): Promise<void> {
    const published = (await this.findWorkflowForms([workflowId], spaceId)).filter(
      ({ attributes }) => attributes.access !== null
    );
    await Promise.all(
      published.map(async ({ id, attributes: { formId } }) => {
        const ref = { workflowId, spaceId, formId };
        try {
          await partiallyUpdateWorkflowForm(
            this.deps.savedObjectsClient,
            id,
            { access: null },
            { namespace: namespaceOf(spaceId), refresh: 'wait_for' }
          );
          this.deps.audit.logFormAccessChanged(request, { ...ref, access: null });
        } catch (error) {
          this.deps.audit.logFormAccessChanged(request, { ...ref, access: null, error });
          throw error;
        }
      })
    );
  }

  async retireWorkflowForms({
    workflowIds,
    spaceId,
    reason,
    request,
  }: Parameters<WorkflowFormsSystemClient['retireWorkflowForms']>[0]): Promise<void> {
    if (workflowIds.length === 0) {
      return;
    }
    const forms = await this.findWorkflowForms(workflowIds, spaceId);
    await this.deleteForms(
      forms.map((form) => ({ form, reason })),
      request
    );
  }

  async verifyFormSecret(
    { spaceId, formObjectId }: WorkflowFormObjectRef,
    secret: string
  ): Promise<VerifyFormSecretResult> {
    const form = await getFormOrUndefined(this.deps.savedObjectsClient, spaceId, formObjectId);
    if (!form) {
      return { reason: 'form_not_found' };
    }
    const { workflowId, formId } = form.attributes;
    const ref = { spaceId, workflowId, formId };
    // The secret goes first, so the audit log tells a leaked secret from a guess on an offline form.
    if (!isFormSecretValid(ref, secret, form.attributes.secretHash)) {
      return { reason: 'secret_mismatch' };
    }
    if (!isFormOnline(form.attributes, this.deps.canEncrypt)) {
      return { reason: 'form_offline', ref };
    }
    return { ref, workflowCreatedAt: form.attributes.workflowCreatedAt };
  }

  private async createForm(
    ref: WorkflowFormRef,
    workflowCreatedAt: string,
    request: KibanaRequest | undefined
  ): Promise<void> {
    const secret = generateFormSecret();
    try {
      await this.deps.savedObjectsClient.create<WorkflowFormAttributes>(
        WORKFLOW_FORM_SAVED_OBJECT_TYPE,
        {
          workflowId: ref.workflowId,
          formId: ref.formId,
          secret,
          secretHash: computeFormSecretHash(ref, secret),
          access: null,
          enabled: true,
          workflowCreatedAt,
        },
        {
          id: getWorkflowFormSavedObjectId(ref),
          namespace: namespaceOf(ref.spaceId),
          overwrite: false,
          refresh: 'wait_for',
        }
      );
      this.deps.audit.logFormCreated(request, ref);
    } catch (error) {
      // A concurrent save already made the form, and audited it. Keep its secret.
      if (!SavedObjectsErrorHelpers.isConflictError(error)) {
        this.deps.audit.logFormCreated(request, { ...ref, error });
        throw error;
      }
    }
  }

  private async findWorkflowForms(
    workflowIds: string[],
    spaceId: string
  ): Promise<Array<SavedObject<WorkflowFormAttributes>>> {
    const forms: Array<SavedObject<WorkflowFormAttributes>> = [];
    // One form per workflow today, so a chunk always fits in one response.
    for (const ids of chunk(workflowIds, FIND_WORKFLOW_IDS_PER_REQUEST)) {
      const { saved_objects: found } =
        await this.deps.savedObjectsClient.find<WorkflowFormAttributes>({
          type: WORKFLOW_FORM_SAVED_OBJECT_TYPE,
          namespaces: [spaceId],
          perPage: FIND_PER_PAGE,
          filter: nodeBuilder.or(
            ids.map((workflowId) =>
              nodeBuilder.is(`${WORKFLOW_FORM_SAVED_OBJECT_TYPE}.attributes.workflowId`, workflowId)
            )
          ),
        });
      forms.push(...found);
    }
    return forms;
  }

  /**
   * Deletes forms in their own spaces, and audits each one. A found form always has exactly one
   * space. A form that is already gone was retired, and audited, by someone else.
   */
  private async deleteForms(
    forms: Array<{ form: SavedObject<WorkflowFormAttributes>; reason: WorkflowFormRetireReason }>,
    request: KibanaRequest | undefined
  ): Promise<void> {
    const results = await Promise.all(
      Object.entries(groupBy(forms, ({ form }) => form.namespaces?.[0])).map(
        async ([spaceId, group]) => {
          const { statuses } = await this.deps.savedObjectsClient.bulkDelete(
            group.map(({ form }) => ({ type: WORKFLOW_FORM_SAVED_OBJECT_TYPE, id: form.id })),
            { namespace: namespaceOf(spaceId), refresh: 'wait_for' }
          );
          // Statuses come back in request order.
          return statuses.map((status, index) => ({ ...status, ...group[index], spaceId }));
        }
      )
    );
    const deleted = results.flat().filter(({ error }) => error?.statusCode !== 404);
    for (const { form, reason, spaceId, success, error } of deleted) {
      const { workflowId, formId } = form.attributes;
      this.deps.audit.logFormRetired(request, {
        workflowId,
        formId,
        spaceId,
        reason,
        ...(success ? {} : { error: new Error(error?.message ?? 'unknown error') }),
      });
    }
    const failed = deleted.filter(({ success }) => !success);
    if (failed.length > 0) {
      throw new Error(
        `Failed to retire workflow forms: ${failed
          .map(({ id, error }) => `${id} (${error?.message ?? 'unknown error'})`)
          .join(', ')}`
      );
    }
  }
}
