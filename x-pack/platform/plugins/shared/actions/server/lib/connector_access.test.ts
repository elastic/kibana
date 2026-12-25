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
  getConnectorOls,
  getConnectorSpaceId,
} from './connector_access';

const ACL: StoredAcl = {
  version: [1],
  owner: { type: ['user'], id: ['u'] },
  general: { access: ['none'] },
  entries: [],
};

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
  it('is undefined when authz.ols is null', () => {
    expect(getConnectorOls(setup({ enabled: false }).context)).toBeUndefined();
  });

  it('is undefined when OLS is not enforced for the request', () => {
    expect(getConnectorOls(setup({ enforced: false }).context)).toBeUndefined();
  });

  it('returns the scoped service otherwise', () => {
    const { context, scoped } = setup();
    expect(getConnectorOls(context)).toBe(scoped);
  });
});

describe('getConnectorSpaceId', () => {
  it('uses the context space first', () => {
    const { context } = setup();
    expect(getConnectorSpaceId({ ...context, spaceId: 'context-space' })).toBe('context-space');
  });

  it('then the request space', () => {
    const { context } = setup();
    expect(getConnectorSpaceId(context)).toBe('request-space');
  });

  it('then the default space', () => {
    const { context } = setup();
    expect(getConnectorSpaceId({ request: context.request })).toBe('default');
  });
});

describe('authorizeConnectorsExecute', () => {
  it('does not read when OLS is off or not enforced', async () => {
    for (const options of [{ enabled: false }, { enforced: false }]) {
      const { context, readConnectorAcls } = setup(options);
      await expect(authorizeConnectorsExecute(context, { ids: ['a'] })).resolves.toEqual(new Map());
      expect(readConnectorAcls).not.toHaveBeenCalled();
    }
  });

  it('does not read for an empty list', async () => {
    const { context, readConnectorAcls } = setup();
    await expect(authorizeConnectorsExecute(context, { ids: [] })).resolves.toEqual(new Map());
    expect(readConnectorAcls).not.toHaveBeenCalled();
  });

  it('returns the decisions for the stored ACLs in the connector space', async () => {
    const { context, scoped, readConnectorAcls } = setup();
    readConnectorAcls.mockResolvedValue(new Map([['a', ACL]]));
    scoped.authorizeObjectAccess.mockResolvedValue(new Map([['a', { status: 'allowed' }]]));

    const decisions = await authorizeConnectorsExecute(context, { ids: ['a'] });

    expect(readConnectorAcls).toHaveBeenCalledWith({ spaceId: 'request-space', ids: ['a'] });
    expect(scoped.authorizeObjectAccess).toHaveBeenCalledWith({
      type: 'action',
      spaceId: 'request-space',
      operation: 'execute',
      objects: [{ id: 'a', acl: ACL }],
    });
    expect(decisions.get('a')).toEqual({ status: 'allowed' });
  });

  it('passes through not_found and forbidden decisions', async () => {
    const { context, scoped, readConnectorAcls } = setup();
    readConnectorAcls.mockResolvedValue(
      new Map([
        ['a', ACL],
        ['b', ACL],
      ])
    );
    scoped.authorizeObjectAccess.mockResolvedValue(
      new Map([
        ['a', { status: 'not_found' }],
        ['b', { status: 'forbidden', operation: 'execute' }],
      ])
    );

    const decisions = await authorizeConnectorsExecute(context, { ids: ['a', 'b'] });

    expect(decisions.get('a')).toEqual({ status: 'not_found' });
    expect(decisions.get('b')).toEqual({ status: 'forbidden', operation: 'execute' });
  });

  it('marks a connector without a document as not_found', async () => {
    const { context, scoped, readConnectorAcls } = setup();
    readConnectorAcls.mockResolvedValue(new Map());
    scoped.authorizeObjectAccess.mockResolvedValue(new Map());

    const decisions = await authorizeConnectorsExecute(context, { ids: ['gone'] });

    expect(decisions.get('gone')).toEqual({ status: 'not_found' });
  });
});
