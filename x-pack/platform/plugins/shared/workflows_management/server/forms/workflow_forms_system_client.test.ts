/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { WorkflowYaml } from '@kbn/workflows';
import {
  createFakeStore,
  createFormAuditMock,
  FORM_SECRET,
  formDefinition,
  getStoredForm,
  noFormDefinition,
  OTHER_FORM_SECRET,
  formRef as ref,
  verifyForm,
  WORKFLOW_CREATED_AT,
} from './fake_form_store.mock';
import { getWorkflowFormSavedObjectId } from './form_saved_object';
import { computeFormSecretHash } from './form_secret';
import { WorkflowFormsSystemClientImpl } from './workflow_forms_system_client';
import { WorkflowFormsUnavailableError } from './workflow_forms_unavailable_error';

const setup = ({ canEncrypt = true } = {}) => {
  const store = createFakeStore();
  const savedObjectsClient = store.createClient();
  const logger = loggingSystemMock.createLogger();
  const audit = createFormAuditMock();
  const client = new WorkflowFormsSystemClientImpl({
    logger,
    canEncrypt,
    savedObjectsClient,
    audit,
  });
  const sync = (
    definition: WorkflowYaml | null,
    overrides: Partial<typeof ref> & { workflowCreatedAt?: string; request?: KibanaRequest } = {}
  ) =>
    client.syncWorkflowForms({
      workflowId: overrides.workflowId ?? ref.workflowId,
      workflowCreatedAt: overrides.workflowCreatedAt ?? WORKFLOW_CREATED_AT,
      spaceId: overrides.spaceId ?? ref.spaceId,
      definition,
      valid: true,
      request: overrides.request,
    });
  const storedForm = (formRef = ref) => getStoredForm(store, formRef);
  /** Puts a form online with a known secret, the way the request client would. */
  const putOnline = (secret: string) => {
    const form = storedForm();
    if (!form) throw new Error('no form');
    form.attributes = {
      ...form.attributes,
      secret,
      secretHash: computeFormSecretHash(ref, secret),
      access: { level: 'secret_link' },
      enabled: true,
    };
  };
  return { client, store, savedObjectsClient, logger, audit, sync, storedForm, putOnline };
};

describe('WorkflowFormsSystemClient', () => {
  describe('syncWorkflowForms', () => {
    it('creates an offline form without an access level on the first save with a form trigger', async () => {
      const { storedForm, sync } = setup();

      await sync(formDefinition());

      expect(storedForm()?.attributes).toEqual(
        expect.objectContaining({
          workflowId: 'workflow-1',
          formId: 'default',
          access: null,
          enabled: true,
        })
      );
    });

    it('keeps the secret when the workflow is saved again', async () => {
      const { storedForm, sync } = setup();
      await sync(formDefinition());
      const { secret } = storedForm()?.attributes ?? {};

      await sync(formDefinition());

      expect(storedForm()?.attributes.secret).toBe(secret);
    });

    it('retires the form when the trigger is removed, and makes a new secret when it is back', async () => {
      const { storedForm, sync } = setup();
      await sync(formDefinition());
      const { secret } = storedForm()?.attributes ?? {};

      await sync(noFormDefinition);
      expect(storedForm()).toBeUndefined();

      await sync(formDefinition());
      expect(storedForm()?.attributes.secret).toEqual(expect.any(String));
      expect(storedForm()?.attributes.secret).not.toBe(secret);
    });

    it('replaces the form when the trigger id changes', async () => {
      const { storedForm, sync } = setup();
      await sync(formDefinition());

      await sync(formDefinition('intake'));

      expect(storedForm()).toBeUndefined();
      expect(storedForm({ ...ref, formId: 'intake' })).toBeDefined();
    });

    it('keeps the form and its secret across an invalid save without the trigger', async () => {
      const { client, storedForm, sync } = setup();
      await sync(formDefinition());
      const secretHash = storedForm()?.attributes.secretHash;

      await client.syncWorkflowForms({
        workflowId: ref.workflowId,
        workflowCreatedAt: WORKFLOW_CREATED_AT,
        spaceId: ref.spaceId,
        definition: noFormDefinition,
        valid: false,
      });
      expect(storedForm()?.attributes.secretHash).toBe(secretHash);
      await sync(formDefinition());

      expect(storedForm()?.attributes.secretHash).toBe(secretHash);
    });

    it('moves the form with a workflow that moved to another space', async () => {
      const { store, storedForm, sync } = setup();
      await sync(formDefinition());
      const oldHash = storedForm()?.attributes.secretHash;

      await sync(formDefinition(), { spaceId: 'team' });

      expect(storedForm()).toBeUndefined();
      const moved = store.docs.get(store.key(getWorkflowFormSavedObjectId(ref), 'team'));
      expect(moved).toBeDefined();
      expect(moved?.attributes.secretHash).not.toBe(oldHash);
    });

    it('never gives a global workflow a form', async () => {
      const { savedObjectsClient, sync } = setup();
      await sync(formDefinition(), { spaceId: '*' });
      expect(savedObjectsClient.create).not.toHaveBeenCalled();
    });

    it('throws instead of creating a form without an encryption key', async () => {
      const { savedObjectsClient, sync } = setup({ canEncrypt: false });
      await expect(sync(formDefinition())).rejects.toBeInstanceOf(WorkflowFormsUnavailableError);
      expect(savedObjectsClient.create).not.toHaveBeenCalled();
    });

    it('keeps the existing form when a concurrent save created it first', async () => {
      const { savedObjectsClient, storedForm, sync } = setup();
      await sync(formDefinition());
      const { secret } = storedForm()?.attributes ?? {};
      savedObjectsClient.find.mockResolvedValueOnce({
        saved_objects: [],
        total: 0,
        per_page: 0,
        page: 1,
      });

      await sync(formDefinition());

      expect(storedForm()?.attributes.secret).toBe(secret);
    });
  });

  describe('stale forms', () => {
    it('gives a recreated workflow with a reused id a new form, not the old secret', async () => {
      const { storedForm, sync } = setup();
      await sync(formDefinition());
      const { secret } = storedForm()?.attributes ?? {};

      // The old workflow was force-deleted, its retire failed, and the id was reused.
      await sync(formDefinition(), { workflowCreatedAt: '2026-02-01T00:00:00.000Z' });

      expect(storedForm()?.attributes).toEqual(
        expect.objectContaining({
          workflowCreatedAt: '2026-02-01T00:00:00.000Z',
          access: null,
        })
      );
      expect(storedForm()?.attributes.secret).not.toBe(secret);
    });

    it('retires a stale form even when the new workflow has no form trigger', async () => {
      const { storedForm, sync } = setup();
      await sync(formDefinition());

      await sync(noFormDefinition, { workflowCreatedAt: '2026-02-01T00:00:00.000Z' });

      expect(storedForm()).toBeUndefined();
    });
  });

  describe('audit', () => {
    const request = httpServerMock.createKibanaRequest();

    it('audits a created form with the request that caused it', async () => {
      const { audit, sync } = setup();
      await sync(formDefinition(), { request });
      expect(audit.logFormCreated).toHaveBeenCalledWith(request, ref);
    });

    it.each([
      ['trigger_removed', () => noFormDefinition, {}],
      ['stale_workflow', () => formDefinition(), { workflowCreatedAt: '2026-02-01T00:00:00.000Z' }],
    ] as const)('audits a retire with %s', async (reason, definition, overrides) => {
      const { audit, sync } = setup();
      await sync(formDefinition());

      await sync(definition(), { ...overrides, request });

      expect(audit.logFormRetired).toHaveBeenCalledWith(request, { ...ref, reason });
    });

    it('audits a failed retire as a failure, and throws', async () => {
      const { audit, client, savedObjectsClient, sync } = setup();
      await sync(formDefinition());
      jest.mocked(savedObjectsClient.bulkDelete).mockResolvedValueOnce({
        statuses: [
          {
            id: getWorkflowFormSavedObjectId(ref),
            type: 'workflow-form',
            success: false,
            error: { error: 'Internal Server Error', message: 'boom', statusCode: 500 },
          },
        ],
      });

      await expect(
        client.retireWorkflowForms({
          workflowIds: [ref.workflowId],
          spaceId: ref.spaceId,
          reason: 'workflow_deleted',
          request,
        })
      ).rejects.toThrow('Failed to retire workflow forms');
      expect(audit.logFormRetired).toHaveBeenCalledWith(request, {
        ...ref,
        reason: 'workflow_deleted',
        error: new Error('boom'),
      });
    });

    it('audits a failed create as a failure', async () => {
      const { audit, savedObjectsClient, sync } = setup();
      jest.mocked(savedObjectsClient.create).mockRejectedValueOnce(new Error('boom'));

      await expect(sync(formDefinition(), { request })).rejects.toThrow('boom');
      expect(audit.logFormCreated).toHaveBeenCalledWith(request, {
        ...ref,
        error: new Error('boom'),
      });
    });
  });

  describe('unpublishWorkflowForms', () => {
    it('clears the access level, keeps the secret, and audits it', async () => {
      const { audit, client, putOnline, storedForm, sync } = setup();
      await sync(formDefinition());
      putOnline('the-secret');
      const request = httpServerMock.createKibanaRequest();

      await client.unpublishWorkflowForms({ ...ref, request });

      expect(storedForm()?.attributes).toEqual(
        expect.objectContaining({ access: null, enabled: true, secret: 'the-secret' })
      );
      expect(audit.logFormAccessChanged).toHaveBeenCalledWith(request, { ...ref, access: null });
    });

    it('leaves a form without an access level alone', async () => {
      const { audit, client, savedObjectsClient, sync } = setup();
      await sync(formDefinition());

      await client.unpublishWorkflowForms(ref);

      expect(savedObjectsClient.update).not.toHaveBeenCalled();
      expect(audit.logFormAccessChanged).not.toHaveBeenCalled();
    });
  });

  describe('retireRemovedForms', () => {
    it('retires only the forms whose trigger the definition dropped', async () => {
      const { client, sync, store } = setup();
      await sync({
        ...formDefinition('kept'),
        triggers: [...formDefinition('kept').triggers, ...formDefinition('dropped').triggers],
      });

      await client.retireRemovedForms({
        workflowId: ref.workflowId,
        spaceId: ref.spaceId,
        definition: formDefinition('kept'),
      });

      expect(getStoredForm(store, { ...ref, formId: 'kept' })).toBeDefined();
      expect(getStoredForm(store, { ...ref, formId: 'dropped' })).toBeUndefined();
    });

    it('throws when a delete fails, so the save fails before its write', async () => {
      const { client, savedObjectsClient, sync, storedForm } = setup();
      await sync(formDefinition());
      jest.mocked(savedObjectsClient.bulkDelete).mockResolvedValueOnce({
        statuses: [
          {
            id: getWorkflowFormSavedObjectId(ref),
            type: 'workflow-form',
            success: false,
            error: { error: 'Internal Server Error', message: 'boom', statusCode: 500 },
          },
        ],
      });

      await expect(
        client.retireRemovedForms({
          workflowId: ref.workflowId,
          spaceId: ref.spaceId,
          definition: noFormDefinition,
        })
      ).rejects.toThrow('Failed to retire workflow forms');
      expect(storedForm()).toBeDefined();
    });
  });

  describe('retireWorkflowForms', () => {
    it('searches 1,000 workflows per request', async () => {
      const { client, savedObjectsClient } = setup();
      const workflowIds = Array.from({ length: 2_001 }, (_, index) => `workflow-${index}`);

      await client.retireWorkflowForms({
        workflowIds,
        spaceId: 'default',
        reason: 'workflow_deleted',
      });

      expect(savedObjectsClient.find).toHaveBeenCalledTimes(3);
    });

    it('retires every form of the given workflows', async () => {
      const { client, storedForm, sync } = setup();
      await sync(formDefinition());
      await sync(formDefinition(), { workflowId: 'workflow-2' });

      await client.retireWorkflowForms({
        workflowIds: ['workflow-1', 'workflow-2'],
        spaceId: 'default',
        reason: 'workflow_deleted',
      });

      expect(storedForm()).toBeUndefined();
      expect(storedForm({ ...ref, workflowId: 'workflow-2' })).toBeUndefined();
    });

    it('does nothing for an empty list', async () => {
      const { client, savedObjectsClient } = setup();
      await client.retireWorkflowForms({
        workflowIds: [],
        spaceId: 'default',
        reason: 'workflow_deleted',
      });
      expect(savedObjectsClient.find).not.toHaveBeenCalled();
    });
  });

  describe('verifyFormSecret', () => {
    const onlineForm = async () => {
      const ctx = setup();
      await ctx.sync(formDefinition());
      ctx.putOnline(FORM_SECRET);
      return ctx;
    };

    it('returns the workflow created_at of an online form for its secret, without a decrypt', async () => {
      const { client, store } = await onlineForm();
      await expect(verifyForm(client, ref, FORM_SECRET)).resolves.toEqual({
        ref,
        workflowCreatedAt: WORKFLOW_CREATED_AT,
      });
      expect(store.encryptedClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
    });

    it('rejects a wrong secret with secret_mismatch', async () => {
      const { client } = await onlineForm();
      await expect(verifyForm(client, ref, OTHER_FORM_SECRET)).resolves.toEqual({
        reason: 'secret_mismatch',
      });
    });

    it.each([
      ['another workflow', { ...ref, workflowId: 'workflow-2' }],
      ['another space', { ...ref, spaceId: 'other' }],
    ])('rejects a form of %s with form_not_found', async (_, otherRef) => {
      const { client } = await onlineForm();
      await expect(verifyForm(client, otherRef, FORM_SECRET)).resolves.toEqual({
        reason: 'form_not_found',
      });
    });

    it.each([
      ['without an access level', { access: null }],
      ['that is disabled', { enabled: false }],
    ])('rejects a form %s with form_offline', async (_, attributes) => {
      const { client, storedForm } = await onlineForm();
      const form = storedForm();
      if (form) form.attributes = { ...form.attributes, ...attributes };
      await expect(verifyForm(client, ref, FORM_SECRET)).resolves.toEqual({
        reason: 'form_offline',
        ref,
      });
      await expect(verifyForm(client, ref, OTHER_FORM_SECRET)).resolves.toEqual({
        reason: 'secret_mismatch',
      });
    });

    it('rejects every secret without an encryption key, checking the secret first', async () => {
      const { savedObjectsClient, logger, audit } = await onlineForm();
      const client = new WorkflowFormsSystemClientImpl({
        logger,
        canEncrypt: false,
        savedObjectsClient,
        audit,
      });
      await expect(verifyForm(client, ref, FORM_SECRET)).resolves.toEqual({
        reason: 'form_offline',
        ref,
      });
      await expect(verifyForm(client, ref, OTHER_FORM_SECRET)).resolves.toEqual({
        reason: 'secret_mismatch',
      });
    });
  });
});
