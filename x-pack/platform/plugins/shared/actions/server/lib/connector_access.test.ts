/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, securityServiceMock } from '@kbn/core/server/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { StoredAcl } from '@kbn/ols';
import {
  ensureConnectorOperation,
  ensureConnectorsOperation,
  getConnectorSpaceId,
  operationForAuthMode,
} from './connector_access';

const ACL: StoredAcl = {
  version: [1],
  owner: { type: ['user'], id: ['u_owner'] },
  general: { access: ['none'] },
  entries: [],
};

describe('ensureConnectorOperation', () => {
  const createContext = ({
    enabled = true,
    spaceId,
  }: { enabled?: boolean; spaceId?: string } = {}) => {
    const securityService = securityServiceMock.createStart();
    const scoped = securityServiceMock.createScopedOls();
    const ols = securityServiceMock.createOls();
    ols.asScoped.mockReturnValue(scoped);
    securityService.authz.ols = enabled ? ols : null;
    return {
      context: {
        request: httpServerMock.createKibanaRequest(),
        securityService,
        spaceId,
        spaces: { getSpaceId: jest.fn().mockReturnValue('request-space') },
      },
      scoped,
    };
  };

  it('does nothing while object-level security is disabled', async () => {
    const { context, scoped } = createContext({ enabled: false });

    await ensureConnectorOperation(context, { id: 'c1', acl: ACL, operation: 'execute' });

    expect(scoped.authorizeObjectAccess).not.toHaveBeenCalled();
  });

  it('decides the operation in the connector space', async () => {
    const { context, scoped } = createContext({ spaceId: 'override-space' });
    scoped.authorizeObjectAccess.mockResolvedValue(new Map([['c1', { status: 'allowed' }]]));

    await ensureConnectorOperation(context, { id: 'c1', acl: ACL, operation: 'edit' });

    expect(scoped.authorizeObjectAccess).toHaveBeenCalledWith({
      type: 'action',
      spaceId: 'override-space',
      operation: 'edit',
      objects: [{ id: 'c1', acl: ACL }],
    });
  });

  it('reports a connector the caller cannot view as missing', async () => {
    const { context, scoped } = createContext();
    scoped.authorizeObjectAccess.mockResolvedValue(new Map([['c1', { status: 'not_found' }]]));

    const error = await ensureConnectorOperation(context, {
      id: 'c1',
      acl: ACL,
      operation: 'execute',
    }).catch((e) => e);

    expect(SavedObjectsErrorHelpers.isNotFoundError(error)).toBe(true);
  });

  it('reports a missing permission on a visible connector as forbidden', async () => {
    const { context, scoped } = createContext();
    scoped.authorizeObjectAccess.mockResolvedValue(
      new Map([['c1', { status: 'forbidden', operation: 'delete' }]])
    );

    await expect(
      ensureConnectorOperation(context, { id: 'c1', acl: ACL, operation: 'delete' })
    ).rejects.toMatchObject({
      output: { statusCode: 403 },
      message: 'Unable to delete connector: missing "delete" permission',
    });
  });

  it('decides several connectors at once, and fails on the first denied one', async () => {
    const { context, scoped } = createContext();
    scoped.authorizeObjectAccess.mockResolvedValue(
      new Map([
        ['c1', { status: 'allowed' }],
        ['c2', { status: 'forbidden', operation: 'execute' }],
      ])
    );
    const connectors = [
      { id: 'c1', acl: ACL },
      { id: 'c2', acl: ACL },
    ];

    await expect(
      ensureConnectorsOperation(context, { connectors, operation: 'execute' })
    ).rejects.toMatchObject({ output: { statusCode: 403 } });
    expect(scoped.authorizeObjectAccess).toHaveBeenCalledTimes(1);
    expect(scoped.authorizeObjectAccess).toHaveBeenCalledWith(
      expect.objectContaining({ objects: connectors })
    );
  });

  it('makes no decision for an empty list', async () => {
    const { context, scoped } = createContext();

    await ensureConnectorsOperation(context, { connectors: [], operation: 'execute' });

    expect(scoped.authorizeObjectAccess).not.toHaveBeenCalled();
  });
});

describe('getConnectorSpaceId', () => {
  it('prefers the explicit space, then the request space, then the default space', () => {
    const request = httpServerMock.createKibanaRequest();
    const spaces = { getSpaceId: jest.fn().mockReturnValue('request-space') };

    expect(getConnectorSpaceId({ request, spaces, spaceId: 'explicit' })).toBe('explicit');
    expect(getConnectorSpaceId({ request, spaces })).toBe('request-space');
    expect(getConnectorSpaceId({ request })).toBe('default');
  });
});

describe('operationForAuthMode', () => {
  it('needs only use for per-user flows, and edit for shared credentials', () => {
    expect(operationForAuthMode('per-user')).toBe('execute');
    expect(operationForAuthMode('shared')).toBe('edit');
    expect(operationForAuthMode(undefined)).toBe('edit');
  });
});
