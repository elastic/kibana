/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ObjectType } from '@kbn/config-schema';
import { kibanaResponseFactory } from '@kbn/core/server';
import { coreMock, httpServerMock, httpServiceMock } from '@kbn/core/server/mocks';
import { DEFAULT_RULE_PROFILE_API_ROUTE } from '../../common/api_paths';
import type { BoostRule } from '../../common/types';
import { MAX_NAME_LENGTH } from '../../common/validation';
import { registerSaveRoutes } from './save_routes';

const DEFAULT_RULE: BoostRule = {
  name: 'default_indices',
  index_pattern: '*',
  boost_profile: 'default_indices_standard',
  priority: 0,
  is_builtin: true,
};

const CUSTOM_RULE: BoostRule = {
  name: 'catalog',
  index_pattern: 'catalog-*',
  boost_profile: 'catalog-fast',
  priority: 10,
  is_builtin: false,
};

interface EsRequest {
  method: string;
  path: string;
  body?: unknown;
}

const setup = () => {
  const router = httpServiceMock.createRouter();
  registerSaveRoutes(router);
  const route = router.put.mock.calls.find(([{ path }]) => path === DEFAULT_RULE_PROFILE_API_ROUTE);
  if (!route) {
    throw new Error('Expected the route that saves the profile of a default rule');
  }
  const [config, handler] = route;
  const bodySchema = (config.validate as { body: ObjectType }).body;

  const core = coreMock.createRequestHandlerContext();
  const putRequests: EsRequest[] = [];
  core.elasticsearch.client.asCurrentUser.transport.request.mockImplementation(async (params) => {
    const esRequest = params as EsRequest;
    if (esRequest.method === 'PUT') {
      putRequests.push(esRequest);
      return {};
    }
    return Object.fromEntries([DEFAULT_RULE, CUSTOM_RULE].map((rule) => [rule.name, rule]));
  });

  const saveProfile = (name: string, profileName: string) =>
    handler(
      coreMock.createCustomRequestHandlerContext({ core }),
      httpServerMock.createKibanaRequest({
        method: 'put',
        params: { name },
        body: { boost_profile: profileName },
      }),
      kibanaResponseFactory
    );
  return { bodySchema, saveProfile, putRequests };
};

describe('PUT the profile of a default rule', () => {
  it('rejects an empty or over-long profile name', () => {
    const { bodySchema } = setup();

    expect(() => bodySchema.validate({ boost_profile: '' })).toThrow();
    expect(() => bodySchema.validate({ boost_profile: 'a'.repeat(MAX_NAME_LENGTH + 1) })).toThrow();
    expect(() => bodySchema.validate({})).toThrow();
    expect(bodySchema.validate({ boost_profile: 'archive-cheap' })).toEqual({
      boost_profile: 'archive-cheap',
    });
  });

  it('saves the rule as it is with only the profile changed', async () => {
    const { saveProfile, putRequests } = setup();

    const response = await saveProfile(DEFAULT_RULE.name, 'archive-cheap');

    expect(response.status).toBe(200);
    expect(putRequests).toEqual([
      {
        method: 'PUT',
        path: '/_boost/rule/default_indices',
        body: { index_pattern: '*', priority: 0, boost_profile: 'archive-cheap' },
      },
    ]);
  });

  it('answers not found for a rule that does not exist', async () => {
    const { saveProfile, putRequests } = setup();

    const response = await saveProfile('missing', 'archive-cheap');

    expect(response.status).toBe(404);
    expect(putRequests).toEqual([]);
  });

  it('answers bad request for a rule that is not a default rule', async () => {
    const { saveProfile, putRequests } = setup();

    const response = await saveProfile(CUSTOM_RULE.name, 'archive-cheap');

    expect(response.status).toBe(400);
    expect(response.payload).toEqual({
      message: `Boost rule [${CUSTOM_RULE.name}] is not a default rule`,
    });
    expect(putRequests).toEqual([]);
  });
});
