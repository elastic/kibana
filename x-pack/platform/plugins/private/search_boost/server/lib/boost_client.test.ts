/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import {
  createBoostRule,
  deleteBoostProfile,
  deleteBoostRule,
  getBoostProfiles,
  getBoostRules,
  hasBoostProfile,
  hasBoostRule,
  putBoostProfile,
  putBoostRule,
} from './boost_client';

const responseError = (statusCode: number) =>
  new errors.ResponseError({
    statusCode,
    body: { error: { type: 'resource_not_found_exception' } },
    headers: {},
    warnings: [],
    meta: {} as errors.ResponseError['meta']['meta'],
  });

describe('boost client', () => {
  it('lists the profiles, with `prewarm` and `pinned` as booleans', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    const dataStreamsProfile = {
      name: 'recent',
      type: 'data_streams',
      is_builtin: false,
      recent: { min_boost: 1, max_boost: 5, max_age: '1d' },
      standard: { min_boost: 1, max_boost: 2, max_age: '7d' },
      background: { min_boost: 1, max_boost: 1 },
    };
    client.transport.request.mockResolvedValue({
      fast: {
        name: 'fast',
        type: 'indices',
        is_builtin: false,
        min_boost: 1,
        max_boost: 5,
        availability: 'base',
        prewarm: 'true',
        pinned: 'false',
      },
      recent: dataStreamsProfile,
    });

    expect(await getBoostProfiles(client)).toEqual([
      {
        name: 'fast',
        type: 'indices',
        is_builtin: false,
        min_boost: 1,
        max_boost: 5,
        availability: 'base',
        prewarm: true,
        pinned: false,
      },
      dataStreamsProfile,
    ]);
    expect(client.transport.request).toHaveBeenCalledWith({
      method: 'GET',
      path: '/_boost/profile',
    });
  });

  it('keeps `prewarm` and `pinned` when Elasticsearch already returns booleans', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    const profile = {
      name: 'fast',
      type: 'indices',
      is_builtin: false,
      min_boost: 1,
      max_boost: 5,
      availability: 'base',
      prewarm: false,
      pinned: true,
    };
    client.transport.request.mockResolvedValue({ fast: profile });

    expect(await getBoostProfiles(client)).toEqual([profile]);
  });

  it('leaves out `availability`, `prewarm` and `pinned` when Elasticsearch does', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    const profile = {
      name: 'fast',
      type: 'indices',
      is_builtin: false,
      min_boost: 1,
      max_boost: 5,
    };
    client.transport.request.mockResolvedValue({ fast: profile });

    expect(await getBoostProfiles(client)).toStrictEqual([profile]);
  });

  it('lists the rules', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    const rule = {
      name: 'logs',
      index_pattern: 'logs-*',
      boost_profile: 'recent',
      priority: 0,
      is_builtin: false,
    };
    client.transport.request.mockResolvedValue({ logs: rule });

    expect(await getBoostRules(client)).toEqual([rule]);
    expect(client.transport.request).toHaveBeenCalledWith({ method: 'GET', path: '/_boost/rule' });
  });

  it('deletes a rule and a profile, encoding their names', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();

    await deleteBoostRule(client, 'logs/#1');
    await deleteBoostProfile(client, 'recent');

    expect(client.transport.request).toHaveBeenCalledWith({
      method: 'DELETE',
      path: '/_boost/rule/logs%2F%231',
    });
    expect(client.transport.request).toHaveBeenCalledWith({
      method: 'DELETE',
      path: '/_boost/profile/recent',
    });
  });

  it('says whether a profile exists', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    client.transport.request.mockResolvedValueOnce({});
    client.transport.request.mockRejectedValueOnce(responseError(404));

    expect(await hasBoostProfile(client, 'logs@custom')).toBe(true);
    expect(await hasBoostProfile(client, 'missing')).toBe(false);
    expect(client.transport.request).toHaveBeenCalledWith({
      method: 'GET',
      path: '/_boost/profile/logs%40custom',
    });
  });

  it('says whether a rule exists', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    client.transport.request.mockResolvedValueOnce({});
    client.transport.request.mockRejectedValueOnce(responseError(404));

    expect(await hasBoostRule(client, 'logs@custom')).toBe(true);
    expect(await hasBoostRule(client, 'missing')).toBe(false);
    expect(client.transport.request).toHaveBeenCalledWith({
      method: 'GET',
      path: '/_boost/rule/logs%40custom',
    });
  });

  it('passes on other errors when checking whether a profile exists', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    const error = responseError(403);
    client.transport.request.mockRejectedValue(error);

    await expect(hasBoostProfile(client, 'fast')).rejects.toBe(error);
  });

  it('puts a profile under its name, without the name in the body', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();

    await putBoostProfile(client, {
      name: 'fast',
      type: 'indices',
      min_boost: 1,
      max_boost: 5,
      availability: 'base',
      prewarm: true,
      pinned: false,
    });

    expect(client.transport.request).toHaveBeenCalledWith({
      method: 'PUT',
      path: '/_boost/profile/fast',
      body: {
        type: 'indices',
        min_boost: 1,
        max_boost: 5,
        availability: 'base',
        prewarm: true,
        pinned: false,
      },
    });
  });

  it('creates a rule with its name in the body', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    const rule = { name: 'logs', index_pattern: 'logs-*', boost_profile: 'recent', priority: 5 };

    await createBoostRule(client, rule);

    expect(client.transport.request).toHaveBeenCalledWith({
      method: 'POST',
      path: '/_boost/rule',
      body: rule,
    });
  });

  it('puts a rule under its name, without the name in the body', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();

    await putBoostRule(client, {
      name: 'logs',
      index_pattern: 'logs-*',
      boost_profile: 'recent',
      priority: 5,
    });

    expect(client.transport.request).toHaveBeenCalledWith({
      method: 'PUT',
      path: '/_boost/rule/logs',
      body: { index_pattern: 'logs-*', boost_profile: 'recent', priority: 5 },
    });
  });
});
