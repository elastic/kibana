/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, securityServiceMock } from '@kbn/core/server/mocks';
import type { StoredAcl } from '@kbn/ols';
import {
  authorizeConnectorsExecute,
  ensureConnectorsExecutable,
  getConnectorOls,
  getConnectorSpaceId,
} from './connector_access';

const ACL: StoredAcl = {
  version: [1],
  owner: { type: ['user'], id: ['u1'] },
  general: { access: ['none'] },
  entries: [],
};

describe('connector access', () => {
  const setup = ({
    enabled = true,
    enforced = true,
  }: { enabled?: boolean; enforced?: boolean } = {}) => {
    const securityService = securityServiceMock.createStart();
    const scoped = { ...securityServiceMock.createScopedOls(), enabled: enforced };
    const ols = securityServiceMock.createOls();
    ols.asScoped.mockReturnValue(scoped);
    securityService.authz.ols = enabled ? ols : null;
    const readConnectorAcls = jest.fn();
    const context = {
      request: httpServerMock.createKibanaRequest(),
      securityService,
      spaces: { getSpaceId: jest.fn().mockReturnValue('request-space') },
      readConnectorAcls,
    };
    return { context, scoped, readConnectorAcls };
  };

  describe('getConnectorOls', () => {
    it('returns undefined when object-level security is disabled', () => {
      const { context } = setup({ enabled: false });
      expect(getConnectorOls(context)).toBeUndefined();
    });

    it('returns undefined without a security service', () => {
      const { context } = setup();
      expect(getConnectorOls({ ...context, securityService: undefined })).toBeUndefined();
    });

    it('returns undefined when object-level security is not enforced', () => {
      const { context } = setup({ enforced: false });
      expect(getConnectorOls(context)).toBeUndefined();
    });

    it('returns the scoped service when enforced', () => {
      const { context, scoped } = setup();
      expect(getConnectorOls(context)).toBe(scoped);
    });
  });

  describe('getConnectorSpaceId', () => {
    it('prefers the context space, then the request space, then the default space', () => {
      const { context } = setup();
      expect(getConnectorSpaceId({ ...context, spaceId: 'context-space' })).toBe('context-space');
      expect(getConnectorSpaceId(context)).toBe('request-space');
      expect(getConnectorSpaceId({ request: context.request })).toBe('default');
    });
  });

  describe('authorizeConnectorsExecute', () => {
    it('reads nothing and returns no decisions when object-level security is off', async () => {
      const { context, readConnectorAcls } = setup({ enabled: false });

      await expect(
        authorizeConnectorsExecute(context, { connectors: [{ id: 'a' }] })
      ).resolves.toEqual(new Map());
      expect(readConnectorAcls).not.toHaveBeenCalled();
    });

    it('reads nothing for an empty list', async () => {
      const { context, scoped, readConnectorAcls } = setup();

      await expect(authorizeConnectorsExecute(context, { connectors: [] })).resolves.toEqual(
        new Map()
      );
      expect(readConnectorAcls).not.toHaveBeenCalled();
      expect(scoped.authorizeObjectAccess).not.toHaveBeenCalled();
    });

    it('decides execute with the stored ACLs in the connectors space', async () => {
      const { context, scoped, readConnectorAcls } = setup();
      readConnectorAcls.mockResolvedValue(new Map([['a', ACL]]));
      scoped.authorizeObjectAccess.mockResolvedValue(new Map([['a', { status: 'allowed' }]]));

      const decisions = await authorizeConnectorsExecute(
        { ...context, spaceId: 'context-space' },
        { connectors: [{ id: 'a', name: 'Connector A' }] }
      );

      expect(readConnectorAcls).toHaveBeenCalledWith({ spaceId: 'context-space', ids: ['a'] });
      expect(scoped.authorizeObjectAccess).toHaveBeenCalledWith({
        type: 'action',
        spaceId: 'context-space',
        operation: 'execute',
        objects: [{ id: 'a', name: 'Connector A', acl: ACL }],
      });
      expect(decisions.get('a')).toEqual({ status: 'allowed' });
    });

    it('marks a connector without a document as not found', async () => {
      const { context, scoped, readConnectorAcls } = setup();
      readConnectorAcls.mockResolvedValue(new Map([['a', undefined]]));
      scoped.authorizeObjectAccess.mockResolvedValue(new Map([['a', { status: 'allowed' }]]));

      const decisions = await authorizeConnectorsExecute(context, {
        connectors: [{ id: 'a' }, { id: 'gone' }],
      });

      expect(scoped.authorizeObjectAccess).toHaveBeenCalledWith(
        expect.objectContaining({ objects: [{ id: 'a', name: undefined, acl: undefined }] })
      );
      expect(decisions.get('gone')).toEqual({ status: 'not_found' });
      expect(decisions.get('a')).toEqual({ status: 'allowed' });
    });
  });

  describe('ensureConnectorsExecutable', () => {
    it('resolves when every connector is allowed', async () => {
      const { context, scoped, readConnectorAcls } = setup();
      readConnectorAcls.mockResolvedValue(new Map([['a', ACL]]));
      scoped.authorizeObjectAccess.mockResolvedValue(new Map([['a', { status: 'allowed' }]]));

      await expect(
        ensureConnectorsExecutable(context, { connectors: [{ id: 'a' }] })
      ).resolves.toBeUndefined();
    });

    it('resolves without reading when object-level security is off', async () => {
      const { context, readConnectorAcls } = setup({ enabled: false });

      await expect(
        ensureConnectorsExecutable(context, { connectors: [{ id: 'a' }] })
      ).resolves.toBeUndefined();
      expect(readConnectorAcls).not.toHaveBeenCalled();
    });

    it('throws a not found error (404) for a hidden connector', async () => {
      const { context, scoped, readConnectorAcls } = setup();
      readConnectorAcls.mockResolvedValue(new Map([['a', ACL]]));
      scoped.authorizeObjectAccess.mockResolvedValue(new Map([['a', { status: 'not_found' }]]));

      await expect(
        ensureConnectorsExecutable(context, { connectors: [{ id: 'a' }] })
      ).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });

    it('throws a forbidden error (403) for a visible connector without execute', async () => {
      const { context, scoped, readConnectorAcls } = setup();
      readConnectorAcls.mockResolvedValue(new Map([['a', ACL]]));
      scoped.authorizeObjectAccess.mockResolvedValue(
        new Map([['a', { status: 'forbidden', operation: 'execute' }]])
      );

      await expect(
        ensureConnectorsExecutable(context, { connectors: [{ id: 'a' }] })
      ).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
    });

    it('throws a not found error (404) for a connector without a document', async () => {
      const { context, scoped, readConnectorAcls } = setup();
      readConnectorAcls.mockResolvedValue(new Map());
      scoped.authorizeObjectAccess.mockResolvedValue(new Map());

      await expect(
        ensureConnectorsExecutable(context, { connectors: [{ id: 'gone' }] })
      ).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });

    it('resolves for an empty list', async () => {
      const { context, readConnectorAcls } = setup();

      await expect(
        ensureConnectorsExecutable(context, { connectors: [] })
      ).resolves.toBeUndefined();
      expect(readConnectorAcls).not.toHaveBeenCalled();
    });
  });
});
