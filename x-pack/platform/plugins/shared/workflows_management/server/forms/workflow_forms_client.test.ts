/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { KibanaRequest } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { UsageCounter } from '@kbn/usage-collection-plugin/server';
import { createUsageCollectionSetupMock } from '@kbn/usage-collection-plugin/server/mocks';
import {
  createFakeStore,
  createFormAuditMock,
  formDefinition,
  formRef,
  getStoredForm,
  verifyForm,
  WORKFLOW_CREATED_AT,
} from './fake_form_store.mock';
import { getWorkflowFormSavedObjectId, WORKFLOW_FORM_SAVED_OBJECT_TYPE } from './form_saved_object';
import type { WorkflowFormDto, WorkflowFormKey, WorkflowFormOperation } from './types';
import { WorkflowFormNotFoundError } from './workflow_form_not_found_error';
import { WorkflowFormPrivilegesError } from './workflow_form_privileges_error';
import type { WorkflowFormsClient } from './workflow_forms_client';
import { WorkflowFormsClientImpl } from './workflow_forms_client';
import { WorkflowFormsSystemClientImpl } from './workflow_forms_system_client';
import { WorkflowFormsUnavailableError } from './workflow_forms_unavailable_error';
import type { WorkflowFormStatus } from '../../common/forms';

const ref = formRef;
const key: WorkflowFormKey = { workflowId: ref.workflowId, formId: ref.formId };
/** Lets the background publish count finish. */
const flushCounts = () => new Promise((resolve) => setImmediate(resolve));

const setup = async ({
  canEncrypt = true,
  deniedScoped = false,
  privileges = { readForm: true, manageForm: true } as Record<WorkflowFormOperation, boolean>,
  withForm = true,
  spaceId = formRef.spaceId,
} = {}) => {
  const spaceRef = { ...formRef, spaceId };
  const store = createFakeStore();
  const internalClient = store.createClient();
  const scopedClient = store.createClient('profile-alice', deniedScoped, spaceId);
  const audit = createFormAuditMock();
  const systemClient = new WorkflowFormsSystemClientImpl({
    logger: loggingSystemMock.createLogger(),
    canEncrypt: true,
    savedObjectsClient: internalClient,
    audit,
  });
  if (withForm) {
    await systemClient.syncWorkflowForms({
      workflowId: spaceRef.workflowId,
      workflowCreatedAt: WORKFLOW_CREATED_AT,
      spaceId: spaceRef.spaceId,
      definition: formDefinition(),
      valid: true,
    });
  }

  const assertWorkflowAccess = jest.fn(async () => {});
  const assertCanPublish = jest.fn(async () => {});
  const request: KibanaRequest = httpServerMock.createKibanaRequest();
  const usageCounter = createUsageCollectionSetupMock().createUsageCounter('test');
  // The real status also reads the workflow. Here only the form switches decide.
  const getFormStatus = jest.fn(
    async ({ access, enabled }: WorkflowFormDto): Promise<WorkflowFormStatus> => {
      const reasons: WorkflowFormStatus['reasons'] = [];
      if (!access) reasons.push('no_access_level');
      if (!enabled) reasons.push('form_disabled');
      return { online: reasons.length === 0, reasons };
    }
  );
  const client = new WorkflowFormsClientImpl({
    request,
    spaceId,
    privileges,
    canEncrypt,
    internalClient,
    scopedClient,
    encryptedClient: store.encryptedClient,
    assertWorkflowAccess,
    assertCanPublish,
    audit,
    usageCounter,
    getFormStatus,
  });
  return {
    ref: spaceRef,
    client,
    systemClient,
    store,
    scopedClient,
    audit,
    request,
    assertWorkflowAccess,
    assertCanPublish,
    usageCounter,
    getFormStatus,
    storedForm: () => getStoredForm(store, spaceRef),
  };
};

describe('WorkflowFormsClient', () => {
  describe('operations', () => {
    it('returns a new form as offline, without an access level', async () => {
      const { client } = await setup();
      await expect(client.get(key)).resolves.toEqual(
        expect.objectContaining({ access: null, enabled: true, online: false })
      );
    });

    it('never exposes the secret or its hash in the form DTO', async () => {
      const { client } = await setup();
      const form = await client.get(key);
      expect(form).not.toHaveProperty('secret');
      expect(form).not.toHaveProperty('secretHash');
    });

    it('decrypts the link after the checks, and audits it', async () => {
      const { client, store, audit, request, storedForm, assertWorkflowAccess } = await setup();

      const secret = await client.getSecret(key);

      expect(secret).toBe(storedForm()?.attributes.secret);
      expect(assertWorkflowAccess.mock.invocationCallOrder[0]).toBeLessThan(
        store.encryptedClient.getDecryptedAsInternalUser.mock.invocationCallOrder[0]
      );
      expect(audit.logFormLinkRead).toHaveBeenCalledWith(request, ref);
    });

    it('rotates with every AAD attribute and the read version', async () => {
      const { client, scopedClient } = await setup();

      await client.rotateSecret(key);

      expect(scopedClient.update).toHaveBeenCalledWith(
        WORKFLOW_FORM_SAVED_OBJECT_TYPE,
        getWorkflowFormSavedObjectId(ref),
        expect.objectContaining({
          workflowId: ref.workflowId,
          formId: ref.formId,
          secret: expect.any(String),
          secretHash: expect.any(String),
        }),
        expect.objectContaining({ version: expect.any(String) })
      );
    });

    it('makes the old link fail right after a rotation', async () => {
      const { client, systemClient } = await setup();
      await client.setAccess(key, { level: 'secret_link' });
      const secret = await client.getSecret(key);

      const rotated = await client.rotateSecret(key);

      expect(rotated).not.toBe(secret);
      await expect(verifyForm(systemClient, ref, secret)).resolves.toHaveProperty('reason');
      await expect(verifyForm(systemClient, ref, rotated)).resolves.toEqual({
        ref,
        workflowCreatedAt: WORKFLOW_CREATED_AT,
      });
      await expect(client.getSecret(key)).resolves.toBe(rotated);
    });

    it('cannot decrypt a secret written without the AAD attributes', async () => {
      const { client, scopedClient } = await setup();

      await scopedClient.update(
        WORKFLOW_FORM_SAVED_OBJECT_TYPE,
        getWorkflowFormSavedObjectId(ref),
        {
          secret: 'partial',
        }
      );

      await expect(client.getSecret(key)).rejects.toThrow('Unable to decrypt');
      await client.rotateSecret(key);
      await expect(client.getSecret(key)).resolves.toEqual(expect.any(String));
    });

    it('serves the same link after an invalid save, a fix, and a new publish', async () => {
      const { client, systemClient } = await setup();
      await client.setAccess(key, { level: 'secret_link' });
      const secret = await client.getSecret(key);

      // The invalid save unpublishes the form, and the fixed save keeps its trigger.
      await systemClient.unpublishWorkflowForms(ref);
      await expect(verifyForm(systemClient, ref, secret)).resolves.toEqual({
        reason: 'form_offline',
        ref,
      });
      await systemClient.retireRemovedForms({ ...ref, definition: formDefinition() });

      await client.setAccess(key, { level: 'secret_link' });
      await expect(verifyForm(systemClient, ref, secret)).resolves.toEqual({
        ref,
        workflowCreatedAt: WORKFLOW_CREATED_AT,
      });
    });

    it('disables a form and enables it again', async () => {
      const { client, systemClient } = await setup();
      await client.setAccess(key, { level: 'secret_link' });
      const secret = await client.getSecret(key);

      await client.setEnabled(key, false);
      await expect(verifyForm(systemClient, ref, secret)).resolves.toHaveProperty('reason');

      await client.setEnabled(key, true);
      await expect(verifyForm(systemClient, ref, secret)).resolves.toEqual({
        ref,
        workflowCreatedAt: WORKFLOW_CREATED_AT,
      });
    });

    it('reads the form once and builds the result from the update', async () => {
      const { client, scopedClient } = await setup();
      await client.setAccess(key, { level: 'secret_link' });
      scopedClient.get.mockClear();

      await expect(client.setEnabled(key, false)).resolves.toEqual(
        expect.objectContaining({
          access: { level: 'secret_link' },
          enabled: false,
          online: false,
          updatedBy: 'profile-alice',
        })
      );
      expect(scopedClient.get).toHaveBeenCalledTimes(1);
    });

    it('takes a form offline when the access level is removed', async () => {
      const { client } = await setup();
      await client.setAccess(key, { level: 'secret_link' });

      await expect(client.setAccess(key, null)).resolves.toEqual(
        expect.objectContaining({ access: null, online: false })
      );
    });

    it('records the acting user and audits rotation, access, and enabled changes', async () => {
      const { client, audit, request, storedForm } = await setup();

      await client.rotateSecret(key);
      const form = await client.setAccess(key, { level: 'secret_link' });
      await client.setEnabled(key, false);

      expect(form).toEqual(
        expect.objectContaining({ access: { level: 'secret_link' }, online: true })
      );
      expect(storedForm()?.updated_by).toBe('profile-alice');
      expect(audit.logFormSecretRotated).toHaveBeenCalledWith(request, ref);
      expect(audit.logFormAccessChanged).toHaveBeenCalledWith(request, {
        ...ref,
        access: { level: 'secret_link' },
        error: undefined,
      });
      expect(audit.logFormEnabledChanged).toHaveBeenCalledWith(request, {
        ...ref,
        enabled: false,
        error: undefined,
      });
    });

    it('counts the publish, the rotation, and only the unpublish that takes a published form offline', async () => {
      const { client, usageCounter } = await setup();

      await client.setAccess(key, null);
      await client.setAccess(key, { level: 'secret_link' });
      await flushCounts();
      await client.rotateSecret(key);
      await client.setAccess(key, null);
      await flushCounts();

      expect(jest.mocked(usageCounter.incrementCounter).mock.calls).toEqual([
        [{ counterName: 'form', counterType: 'published' }],
        [{ counterName: 'form_secret', counterType: 'rotated' }],
        [{ counterName: 'form_unpublished', counterType: 'access_removed' }],
      ]);
    });

    it('rotates and denies the same when a count throws', async () => {
      const { client, usageCounter, audit, assertCanPublish } = await setup();
      jest.mocked(usageCounter.incrementCounter).mockImplementation(() => {
        throw new Error('counter failed');
      });

      await expect(client.rotateSecret(key)).resolves.toEqual(expect.any(String));
      expect(audit.logFormSecretRotated.mock.calls).toEqual([
        [expect.anything(), expect.not.objectContaining({ error: expect.anything() })],
      ]);

      assertCanPublish.mockRejectedValue(Boom.forbidden('requires manage_security'));
      await expect(client.setAccess(key, { level: 'secret_link' })).rejects.toThrow(
        'requires manage_security'
      );
      expect(usageCounter.incrementCounter).toHaveBeenCalledTimes(2);
    });

    describe('publish counters', () => {
      const counted = async (usageCounter: UsageCounter) => {
        await flushCounts();
        return jest.mocked(usageCounter.incrementCounter).mock.calls.map(([counter]) => counter);
      };

      it('counts the first publish, and not a repeated publish of an online form', async () => {
        const { client, usageCounter } = await setup();

        await client.setAccess(key, { level: 'secret_link' });
        await client.setAccess(key, { level: 'secret_link' });
        await client.setEnabled(key, true);

        expect(await counted(usageCounter)).toEqual([
          { counterName: 'form', counterType: 'published' },
        ]);
      });

      it('counts a publish through the form switch', async () => {
        const { client, usageCounter } = await setup();
        await client.setAccess(key, { level: 'secret_link' });
        await client.setEnabled(key, false);
        await flushCounts();
        jest.mocked(usageCounter.incrementCounter).mockClear();

        await client.setEnabled(key, true);

        expect(await counted(usageCounter)).toEqual([
          { counterName: 'form', counterType: 'published' },
        ]);
      });

      it('counts each offline reason once per blocked publish call', async () => {
        const { client, usageCounter, getFormStatus } = await setup();
        getFormStatus.mockResolvedValue({
          online: false,
          reasons: ['workflow_private', 'service_account_missing'],
        });

        await client.setAccess(key, { level: 'secret_link' });
        await client.setEnabled(key, true);

        expect(await counted(usageCounter)).toEqual([
          { counterName: 'form_publish_blocked', counterType: 'workflow_private' },
          { counterName: 'form_publish_blocked', counterType: 'service_account_missing' },
          { counterName: 'form_publish_blocked', counterType: 'workflow_private' },
          { counterName: 'form_publish_blocked', counterType: 'service_account_missing' },
        ]);
      });

      it('counts no_privilege when the caller cannot bind the service account', async () => {
        const { client, usageCounter, assertCanPublish } = await setup();
        assertCanPublish.mockRejectedValue(Boom.forbidden('requires manage_security'));

        await expect(client.setAccess(key, { level: 'secret_link' })).rejects.toThrow();
        await expect(client.setAccess(key, null)).rejects.toThrow();
        // A failed privilege check is not a denial.
        assertCanPublish.mockRejectedValue(new Error('request timed out'));
        await expect(client.setAccess(key, { level: 'secret_link' })).rejects.toThrow();

        expect(await counted(usageCounter)).toEqual([
          { counterName: 'form_publish_blocked', counterType: 'no_privilege' },
        ]);
      });

      it('does not count a switch on without an access level as a blocked publish', async () => {
        const { client, usageCounter, getFormStatus } = await setup();

        await client.setEnabled(key, false);
        await client.setEnabled(key, true);

        expect(await counted(usageCounter)).toEqual([]);
        expect(getFormStatus).not.toHaveBeenCalled();
      });

      it('does not count when the status read fails', async () => {
        const { client, usageCounter, getFormStatus } = await setup();
        getFormStatus.mockRejectedValue(new Error('workflow not found'));

        await expect(client.setAccess(key, { level: 'secret_link' })).resolves.toEqual(
          expect.objectContaining({ online: true })
        );
        await client.setEnabled(key, false);

        expect(await counted(usageCounter)).toEqual([]);
      });

      it('leaves no unhandled rejection when a count throws', async () => {
        const { client, usageCounter } = await setup();
        jest.mocked(usageCounter.incrementCounter).mockImplementation(() => {
          throw new Error('counter failed');
        });
        const onUnhandledRejection = jest.fn();
        process.on('unhandledRejection', onUnhandledRejection);

        try {
          await expect(client.setAccess(key, { level: 'secret_link' })).resolves.toEqual(
            expect.objectContaining({ online: true })
          );
          await flushCounts();
          // Node reports an unhandled rejection after the microtasks of the next turn.
          await flushCounts();
        } finally {
          process.off('unhandledRejection', onUnhandledRejection);
        }

        expect(usageCounter.incrementCounter).toHaveBeenCalled();
        expect(onUnhandledRejection).not.toHaveBeenCalled();
      });

      it('counts an unpublish when the access level is removed from an online form', async () => {
        const { client, usageCounter } = await setup();
        await client.setAccess(key, { level: 'secret_link' });
        await flushCounts();
        jest.mocked(usageCounter.incrementCounter).mockClear();

        await client.setAccess(key, null);
        await client.setAccess(key, null);

        expect(await counted(usageCounter)).toEqual([
          { counterName: 'form_unpublished', counterType: 'access_removed' },
        ]);
      });

      it('counts an unpublish when the switch takes an online form offline', async () => {
        const { client, usageCounter } = await setup();
        await client.setAccess(key, { level: 'secret_link' });
        await flushCounts();
        jest.mocked(usageCounter.incrementCounter).mockClear();

        await client.setEnabled(key, false);
        await client.setEnabled(key, false);

        expect(await counted(usageCounter)).toEqual([
          { counterName: 'form_unpublished', counterType: 'disabled' },
        ]);
      });

      it('does not count an unpublish of a form that a form switch kept offline', async () => {
        const { client, usageCounter, getFormStatus } = await setup();
        await client.setEnabled(key, false);
        await client.setAccess(key, { level: 'secret_link' });
        await flushCounts();
        jest.mocked(usageCounter.incrementCounter).mockClear();
        getFormStatus.mockClear();

        await client.setAccess(key, null);
        await client.setEnabled(key, false);

        expect(await counted(usageCounter)).toEqual([]);
        expect(getFormStatus).not.toHaveBeenCalled();
      });

      it('does not count an unpublish of a form that the workflow kept offline', async () => {
        const { client, usageCounter, getFormStatus } = await setup();
        getFormStatus.mockResolvedValue({ online: false, reasons: ['workflow_private'] });
        await client.setAccess(key, { level: 'secret_link' });
        await flushCounts();
        jest.mocked(usageCounter.incrementCounter).mockClear();

        await client.setEnabled(key, false);
        await client.setEnabled(key, true);
        await flushCounts();
        jest.mocked(usageCounter.incrementCounter).mockClear();
        await client.setAccess(key, null);

        expect(await counted(usageCounter)).toEqual([]);
      });

      it('does not count system actions', async () => {
        const { client, systemClient, usageCounter } = await setup();
        await client.setAccess(key, { level: 'secret_link' });
        await flushCounts();
        jest.mocked(usageCounter.incrementCounter).mockClear();

        // An invalid save unpublishes the form through the system client.
        await systemClient.unpublishWorkflowForms(ref);

        expect(await counted(usageCounter)).toEqual([]);
      });
    });

    it('does not create a form through an update', async () => {
      const { client, scopedClient } = await setup({ withForm: false });

      await expect(client.setEnabled(key, false)).rejects.toBeInstanceOf(WorkflowFormNotFoundError);
      expect(scopedClient.update).not.toHaveBeenCalled();
    });

    it('reports a missing form as not found', async () => {
      const { client } = await setup({ withForm: false });
      await expect(client.get(key)).rejects.toBeInstanceOf(WorkflowFormNotFoundError);
      await expect(client.getSecret(key)).rejects.toBeInstanceOf(WorkflowFormNotFoundError);
    });

    it('fails writes and audits the failure when saved object privileges deny the caller', async () => {
      const { client, audit, request } = await setup({ deniedScoped: true });

      await expect(client.setEnabled(key, false)).rejects.toThrow('forbidden');
      await expect(client.rotateSecret(key)).rejects.toThrow('forbidden');

      expect(audit.logFormEnabledChanged).toHaveBeenCalledWith(
        request,
        expect.objectContaining({ error: expect.any(Error) })
      );
      expect(audit.logFormSecretRotated).toHaveBeenCalledWith(
        request,
        expect.objectContaining({ error: expect.any(Error) })
      );
    });

    it('refuses link and rotation without an encryption key', async () => {
      const { client } = await setup({ canEncrypt: false });
      await expect(client.getSecret(key)).rejects.toBeInstanceOf(WorkflowFormsUnavailableError);
      await expect(client.rotateSecret(key)).rejects.toBeInstanceOf(WorkflowFormsUnavailableError);
    });

    it('explains a form missing because there is no encryption key', async () => {
      const { client } = await setup({ canEncrypt: false, withForm: false });
      await expect(client.get(key)).rejects.toBeInstanceOf(WorkflowFormsUnavailableError);
    });

    it('reports a form as offline without an encryption key, even with an access level', async () => {
      const { client } = await setup({ canEncrypt: false });
      await client.setAccess(key, { level: 'secret_link' });
      await expect(client.get(key)).resolves.toEqual(
        expect.objectContaining({ access: { level: 'secret_link' }, online: false })
      );
    });
  });

  describe('in a non-default space', () => {
    it('reads, rotates, and updates the form through the scoped client', async () => {
      const { client, systemClient, ref: teamRef } = await setup({ spaceId: 'team-a' });

      await client.setAccess(key, { level: 'secret_link' });
      const rotated = await client.rotateSecret(key);
      await client.setEnabled(key, false);
      await client.setEnabled(key, true);

      await expect(client.get(key)).resolves.toEqual(
        expect.objectContaining({ online: true, enabled: true })
      );
      await expect(client.getSecret(key)).resolves.toBe(rotated);
      await expect(verifyForm(systemClient, teamRef, rotated)).resolves.toEqual({
        ref: teamRef,
        workflowCreatedAt: WORKFLOW_CREATED_AT,
      });
    });
  });

  describe('authorization', () => {
    const operations: Array<
      [string, WorkflowFormOperation, (client: WorkflowFormsClient) => Promise<unknown>]
    > = [
      ['get', 'readForm', (c) => c.get(key)],
      ['getSecret', 'readForm', (c) => c.getSecret(key)],
      ['rotateSecret', 'manageForm', (c) => c.rotateSecret(key)],
      ['setAccess', 'manageForm', (c) => c.setAccess(key, { level: 'secret_link' })],
      ['setEnabled', 'manageForm', (c) => c.setEnabled(key, false)],
    ];

    it.each(operations)('%s fails without %s and touches no form', async (_, operation, run) => {
      const { client, store, scopedClient, assertWorkflowAccess } = await setup({
        privileges: { readForm: true, manageForm: true, [operation]: false },
      });

      await expect(run(client)).rejects.toBeInstanceOf(WorkflowFormPrivilegesError);
      expect(assertWorkflowAccess).not.toHaveBeenCalled();
      expect(store.encryptedClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
      expect(scopedClient.update).not.toHaveBeenCalled();
    });

    it.each(operations)('%s needs only %s', async (_, operation, run) => {
      const { client } = await setup({
        privileges: { readForm: false, manageForm: false, [operation]: true },
      });
      await expect(run(client)).resolves.toBeDefined();
    });

    it.each(operations)('%s checks the workflow ACL for execute', async (_, __, run) => {
      const { client, request, assertWorkflowAccess } = await setup();

      await run(client);

      expect(assertWorkflowAccess).toHaveBeenCalledWith(
        { workflowId: ref.workflowId, spaceId: ref.spaceId },
        'execute',
        request
      );
    });

    it.each(operations)('%s fails when the workflow ACL denies the caller', async (_, __, run) => {
      const { client, store, scopedClient, assertWorkflowAccess } = await setup();
      assertWorkflowAccess.mockRejectedValue(new Error('acl denied'));

      await expect(run(client)).rejects.toThrow('acl denied');
      expect(store.encryptedClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
      expect(scopedClient.update).not.toHaveBeenCalled();
    });

    it.each([
      ['a level', { level: 'secret_link' as const }],
      ['null', null],
    ])(
      'setAccess to %s fails without the publish rights and touches no form',
      async (_, access) => {
        const { client, scopedClient, audit, assertCanPublish } = await setup();
        assertCanPublish.mockRejectedValue(new Error('no bind rights'));

        await expect(client.setAccess(key, access)).rejects.toThrow('no bind rights');
        expect(scopedClient.update).not.toHaveBeenCalled();
        expect(audit.logFormAccessChanged).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ error: expect.any(Error) })
        );
      }
    );

    it('canPublish says whether the caller passes the publish check', async () => {
      const { client, assertCanPublish } = await setup();
      await expect(client.canPublish()).resolves.toEqual({ canPublish: true });

      assertCanPublish.mockRejectedValue(Boom.forbidden('requires manage_security'));
      await expect(client.canPublish()).resolves.toEqual({
        canPublish: false,
        cannotPublishReason: 'missing_privilege',
      });
    });

    it('canPublish names missing security, because then no user can publish', async () => {
      const { client, assertCanPublish } = await setup();
      assertCanPublish.mockRejectedValue(new WorkflowFormsUnavailableError('needs security'));

      await expect(client.canPublish()).resolves.toEqual({
        canPublish: false,
        cannotPublishReason: 'security_disabled',
      });
    });

    it('canPublish does not fail the read when the check itself fails', async () => {
      const { client, assertCanPublish } = await setup();
      assertCanPublish.mockRejectedValue(new Error('Elasticsearch is down'));

      await expect(client.canPublish()).resolves.toEqual({ canPublish: true });
    });

    it('checks the publish rights only for setAccess', async () => {
      const { client, assertCanPublish } = await setup();

      await client.get(key);
      await client.getSecret(key);
      await client.rotateSecret(key);
      await client.setEnabled(key, false);
      expect(assertCanPublish).not.toHaveBeenCalled();

      await client.setAccess(key, null);
      expect(assertCanPublish).toHaveBeenCalledTimes(1);
    });

    it('audits a denied rotation', async () => {
      const { client, request, audit } = await setup({
        privileges: { readForm: true, manageForm: false },
      });

      await expect(client.rotateSecret(key)).rejects.toThrow();
      expect(audit.logFormSecretRotated).toHaveBeenCalledWith(
        request,
        expect.objectContaining({ error: expect.any(WorkflowFormPrivilegesError) })
      );
    });
  });
});
