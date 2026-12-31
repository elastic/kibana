/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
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

const createContext = ({
  enabled = true,
  spaceId,
  withSpaces = true,
}: { enabled?: boolean; spaceId?: string; withSpaces?: boolean } = {}) => {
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
      spaces: withSpaces ? { getSpaceId: jest.fn().mockReturnValue('request-space') } : undefined,
    },
    ols,
    scoped,
  };
};

describe('getConnectorSpaceId', () => {
  it('prefers the explicit space, then the request space, then the default space', () => {
    expect(getConnectorSpaceId(createContext({ spaceId: 'explicit' }).context)).toBe('explicit');
    expect(getConnectorSpaceId(createContext().context)).toBe('request-space');
    expect(getConnectorSpaceId(createContext({ withSpaces: false }).context)).toBe('default');
  });
});

describe('ensureConnectorOperation', () => {
  it('does nothing while object-level security is disabled', async () => {
    const { context, scoped } = createContext({ enabled: false });

    await ensureConnectorOperation(context, {
      connector: { id: 'c1', acl: ACL },
      operation: 'execute',
    });

    expect(scoped.authorizeObjectAccess).not.toHaveBeenCalled();
  });

  it('decides the operation in the connector space, with one OLS call', async () => {
    const { context, scoped } = createContext({ spaceId: 'override-space' });
    scoped.authorizeObjectAccess.mockResolvedValue(new Map([['c1', { status: 'allowed' }]]));

    await ensureConnectorOperation(context, {
      connector: { id: 'c1', acl: ACL },
      operation: 'edit',
    });

    expect(scoped.authorizeObjectAccess).toHaveBeenCalledTimes(1);
    expect(scoped.authorizeObjectAccess).toHaveBeenCalledWith({
      type: 'action',
      spaceId: 'override-space',
      operation: 'edit',
      objects: [{ id: 'c1', acl: ACL }],
    });
    expect(scoped.ensureObjectAccess).not.toHaveBeenCalled();
    expect(scoped.getPermissions).not.toHaveBeenCalled();
  });

  it('forwards the display name of a stored connector, when it has one', async () => {
    const { context, scoped } = createContext();
    scoped.authorizeObjectAccess.mockResolvedValue(new Map([['c1', { status: 'allowed' }]]));

    await ensureConnectorOperation(context, {
      connector: { id: 'c1', acl: ACL, attributes: { name: 'My connector' } },
      operation: 'execute',
    });

    expect(scoped.authorizeObjectAccess).toHaveBeenCalledWith(
      expect.objectContaining({ objects: [{ id: 'c1', name: 'My connector', acl: ACL }] })
    );
  });

  it('forwards only the id, the ACL and the name of a stored connector', async () => {
    const { context, scoped } = createContext();
    scoped.authorizeObjectAccess.mockResolvedValue(new Map([['c1', { status: 'allowed' }]]));
    const stored = {
      id: 'c1',
      acl: ACL,
      type: 'action',
      version: 'WzEsMV0=',
      attributes: {
        name: 'My connector',
        config: { url: 'https://example.test' },
        secrets: { apiKey: 'secret' },
      },
    };

    await ensureConnectorOperation(context, { connector: stored, operation: 'delete' });

    const [{ objects }] = scoped.authorizeObjectAccess.mock.calls[0];
    expect(objects).toEqual([{ id: 'c1', name: 'My connector', acl: ACL }]);
    expect(Object.keys(objects[0]).sort()).toEqual(['acl', 'id', 'name']);
    expect(JSON.stringify(objects)).not.toContain('secret');
  });

  it('leaves the name out when the connector has none', async () => {
    const { context, scoped } = createContext();
    scoped.authorizeObjectAccess.mockResolvedValue(new Map([['c1', { status: 'allowed' }]]));

    await ensureConnectorOperation(context, {
      connector: { id: 'c1', acl: ACL, attributes: {} },
      operation: 'delete',
    });

    const [{ objects }] = scoped.authorizeObjectAccess.mock.calls[0];
    expect(Object.keys(objects[0]).sort()).toEqual(['acl', 'id']);
  });

  it('reports a connector the caller cannot view as missing', async () => {
    const { context, scoped } = createContext();
    scoped.authorizeObjectAccess.mockResolvedValue(new Map([['c1', { status: 'not_found' }]]));

    const error = await ensureConnectorOperation(context, {
      connector: { id: 'c1', acl: ACL },
      operation: 'execute',
    }).catch((e) => e);

    expect(SavedObjectsErrorHelpers.isNotFoundError(error)).toBe(true);
  });

  it('refuses a visible connector without enough access', async () => {
    const { context, scoped } = createContext();
    scoped.authorizeObjectAccess.mockResolvedValue(
      new Map([['c1', { status: 'forbidden', operation: 'edit' }]])
    );

    const error = await ensureConnectorOperation(context, {
      connector: { id: 'c1', acl: ACL },
      operation: 'edit',
    }).catch((e) => e);

    expect(Boom.isBoom(error, 403)).toBe(true);
  });
});

describe('ensureConnectorsOperation', () => {
  it('makes no call for an empty list', async () => {
    const { context, ols, scoped } = createContext();

    await ensureConnectorsOperation(context, { connectors: [], operation: 'execute' });

    expect(ols.asScoped).not.toHaveBeenCalled();
    expect(scoped.authorizeObjectAccess).not.toHaveBeenCalled();
  });

  it('fails on the first denied connector', async () => {
    const { context, scoped } = createContext();
    scoped.authorizeObjectAccess.mockResolvedValue(
      new Map([
        ['c1', { status: 'allowed' }],
        ['c2', { status: 'forbidden', operation: 'edit' }],
        ['c3', { status: 'not_found' }],
      ])
    );

    const error = await ensureConnectorsOperation(context, {
      connectors: [{ id: 'c1' }, { id: 'c2', acl: ACL }, { id: 'c3', acl: ACL }],
      operation: 'execute',
    }).catch((e) => e);

    expect(Boom.isBoom(error, 403)).toBe(true);
    expect(scoped.authorizeObjectAccess).toHaveBeenCalledTimes(1);
  });
});

describe('operationForAuthMode', () => {
  it('needs execute for a per-user flow, which acts for the caller only', () => {
    expect(operationForAuthMode('per-user')).toBe('execute');
  });

  it('needs edit for a shared flow and when the mode is not stored', () => {
    expect(operationForAuthMode('shared')).toBe('edit');
    expect(operationForAuthMode(undefined)).toBe('edit');
  });
});
