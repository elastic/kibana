/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import {
  elasticsearchServiceMock,
  httpServerMock,
  savedObjectsClientMock,
  securityServiceMock,
} from '@kbn/core/server/mocks';
import type { ActionsClientContext } from '../../../../actions_client';
import { actionsAuthorizationMock } from '../../../../authorization/actions_authorization.mock';
import { ensureConnectorsUsable } from './ensure_connectors_usable';

const mockRead = jest.fn();
jest.mock('../../../../lib/connector_acl_reader', () => ({
  createConnectorAclReader: jest.fn(() => mockRead),
}));

const found = (id: string, actionTypeId = '.type-a') => ({
  id,
  type: 'action',
  references: [],
  attributes: { actionTypeId },
});

const setup = ({
  enabled = true,
  enforced = true,
  inMemoryConnectors = [],
}: { enabled?: boolean; enforced?: boolean; inMemoryConnectors?: Array<{ id: string }> } = {}) => {
  const securityService = securityServiceMock.createStart();
  const scoped = { ...securityServiceMock.createScopedOls(), enabled: enforced };
  const ols = securityServiceMock.createOls();
  ols.asScoped.mockReturnValue(scoped);
  securityService.authz.ols = enabled ? ols : null;
  const unsecuredSavedObjectsClient = savedObjectsClientMock.create();
  const authorization = actionsAuthorizationMock.create();
  const context = {
    request: httpServerMock.createKibanaRequest(),
    securityService,
    inMemoryConnectors,
    unsecuredSavedObjectsClient,
    authorization,
    actionTypeRegistry: {
      isSystemActionType: jest.fn().mockReturnValue(false),
      hasSubFeature: jest.fn().mockReturnValue(false),
    },
    scopedClusterClient: elasticsearchServiceMock.createScopedClusterClient(),
  } as unknown as ActionsClientContext;
  return { context, scoped, unsecuredSavedObjectsClient, authorization };
};

describe('ensureConnectorsUsable', () => {
  beforeEach(() => {
    mockRead.mockReset();
    mockRead.mockResolvedValue(
      new Map([
        ['a', undefined],
        ['b', undefined],
      ])
    );
  });

  it('passes when every connector is usable, with 1 privilege check for each type', async () => {
    const { context, scoped, unsecuredSavedObjectsClient, authorization } = setup();
    unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
      saved_objects: [found('a'), found('b')],
    } as never);
    scoped.authorizeObjectAccess.mockResolvedValue(
      new Map([
        ['a', { status: 'allowed' }],
        ['b', { status: 'allowed' }],
      ])
    );

    await expect(ensureConnectorsUsable({ context, ids: ['a', 'b'] })).resolves.toBeUndefined();

    expect(authorization.ensureAuthorized).toHaveBeenCalledTimes(1);
    expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
      operation: 'execute',
      actionTypeId: '.type-a',
      additionalPrivileges: [],
    });
  });

  it('refuses a connector the credential cannot view, without an OLS decision', async () => {
    const { context, scoped, unsecuredSavedObjectsClient } = setup();
    unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
      saved_objects: [
        found('a'),
        { id: 'b', type: 'action', error: { statusCode: 404, error: 'Not Found', message: 'x' } },
      ],
    } as never);

    await expect(ensureConnectorsUsable({ context, ids: ['a', 'b'] })).rejects.toMatchObject({
      message: 'Unable to use connector "b"',
      output: { statusCode: 403 },
      data: { connectorId: 'b' },
    });
    expect(scoped.authorizeObjectAccess).not.toHaveBeenCalled();
  });

  it('refuses a connector that bulkGet reports as forbidden', async () => {
    const { context, unsecuredSavedObjectsClient } = setup();
    unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
      saved_objects: [
        { id: 'a', type: 'action', error: { statusCode: 403, error: 'Forbidden', message: 'x' } },
      ],
    } as never);

    await expect(ensureConnectorsUsable({ context, ids: ['a'] })).rejects.toMatchObject({
      message: 'Unable to use connector "a"',
      output: { statusCode: 403 },
      data: { connectorId: 'a' },
    });
  });

  it('rethrows an error item that is not a 404 or a 403', async () => {
    const { context, unsecuredSavedObjectsClient } = setup();
    const error = { statusCode: 400, error: 'Bad Request', message: 'bad id' };
    unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
      saved_objects: [{ id: 'a', type: 'action', error }],
    } as never);

    await expect(ensureConnectorsUsable({ context, ids: ['a'] })).rejects.toBe(error);
  });

  it('skips in-memory connectors', async () => {
    const { context, scoped, unsecuredSavedObjectsClient, authorization } = setup({
      inMemoryConnectors: [{ id: 'preconfigured' }],
    });
    unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
      saved_objects: [found('a')],
    } as never);
    scoped.authorizeObjectAccess.mockResolvedValue(new Map([['a', { status: 'allowed' }]]));

    await expect(
      ensureConnectorsUsable({ context, ids: ['preconfigured', 'a'] })
    ).resolves.toBeUndefined();

    expect(unsecuredSavedObjectsClient.bulkGet).toHaveBeenCalledWith([{ type: 'action', id: 'a' }]);
    expect(authorization.ensureAuthorized).toHaveBeenCalledTimes(1);
  });

  it('makes no call when every connector is in memory', async () => {
    const { context, unsecuredSavedObjectsClient } = setup({
      inMemoryConnectors: [{ id: 'preconfigured' }],
    });

    await expect(
      ensureConnectorsUsable({ context, ids: ['preconfigured'] })
    ).resolves.toBeUndefined();

    expect(unsecuredSavedObjectsClient.bulkGet).not.toHaveBeenCalled();
  });

  it('refuses with a connector of the type when the privilege check gives 403', async () => {
    const { context, unsecuredSavedObjectsClient, authorization } = setup();
    unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
      saved_objects: [found('a'), found('b', '.type-b')],
    } as never);
    authorization.ensureAuthorized.mockImplementation(async ({ actionTypeId }) => {
      if (actionTypeId === '.type-b') {
        throw Boom.forbidden('no');
      }
    });

    await expect(ensureConnectorsUsable({ context, ids: ['a', 'b'] })).rejects.toMatchObject({
      data: { connectorId: 'b' },
    });
  });

  it('rethrows a privilege error that is not a 403', async () => {
    const { context, unsecuredSavedObjectsClient, authorization } = setup();
    unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
      saved_objects: [found('a')],
    } as never);
    authorization.ensureAuthorized.mockRejectedValue(new Error('boom'));

    await expect(ensureConnectorsUsable({ context, ids: ['a'] })).rejects.toThrow('boom');
  });

  it.each([['not_found'], ['forbidden']])('refuses an OLS decision %s', async (status) => {
    const { context, scoped, unsecuredSavedObjectsClient } = setup();
    unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
      saved_objects: [found('a'), found('b')],
    } as never);
    scoped.authorizeObjectAccess.mockResolvedValue(
      new Map([
        ['a', { status: 'allowed' }],
        ['b', { status, operation: 'execute' } as never],
      ])
    );

    await expect(ensureConnectorsUsable({ context, ids: ['a', 'b'] })).rejects.toMatchObject({
      output: { statusCode: 403 },
      data: { connectorId: 'b' },
    });
  });

  it('does nothing when authz.ols is null', async () => {
    const { context, unsecuredSavedObjectsClient } = setup({ enabled: false });

    await ensureConnectorsUsable({ context, ids: ['a'] });

    expect(unsecuredSavedObjectsClient.bulkGet).not.toHaveBeenCalled();
  });

  it('does nothing when OLS is not enforced', async () => {
    const { context, unsecuredSavedObjectsClient } = setup({ enforced: false });

    await ensureConnectorsUsable({ context, ids: ['a'] });

    expect(unsecuredSavedObjectsClient.bulkGet).not.toHaveBeenCalled();
  });

  it('does nothing for an empty list', async () => {
    const { context, unsecuredSavedObjectsClient } = setup();

    await ensureConnectorsUsable({ context, ids: [] });

    expect(unsecuredSavedObjectsClient.bulkGet).not.toHaveBeenCalled();
  });

  it('propagates a reader error', async () => {
    const { context, unsecuredSavedObjectsClient } = setup();
    unsecuredSavedObjectsClient.bulkGet.mockResolvedValue({
      saved_objects: [found('a')],
    } as never);
    mockRead.mockRejectedValue(new Error('down'));

    await expect(ensureConnectorsUsable({ context, ids: ['a'] })).rejects.toThrow('down');
  });
});
