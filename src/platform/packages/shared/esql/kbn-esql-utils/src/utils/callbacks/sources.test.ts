/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { coreMock, securityServiceMock } from '@kbn/core/public/mocks';
import type { ILicense } from '@kbn/licensing-types';
import { SOURCES_TYPES, SOURCES_AUTOCOMPLETE_ROUTE, SOURCES_BY_NAME_ROUTE } from '@kbn/esql-types';
import { getESQLSourcesByName, getIndicesList } from './sources';
import { sha256 } from '../sha256';

describe('getIndicesList', function () {
  it('should return also system indices with hidden flag on', async function () {
    const coreMockStartContract = coreMock.createStart();
    coreMockStartContract.http.get = jest.fn().mockResolvedValue([
      { name: '.system1', hidden: true, type: SOURCES_TYPES.INDEX },
      { name: 'logs', hidden: false, type: SOURCES_TYPES.INDEX },
    ]);

    const indices = await getIndicesList(coreMockStartContract, false);
    expect(indices).toStrictEqual([
      { name: '.system1', hidden: true, type: SOURCES_TYPES.INDEX },
      { name: 'logs', hidden: false, type: SOURCES_TYPES.INDEX },
    ]);

    expect(coreMockStartContract.http.get).toHaveBeenCalledWith(
      `${SOURCES_AUTOCOMPLETE_ROUTE}local`,
      { signal: undefined }
    );
  });

  it('should mark the time_series indices correctly', async function () {
    const coreMockStartContract = coreMock.createStart();
    coreMockStartContract.http.get = jest.fn().mockResolvedValue([
      { name: 'logs', hidden: false, type: SOURCES_TYPES.TIMESERIES },
      { name: 'metrics', hidden: false, type: SOURCES_TYPES.INDEX },
    ]);

    const indices = await getIndicesList(coreMockStartContract, false);
    expect(indices).toStrictEqual([
      { name: 'logs', hidden: false, type: SOURCES_TYPES.TIMESERIES },
      { name: 'metrics', hidden: false, type: SOURCES_TYPES.INDEX },
    ]);
  });

  it('should type correctly the aliases', async function () {
    const coreMockStartContract = coreMock.createStart();
    coreMockStartContract.http.get = jest.fn().mockResolvedValue([
      { name: 'alias1', hidden: false, type: SOURCES_TYPES.ALIAS },
      { name: 'logs', hidden: false, type: SOURCES_TYPES.INDEX },
    ]);

    const indices = await getIndicesList(coreMockStartContract, false);
    expect(indices).toStrictEqual([
      { name: 'alias1', hidden: false, type: SOURCES_TYPES.ALIAS },
      { name: 'logs', hidden: false, type: SOURCES_TYPES.INDEX },
    ]);
  });
});

describe('getIndicesList with remote indices', function () {
  it('should include remote indices when areRemoteIndicesAvailable is true', async function () {
    const coreMockStartContract = coreMock.createStart();
    coreMockStartContract.http.get = jest.fn().mockResolvedValue([
      { name: 'remote:logs', hidden: false, type: SOURCES_TYPES.INDEX },
      { name: 'local-index', hidden: false, type: SOURCES_TYPES.INDEX },
    ]);

    const indices = await getIndicesList(coreMockStartContract, true);
    expect(indices).toStrictEqual([
      { name: 'remote:logs', hidden: false, type: SOURCES_TYPES.INDEX },
      { name: 'local-index', hidden: false, type: SOURCES_TYPES.INDEX },
    ]);

    expect(coreMockStartContract.http.get).toHaveBeenCalledWith(
      `${SOURCES_AUTOCOMPLETE_ROUTE}all`,
      { signal: undefined }
    );
  });

  it('should not include remote indices when areRemoteIndicesAvailable is false', async function () {
    const coreMockStartContract = coreMock.createStart();
    coreMockStartContract.http.get = jest
      .fn()
      .mockResolvedValue([{ name: 'local-index', hidden: false, type: SOURCES_TYPES.INDEX }]);

    const indices = await getIndicesList(coreMockStartContract, false);
    expect(indices).toStrictEqual([
      { name: 'local-index', hidden: false, type: SOURCES_TYPES.INDEX },
    ]);

    expect(coreMockStartContract.http.get).toHaveBeenCalledWith(
      `${SOURCES_AUTOCOMPLETE_ROUTE}local`,
      { signal: undefined }
    );
  });
});

describe('getESQLSourcesByName', () => {
  const licenseWithCcr = (isAvailable: boolean) =>
    ({ getFeature: () => ({ isAvailable }) }) as unknown as ILicense;

  it('asks for the given names in the local scope without a license', async () => {
    const core = coreMock.createStart();
    const sources = [{ name: 'logs', hidden: false, type: SOURCES_TYPES.INDEX }];
    core.http.post.mockResolvedValue(sources);
    const { signal } = new AbortController();

    const result = await getESQLSourcesByName({ core, names: ['logs', 'missing'], signal });

    expect(result).toBe(sources);
    expect(core.http.post).toHaveBeenCalledWith(SOURCES_BY_NAME_ROUTE, {
      body: JSON.stringify({ names: ['logs', 'missing'], scope: 'local' }),
      signal,
    });
  });

  it('includes remote clusters and the project routing when cross-cluster search is licensed', async () => {
    const core = coreMock.createStart();
    core.http.post.mockResolvedValue([]);

    await getESQLSourcesByName({
      core,
      names: ['remote:logs'],
      getLicense: async () => licenseWithCcr(true),
      projectRouting: '_alias:_origin',
    });

    expect(core.http.post).toHaveBeenCalledWith(SOURCES_BY_NAME_ROUTE, {
      body: JSON.stringify({
        names: ['remote:logs'],
        scope: 'all',
        projectRouting: '_alias:_origin',
      }),
      signal: undefined,
    });
  });
});

describe('sources browser cache', () => {
  it('still fetches sources without caching when security is disabled', async () => {
    const core = coreMock.createStart();
    const sources = [{ name: 'logs', hidden: false }];
    core.http.get.mockResolvedValue(sources);
    core.security.authc.getCurrentUser.mockRejectedValue(new Error('No authenticated user'));
    await expect(getIndicesList(core, false)).resolves.toEqual(sources);
    expect(core.http.get).toHaveBeenCalledWith(
      `${SOURCES_AUTOCOMPLETE_ROUTE}local`,
      expect.objectContaining({ headers: undefined })
    );
  });

  it('partitions requests by user and preserves routing and cancellation', async () => {
    const core = coreMock.createStart();
    core.http.get.mockResolvedValue([]);
    const signal = new AbortController().signal;
    for (const profileUid of ['user-a', 'user-b']) {
      core.security.authc.getCurrentUser.mockResolvedValue(
        securityServiceMock.createMockAuthenticatedUser({ profile_uid: profileUid })
      );
      await getIndicesList(core, true, signal, '_alias:production');
      expect(core.http.get).toHaveBeenLastCalledWith(`${SOURCES_AUTOCOMPLETE_ROUTE}all`, {
        signal,
        query: { projectRouting: '_alias:production' },
        headers: { 'user-hash': await sha256(profileUid) },
        cache: undefined,
      });
    }
  });

  it('forces browser revalidation after a lookup index is created', async () => {
    const core = coreMock.createStart();
    core.http.get.mockResolvedValue([]);
    await getIndicesList(core, false, undefined, undefined, true);
    expect(core.http.get).toHaveBeenCalledWith(
      `${SOURCES_AUTOCOMPLETE_ROUTE}local`,
      expect.objectContaining({ cache: 'no-cache' })
    );
  });
});
