/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SPACES_EXTENSION_ID } from '@kbn/core/server';
import type { KibanaRequest } from '@kbn/core/server';
import {
  coreMock,
  elasticsearchServiceMock,
  httpServerMock,
  loggingSystemMock,
  savedObjectsServiceMock,
} from '@kbn/core/server/mocks';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import { WorkflowsManagementApiActions } from '@kbn/workflows';
import { createFormAuditMock, formRef } from './fake_form_store.mock';
import { WORKFLOW_FORM_SAVED_OBJECT_TYPE } from './form_saved_object';
import { WorkflowFormPrivilegesError } from './workflow_form_privileges_error';
import { WorkflowFormsService } from './workflow_forms_service';
import { WorkflowFormsUnavailableError } from './workflow_forms_unavailable_error';

const key = { workflowId: formRef.workflowId, formId: formRef.formId };

/** An authz fake that grants the given API actions. */
const createAuthz = (granted: WorkflowsManagementApiActions[], useRbac = true) => {
  const atSpace = jest.fn(async (_spaceId: string, { kibana }: { kibana: string[] }) => ({
    hasAllRequested: kibana.every((privilege) => granted.includes(privilege.slice(4) as never)),
    username: 'alice',
    privileges: {
      kibana: kibana.map((privilege) => ({
        privilege,
        authorized: granted.includes(privilege.slice(4) as never),
      })),
      elasticsearch: { cluster: [], index: {} },
    },
  }));
  const authz = {
    mode: { useRbacForRequest: () => useRbac },
    actions: { api: { get: (operation: string) => `api:${operation}` } },
    checkPrivilegesWithRequest: jest.fn(() => ({ atSpace })),
  } as unknown as SecurityPluginStart['authz'];
  return { authz, atSpace };
};

const setup = ({ authz }: { authz?: SecurityPluginStart['authz'] } = {}) => {
  const service = new WorkflowFormsService();
  const savedObjects = savedObjectsServiceMock.createSetupContract();
  const encryptedSavedObjects = encryptedSavedObjectsMock.createSetup({ canEncrypt: true });
  service.setup({ savedObjects, encryptedSavedObjects });

  const core = coreMock.createStart();
  const assertWorkflowAccess = jest.fn(async () => {});
  const getSpaceId = jest.fn((_request: KibanaRequest) => 'space-a');
  const start = service.start({
    core,
    encryptedSavedObjects: encryptedSavedObjectsMock.createStart(),
    authz,
    getSpaceId,
    assertWorkflowAccess,
    audit: createFormAuditMock(),
    logger: loggingSystemMock.createLogger(),
    getFormStatus: jest.fn(async () => ({ online: true, reasons: [] })),
  });
  return { service, start, core, savedObjects, assertWorkflowAccess, getSpaceId };
};

describe('WorkflowFormsService', () => {
  it('builds the internal client without the spaces extension', () => {
    const { core } = setup();
    expect(core.savedObjects.getUnsafeInternalClient).toHaveBeenCalledWith({
      includedHiddenTypes: [WORKFLOW_FORM_SAVED_OBJECT_TYPE],
      excludedExtensions: [SPACES_EXTENSION_ID],
    });
  });

  it('registers the form type at setup', () => {
    const { savedObjects } = setup();
    expect(savedObjects.registerType).toHaveBeenCalledWith(
      expect.objectContaining({ name: WORKFLOW_FORM_SAVED_OBJECT_TYPE, hidden: true })
    );
  });

  describe('getClient', () => {
    it('resolves both form privileges in one check, in the request space', async () => {
      const { authz, atSpace } = createAuthz([WorkflowsManagementApiActions.execute]);
      const { start } = setup({ authz });

      await start.getClient({ request: httpServerMock.createKibanaRequest() });

      expect(atSpace).toHaveBeenCalledTimes(1);
      expect(atSpace).toHaveBeenCalledWith('space-a', {
        kibana: expect.arrayContaining([
          `api:${WorkflowsManagementApiActions.execute}`,
          `api:${WorkflowsManagementApiActions.manageForms}`,
        ]),
      });
    });

    it('binds the client to the granted privileges', async () => {
      const { authz } = createAuthz([WorkflowsManagementApiActions.execute]);
      const { start, assertWorkflowAccess } = setup({ authz });
      const client = await start.getClient({ request: httpServerMock.createKibanaRequest() });

      await expect(client.setEnabled(key, false)).rejects.toBeInstanceOf(
        WorkflowFormPrivilegesError
      );
      await client.get(key).catch(() => undefined);
      expect(assertWorkflowAccess).toHaveBeenCalledWith(
        { workflowId: key.workflowId, spaceId: 'space-a' },
        'execute',
        expect.anything()
      );
    });

    it('denies form management without execute', async () => {
      const { authz } = createAuthz([WorkflowsManagementApiActions.manageForms]);
      const { start } = setup({ authz });
      const client = await start.getClient({ request: httpServerMock.createKibanaRequest() });

      await expect(client.rotateSecret(key)).rejects.toBeInstanceOf(WorkflowFormPrivilegesError);
      await expect(client.setEnabled(key, false)).rejects.toBeInstanceOf(
        WorkflowFormPrivilegesError
      );
    });

    it('publishes only with the rights to bind a service account', async () => {
      const { authz } = createAuthz([
        WorkflowsManagementApiActions.execute,
        WorkflowsManagementApiActions.manageForms,
      ]);
      const { start, core } = setup({ authz });
      const scoped = elasticsearchServiceMock.createScopedClusterClient();
      jest.spyOn(core.elasticsearch.client, 'asScoped').mockReturnValue(scoped);
      const { hasPrivileges } = scoped.asCurrentUser.security;
      hasPrivileges.mockResolvedValue({ has_all_requested: false } as never);
      const client = await start.getClient({ request: httpServerMock.createKibanaRequest() });

      await expect(client.setAccess(key, { level: 'secret_link' })).rejects.toThrow(
        'requires manage_security'
      );
      expect(hasPrivileges).toHaveBeenCalledWith({ cluster: ['manage_security'] });
    });

    it.each([
      ['with', true],
      ['without', false],
    ])('tells a user %s manage_security whether they may publish', async (_, hasAll) => {
      const { authz } = createAuthz([
        WorkflowsManagementApiActions.execute,
        WorkflowsManagementApiActions.manageForms,
      ]);
      const { start, core } = setup({ authz });
      const scoped = elasticsearchServiceMock.createScopedClusterClient();
      jest.spyOn(core.elasticsearch.client, 'asScoped').mockReturnValue(scoped);
      scoped.asCurrentUser.security.hasPrivileges.mockResolvedValue({
        has_all_requested: hasAll,
      } as never);
      const client = await start.getClient({ request: httpServerMock.createKibanaRequest() });

      await expect(client.canPublish()).resolves.toEqual(
        hasAll
          ? { canPublish: true }
          : { canPublish: false, cannotPublishReason: 'missing_privilege' }
      );
    });

    it.each([
      ['security is off', undefined],
      ['the request does not use RBAC', createAuthz([], false).authz],
    ])('tells every user that publishing needs security when %s', async (_, authz) => {
      const { start } = setup({ authz });
      const client = await start.getClient({ request: httpServerMock.createKibanaRequest() });

      await expect(client.canPublish()).resolves.toEqual({
        canPublish: false,
        cannotPublishReason: 'security_disabled',
      });
    });

    it.each([
      ['security is off', undefined],
      ['the request does not use RBAC', createAuthz([], false).authz],
    ])('grants every form operation when %s', async (_, authz) => {
      const { start, assertWorkflowAccess } = setup({ authz });
      const client = await start.getClient({ request: httpServerMock.createKibanaRequest() });

      await client.setEnabled(key, false).catch(() => undefined);

      expect(assertWorkflowAccess).toHaveBeenCalled();
    });

    it.each([
      ['security is off', undefined],
      ['the request does not use RBAC', createAuthz([], false).authz],
    ])('refuses to publish when %s, with a clear error', async (_, authz) => {
      const { start, core } = setup({ authz });
      const client = await start.getClient({ request: httpServerMock.createKibanaRequest() });

      await expect(client.setAccess(key, { level: 'secret_link' })).rejects.toBeInstanceOf(
        WorkflowFormsUnavailableError
      );
      expect(core.elasticsearch.client.asScoped).not.toHaveBeenCalled();
    });

    it('builds the scoped client with the hidden form type', async () => {
      const { start, core } = setup();
      const request = httpServerMock.createKibanaRequest();

      await start.getClient({ request });

      expect(core.savedObjects.getScopedClient).toHaveBeenCalledWith(request, {
        includedHiddenTypes: [WORKFLOW_FORM_SAVED_OBJECT_TYPE],
      });
    });
  });
});
