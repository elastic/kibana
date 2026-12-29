/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsUtils } from '@kbn/core/server';
import { savedObjectsClientMock, savedObjectsServiceMock } from '@kbn/core/server/mocks';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import type { WorkflowFormAttributes } from './form_saved_object';
import {
  getWorkflowFormSavedObjectId,
  partiallyUpdateWorkflowForm,
  registerWorkflowFormType,
  WORKFLOW_FORM_SAVED_OBJECT_TYPE,
} from './form_saved_object';

describe('workflow-form saved object', () => {
  it('registers a hidden, encrypted type with AAD on workflowId and formId only', () => {
    const savedObjects = savedObjectsServiceMock.createSetupContract();
    const encryptedSavedObjects = encryptedSavedObjectsMock.createSetup();

    registerWorkflowFormType({ savedObjects, encryptedSavedObjects });

    expect(savedObjects.registerType).toHaveBeenCalledWith(
      expect.objectContaining({
        name: WORKFLOW_FORM_SAVED_OBJECT_TYPE,
        hidden: true,
        namespaceType: 'multiple-isolated',
        management: { importableAndExportable: false },
      })
    );
    expect(encryptedSavedObjects.registerType).toHaveBeenCalledWith({
      type: WORKFLOW_FORM_SAVED_OBJECT_TYPE,
      attributesToEncrypt: new Set(['secret']),
      attributesToIncludeInAAD: new Set(['workflowId', 'formId']),
    });
  });

  it('validates the merged document on update', () => {
    const savedObjects = savedObjectsServiceMock.createSetupContract();
    registerWorkflowFormType({
      savedObjects,
      encryptedSavedObjects: encryptedSavedObjectsMock.createSetup(),
    });
    const [[{ modelVersions }]] = savedObjects.registerType.mock.calls;
    const versions = typeof modelVersions === 'function' ? modelVersions() : modelVersions;
    const updateSchema = versions?.[1]?.schemas?.update;
    const stored: WorkflowFormAttributes = {
      workflowId: 'w',
      formId: 'default',
      secret: 'ciphertext',
      secretHash: 'a'.repeat(64),
      access: null,
      enabled: true,
      workflowCreatedAt: '2026-01-01T00:00:00.000Z',
    };

    expect(() =>
      updateSchema?.validate({ ...stored, access: { level: 'secret_link' }, enabled: false })
    ).not.toThrow();
    expect(() => updateSchema?.validate({ ...stored, access: { level: 'public' } })).toThrow();
    expect(() => updateSchema?.validate({ ...stored, enabled: 'yes' })).toThrow();
  });

  it('builds a UUID id, which ESO requires for encrypted types', () => {
    expect(
      SavedObjectsUtils.isRandomId(
        getWorkflowFormSavedObjectId({ workflowId: 'w', formId: 'default' })
      )
    ).toBe(true);
  });

  it('builds a stable id from the workflow and the form', () => {
    const id = getWorkflowFormSavedObjectId({ workflowId: 'w', formId: 'default' });
    expect(getWorkflowFormSavedObjectId({ workflowId: 'w', formId: 'default' })).toBe(id);
    expect(getWorkflowFormSavedObjectId({ workflowId: 'w', formId: 'other' })).not.toBe(id);
    expect(getWorkflowFormSavedObjectId({ workflowId: 'w2', formId: 'default' })).not.toBe(id);
  });

  describe('partiallyUpdateWorkflowForm', () => {
    it('never sends encrypted or AAD attributes', async () => {
      const client = savedObjectsClientMock.create();
      const unsafe = {
        enabled: false,
        access: { level: 'secret_link' as const },
        secret: 'leak',
        secretHash: 'leak',
        workflowId: 'other',
        formId: 'other',
      } as unknown as Partial<WorkflowFormAttributes>;

      await partiallyUpdateWorkflowForm(client, 'id', unsafe, { version: 'v1' });

      expect(client.update).toHaveBeenCalledWith(
        WORKFLOW_FORM_SAVED_OBJECT_TYPE,
        'id',
        { enabled: false, access: { level: 'secret_link' } },
        { version: 'v1' }
      );
    });

    it('sends only the version and refresh options', async () => {
      const client = savedObjectsClientMock.create();
      const unsafeOptions = {
        version: 'v1',
        refresh: 'wait_for' as const,
        mergeAttributes: false,
        upsert: { enabled: true },
      };

      await partiallyUpdateWorkflowForm(client, 'id', { enabled: false }, unsafeOptions);

      const [[, , , options]] = client.update.mock.calls;
      expect(options).toEqual({ version: 'v1', refresh: 'wait_for' });
      expect(options).not.toHaveProperty('mergeAttributes');
      expect(options).not.toHaveProperty('upsert');
    });

    it('sends a null access level, which takes the form offline', async () => {
      const client = savedObjectsClientMock.create();
      await partiallyUpdateWorkflowForm(client, 'id', { access: null });
      expect(client.update).toHaveBeenCalledWith(
        WORKFLOW_FORM_SAVED_OBJECT_TYPE,
        'id',
        { access: null },
        {}
      );
    });
  });
});
