/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  elasticsearchServiceMock,
  httpServerMock,
  securityServiceMock,
} from '@kbn/core/server/mocks';
import type { StoredAcl } from '@kbn/ols';
import type { ActionsClientContext } from '../../../../actions_client';
import { getRestrictedConnectorIds } from './get_restricted_connector_ids';

const mockRead = jest.fn();
jest.mock('../../../../lib/connector_acl_reader', () => ({
  createConnectorAclReader: jest.fn(() => mockRead),
}));

const acl = (access: string): StoredAcl => ({
  version: [1],
  owner: { type: ['user'], id: ['u'] },
  general: { access: [access] },
  entries: [],
});

const setup = ({
  enabled = true,
  enforced = true,
  inMemoryConnectors = [] as Array<{ id: string }>,
  spaceId,
}: {
  enabled?: boolean;
  enforced?: boolean;
  inMemoryConnectors?: Array<{ id: string }>;
  spaceId?: string;
} = {}) => {
  const securityService = securityServiceMock.createStart();
  const ols = securityServiceMock.createOls();
  ols.asScoped.mockReturnValue({ ...securityServiceMock.createScopedOls(), enabled: enforced });
  securityService.authz.ols = enabled ? ols : null;
  return {
    request: httpServerMock.createKibanaRequest(),
    securityService,
    spaceId,
    spaces: { getSpaceId: jest.fn().mockReturnValue('request-space') },
    inMemoryConnectors,
    scopedClusterClient: elasticsearchServiceMock.createScopedClusterClient(),
  } as unknown as ActionsClientContext;
};

describe('getRestrictedConnectorIds', () => {
  beforeEach(() => {
    mockRead.mockReset();
  });

  it('classifies by general access', async () => {
    mockRead.mockResolvedValue(
      new Map([
        ['none', acl('none')],
        ['use', acl('use')],
        ['edit', acl('edit')],
        ['no-acl', undefined],
      ])
    );

    await expect(
      getRestrictedConnectorIds({
        context: setup(),
        ids: ['none', 'use', 'edit', 'no-acl'],
      })
    ).resolves.toEqual(['none']);
  });

  it('does not count a missing connector as restricted', async () => {
    mockRead.mockResolvedValue(new Map());

    await expect(getRestrictedConnectorIds({ context: setup(), ids: ['gone'] })).resolves.toEqual(
      []
    );
  });

  it('reads in the context space, else the request space', async () => {
    mockRead.mockResolvedValue(new Map());

    await getRestrictedConnectorIds({ context: setup({ spaceId: 'context-space' }), ids: ['a'] });
    await getRestrictedConnectorIds({ context: setup(), ids: ['a'] });

    expect(mockRead.mock.calls).toEqual([
      [{ spaceId: 'context-space', ids: ['a'] }],
      [{ spaceId: 'request-space', ids: ['a'] }],
    ]);
  });

  it('does not read in-memory connectors', async () => {
    await expect(
      getRestrictedConnectorIds({
        context: setup({ inMemoryConnectors: [{ id: 'preconfigured' }] }),
        ids: ['preconfigured'],
      })
    ).resolves.toEqual([]);
    expect(mockRead).not.toHaveBeenCalled();
  });

  it('does not read when authz.ols is null', async () => {
    await expect(
      getRestrictedConnectorIds({ context: setup({ enabled: false }), ids: ['a'] })
    ).resolves.toEqual([]);
    expect(mockRead).not.toHaveBeenCalled();
  });

  it('does not read when OLS is not enforced', async () => {
    await expect(
      getRestrictedConnectorIds({ context: setup({ enforced: false }), ids: ['a'] })
    ).resolves.toEqual([]);
    expect(mockRead).not.toHaveBeenCalled();
  });

  it('reads duplicates once', async () => {
    mockRead.mockResolvedValue(new Map([['a', acl('none')]]));

    await expect(getRestrictedConnectorIds({ context: setup(), ids: ['a', 'a'] })).resolves.toEqual(
      ['a']
    );
    expect(mockRead).toHaveBeenCalledWith({ spaceId: 'request-space', ids: ['a'] });
  });

  it('rejects when the read fails', async () => {
    mockRead.mockRejectedValue(new Error('down'));

    await expect(getRestrictedConnectorIds({ context: setup(), ids: ['a'] })).rejects.toThrow(
      'down'
    );
  });
});
