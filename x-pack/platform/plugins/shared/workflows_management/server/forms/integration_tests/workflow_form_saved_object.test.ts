/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, SavedObjectsClientContract } from '@kbn/core/server';
import { SPACES_EXTENSION_ID } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { createRootWithCorePlugins, createTestServers } from '@kbn/core-test-helpers-kbn-server';
import type { TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import type { WorkflowYaml } from '@kbn/workflows';
import {
  createFormAuditMock,
  FORM_SECRET,
  OTHER_FORM_SECRET,
  verifyForm,
} from '../fake_form_store.mock';
import {
  getWorkflowFormSavedObjectId,
  partiallyUpdateWorkflowForm,
  WORKFLOW_FORM_SAVED_OBJECT_TYPE,
} from '../form_saved_object';
import type { WorkflowFormAttributes } from '../form_saved_object';
import { computeFormSecretHash } from '../form_secret';
import type { WorkflowFormRef } from '../form_secret';
import { namespaceOf } from '../utils';
import { WorkflowFormsSystemClientImpl } from '../workflow_forms_system_client';

const CREATED_AT = '2026-01-01T00:00:00.000Z';
const definition = { triggers: [{ type: 'form', title: 'Report' }] } as unknown as WorkflowYaml;

/**
 * Runs the form saved object against a real Kibana and Elasticsearch, with ESO, the spaces
 * extension, and core's schema validation, which the in-memory fake store does not have.
 */
describe('workflow-form saved object', () => {
  let esServer: TestElasticsearchUtils;
  let root: ReturnType<typeof createRootWithCorePlugins>;
  let esClient: ElasticsearchClient;
  let internalClient: SavedObjectsClientContract;
  /** Has the spaces extension, which puts writes in one space, like the request-scoped client. */
  let spaceClient: (spaceId: string) => SavedObjectsClientContract;
  let systemClient: WorkflowFormsSystemClientImpl;

  const ref = (workflowId: string, spaceId = 'team'): WorkflowFormRef => ({
    workflowId,
    spaceId,
    formId: 'default',
  });
  const sync = (workflowId: string, spaceId = 'team') =>
    systemClient.syncWorkflowForms({
      workflowId,
      workflowCreatedAt: CREATED_AT,
      spaceId,
      definition,
      valid: true,
    });
  const getForm = (formRef: WorkflowFormRef) =>
    internalClient.get<WorkflowFormAttributes>(
      WORKFLOW_FORM_SAVED_OBJECT_TYPE,
      getWorkflowFormSavedObjectId(formRef),
      { namespace: namespaceOf(formRef.spaceId) }
    );
  /** Sets a known secret and an access level, the way a rotation and a publish write them. */
  const publishWithSecret = async (formRef: WorkflowFormRef, secret: string) => {
    const id = getWorkflowFormSavedObjectId(formRef);
    const options = { namespace: namespaceOf(formRef.spaceId), refresh: 'wait_for' as const };
    await internalClient.update<WorkflowFormAttributes>(
      WORKFLOW_FORM_SAVED_OBJECT_TYPE,
      id,
      {
        workflowId: formRef.workflowId,
        formId: formRef.formId,
        secret,
        secretHash: computeFormSecretHash(formRef, secret),
      },
      options
    );
    await partiallyUpdateWorkflowForm(
      spaceClient(formRef.spaceId),
      id,
      { access: { level: 'secret_link' } },
      { refresh: 'wait_for' }
    );
  };

  beforeAll(async () => {
    const { startES } = createTestServers({
      adjustTimeout: (timeout) => jest.setTimeout(timeout),
      settings: { es: { license: 'trial' } },
    });
    esServer = await startES();
    root = createRootWithCorePlugins(
      {
        xpack: { encryptedSavedObjects: { encryptionKey: 'a'.repeat(32) } },
        workflowsManagement: { forms: { enabled: true } },
      },
      { oss: false }
    );
    await root.preboot();
    await root.setup();
    const coreStart = await root.start();
    esClient = coreStart.elasticsearch.client.asInternalUser;
    // Built the way WorkflowFormsService builds it.
    internalClient = coreStart.savedObjects.getUnsafeInternalClient({
      includedHiddenTypes: [WORKFLOW_FORM_SAVED_OBJECT_TYPE],
      excludedExtensions: [SPACES_EXTENSION_ID],
    });
    const clientWithSpaces = coreStart.savedObjects.getUnsafeInternalClient({
      includedHiddenTypes: [WORKFLOW_FORM_SAVED_OBJECT_TYPE],
    });
    spaceClient = (spaceId) => clientWithSpaces.asScopedToNamespace(spaceId);
    systemClient = new WorkflowFormsSystemClientImpl({
      logger: loggingSystemMock.createLogger(),
      canEncrypt: true,
      savedObjectsClient: internalClient,
      audit: createFormAuditMock(),
    });
  });

  afterAll(async () => {
    await root?.shutdown();
    await esServer?.stop();
  });

  it('creates a form in a space, with an id that ESO accepts, and keeps it on the next sync', async () => {
    await sync('workflow-create');
    const created = await getForm(ref('workflow-create'));

    await sync('workflow-create');

    expect(created.namespaces).toEqual(['team']);
    expect((await getForm(ref('workflow-create'))).attributes.secretHash).toBe(
      created.attributes.secretHash
    );
  });

  it('stores the secret encrypted', async () => {
    await sync('workflow-encrypted');
    await publishWithSecret(ref('workflow-encrypted'), 'plain-secret');

    const { hits } = await esClient.search<Record<string, { secret?: string }>>({
      index: '.kibana*',
      query: { term: { type: WORKFLOW_FORM_SAVED_OBJECT_TYPE } },
      size: 100,
    });
    const secrets = hits.hits.map(
      ({ _source }) => _source?.[WORKFLOW_FORM_SAVED_OBJECT_TYPE]?.secret
    );

    expect(secrets.length).toBeGreaterThan(0);
    expect(secrets).not.toContain('plain-secret');
  });

  it('accepts the secret of a published form and rejects others', async () => {
    const formRef = ref('workflow-verify');
    await sync('workflow-verify');
    await publishWithSecret(formRef, FORM_SECRET);

    await expect(verifyForm(systemClient, formRef, FORM_SECRET)).resolves.toEqual({
      ref: formRef,
      workflowCreatedAt: CREATED_AT,
    });
    await expect(verifyForm(systemClient, formRef, OTHER_FORM_SECRET)).resolves.toHaveProperty(
      'reason'
    );
    await expect(
      verifyForm(systemClient, { ...formRef, spaceId: 'default' }, FORM_SECRET)
    ).resolves.toHaveProperty('reason');
  });

  it('unpublishes a form in its space, and the same secret works after a new publish', async () => {
    const formRef = ref('workflow-unpublish');
    await sync('workflow-unpublish');
    await publishWithSecret(formRef, FORM_SECRET);

    await systemClient.unpublishWorkflowForms(formRef);

    expect((await getForm(formRef)).attributes.access).toBeNull();
    await expect(verifyForm(systemClient, formRef, FORM_SECRET)).resolves.toEqual({
      reason: 'form_offline',
      ref: formRef,
    });
    await partiallyUpdateWorkflowForm(
      spaceClient(formRef.spaceId),
      getWorkflowFormSavedObjectId(formRef),
      { access: { level: 'secret_link' } },
      { refresh: 'wait_for' }
    );
    await expect(verifyForm(systemClient, formRef, FORM_SECRET)).resolves.toEqual({
      ref: formRef,
      workflowCreatedAt: CREATED_AT,
    });
  });

  it('moves the form with a workflow that moved to another space', async () => {
    await sync('workflow-move', 'team');

    await sync('workflow-move', 'other-team');

    await expect(getForm(ref('workflow-move', 'team'))).rejects.toHaveProperty(
      'output.statusCode',
      404
    );
    expect((await getForm(ref('workflow-move', 'other-team'))).namespaces).toEqual(['other-team']);
  });

  it('retires the forms of deleted workflows', async () => {
    await sync('workflow-delete');

    await systemClient.retireWorkflowForms({
      workflowIds: ['workflow-delete'],
      spaceId: 'team',
      reason: 'workflow_deleted',
    });

    await expect(getForm(ref('workflow-delete'))).rejects.toHaveProperty('output.statusCode', 404);
  });

  it('rejects an invalid access level on update', async () => {
    await sync('workflow-schema');

    await expect(
      partiallyUpdateWorkflowForm(
        spaceClient('team'),
        getWorkflowFormSavedObjectId(ref('workflow-schema')),
        { enabled: false }
      )
    ).resolves.toEqual(expect.objectContaining({ attributes: { enabled: false } }));
    await expect(
      partiallyUpdateWorkflowForm(
        spaceClient('team'),
        getWorkflowFormSavedObjectId(ref('workflow-schema')),
        { access: { level: 'public' } as never }
      )
    ).rejects.toHaveProperty('output.statusCode', 400);
  });
});
