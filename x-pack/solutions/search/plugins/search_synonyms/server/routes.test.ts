/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { kibanaResponseFactory } from '@kbn/core/server';
import {
  coreMock,
  httpServerMock,
  httpServiceMock,
  loggingSystemMock,
  securityServiceMock,
} from '@kbn/core/server/mocks';
import { APIRoutes } from '../common/api_routes';
import { defineRoutes } from './routes';

const setup = () => {
  const router = httpServiceMock.createRouter();
  const logger = loggingSystemMock.createLogger();
  const core = coreMock.createRequestHandlerContext();
  const context = coreMock.createCustomRequestHandlerContext({ core });
  const client = core.elasticsearch.client.asCurrentUser;

  defineRoutes({ router, logger });

  return { router, core, context, client };
};

describe('Synonyms route guards', () => {
  const listRequest = httpServerMock.createKibanaRequest({
    method: 'get',
    path: APIRoutes.SYNONYM_SETS,
    query: { from: 0, size: 10 },
  });

  it('returns 502 before checking privileges when the current user is unavailable', async () => {
    const { router, core, context, client } = setup();
    core.security.authc.getCurrentUser.mockReturnValue(null);
    const [[, handler]] = router.get.mock.calls;

    const response = await handler(context, listRequest, kibanaResponseFactory);

    expect(response.status).toBe(502);
    expect(client.security.hasPrivileges).not.toHaveBeenCalled();
    expect(client.synonyms.getSynonymsSets).not.toHaveBeenCalled();
  });

  it('returns 403 before calling Elasticsearch Synonyms when the cluster privilege is missing', async () => {
    const { router, core, context, client } = setup();
    core.security.authc.getCurrentUser.mockReturnValue(
      securityServiceMock.createMockAuthenticatedUser({ username: 'test-user' })
    );
    client.security.hasPrivileges.mockResolvedValue({
      username: 'test-user',
      has_all_requested: false,
      cluster: { manage_search_synonyms: false },
      index: {},
      application: {},
    });
    const [[, handler]] = router.get.mock.calls;

    const response = await handler(context, listRequest, kibanaResponseFactory);

    expect(response.status).toBe(403);
    expect(client.security.hasPrivileges).toHaveBeenCalledWith({
      cluster: ['manage_search_synonyms'],
    });
    expect(client.synonyms.getSynonymsSets).not.toHaveBeenCalled();
  });

  it('lists synonym sets through the scoped client when the cluster privilege is present', async () => {
    const { router, core, context, client } = setup();
    core.security.authc.getCurrentUser.mockReturnValue(
      securityServiceMock.createMockAuthenticatedUser({ username: 'test-user' })
    );
    client.security.hasPrivileges.mockResolvedValue({
      username: 'test-user',
      has_all_requested: true,
      cluster: { manage_search_synonyms: true },
      index: {},
      application: {},
    });
    client.synonyms.getSynonymsSets.mockResolvedValue({ count: 0, results: [] });
    const [[, handler]] = router.get.mock.calls;

    const response = await handler(context, listRequest, kibanaResponseFactory);

    expect(response.status).toBe(200);
    expect(client.synonyms.getSynonymsSets).toHaveBeenCalledWith({ from: 0, size: 10 });
  });

  it.each([false, true])('checks the set-deletion cluster privilege (%s)', async (hasPrivilege) => {
    const { router, core, context, client } = setup();
    core.security.authc.getCurrentUser.mockReturnValue(
      securityServiceMock.createMockAuthenticatedUser({ username: 'test-user' })
    );
    client.security.hasPrivileges.mockResolvedValue({
      username: 'test-user',
      has_all_requested: hasPrivilege,
      cluster: { manage_search_synonyms: hasPrivilege },
      index: {},
      application: {},
    });
    client.synonyms.deleteSynonym.mockResolvedValue({ acknowledged: true });
    const [[configuration, handler]] = router.delete.mock.calls;
    const request = httpServerMock.createKibanaRequest({
      method: 'delete',
      path: APIRoutes.SYNONYM_SET_ID,
      params: { synonymsSetId: 'test-set' },
    });

    const response = await handler(context, request, kibanaResponseFactory);

    expect(configuration.security).toEqual({ authz: { requiredPrivileges: ['manage_synonyms'] } });
    expect(client.security.hasPrivileges).toHaveBeenCalledWith({
      cluster: ['manage_search_synonyms'],
    });
    expect(response.status).toBe(hasPrivilege ? 200 : 403);
    if (hasPrivilege) {
      expect(client.synonyms.deleteSynonym).toHaveBeenCalledWith({ id: 'test-set' });
    } else {
      expect(client.synonyms.deleteSynonym).not.toHaveBeenCalled();
    }
  });
});
