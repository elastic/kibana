/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { coreMock } from '@kbn/core/public/mocks';
import type { ILicense } from '@kbn/licensing-types';
import { SOURCES_TYPES, SOURCES_AUTOCOMPLETE_ROUTE, SOURCES_BY_NAME_ROUTE } from '@kbn/esql-types';
import { getESQLSourcesByLocation, getESQLSourcesByName, getIndicesList } from './sources';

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

describe('getESQLSourcesByLocation', () => {
  const licenseWithCcr = (isAvailable: boolean) =>
    ({ getFeature: () => ({ isAvailable }) }) as unknown as ILicense;
  const logs = { name: 'logs', hidden: false, type: SOURCES_TYPES.INDEX };
  const remoteLogs = { name: 'remote:logs', hidden: false, type: SOURCES_TYPES.INDEX };

  const setup = ({
    local,
    remote,
  }: { local?: Promise<unknown>; remote?: Promise<unknown> } = {}) => {
    const core = coreMock.createStart();
    const get = jest.fn(async (path: string, _options?: { signal?: AbortSignal }) => {
      if (path === `${SOURCES_AUTOCOMPLETE_ROUTE}local`) return local ?? [logs];
      if (path === `${SOURCES_AUTOCOMPLETE_ROUTE}remote`) return remote ?? [remoteLogs];
      throw new Error(`unexpected request to ${path}`);
    });
    core.http.get = get as unknown as typeof core.http.get;
    const requestedPaths = () => get.mock.calls.map(([path]) => path);
    return { core, get, requestedPaths };
  };

  it('fetches the local and the remote sources with separate requests', async () => {
    const { core, get, requestedPaths } = setup();
    const { signal } = new AbortController();

    const { local, remote } = getESQLSourcesByLocation({
      core,
      getLicense: async () => licenseWithCcr(true),
      signal,
    });

    expect(await local).toEqual([logs]);
    expect(await remote).toEqual([remoteLogs]);
    expect(requestedPaths()).toEqual([
      `${SOURCES_AUTOCOMPLETE_ROUTE}local`,
      `${SOURCES_AUTOCOMPLETE_ROUTE}remote`,
    ]);
    expect(get.mock.calls.map(([, options]) => options?.signal === signal)).toEqual([true, true]);
  });

  it('gives the local sources before the remote clusters have answered', async () => {
    const { core } = setup({ remote: new Promise(() => {}) });

    const { local } = getESQLSourcesByLocation({
      core,
      getLicense: async () => licenseWithCcr(true),
    });

    expect(await local).toEqual([logs]);
  });

  it('does not ask for remote sources when cross-cluster search is not licensed', async () => {
    const { core, requestedPaths } = setup();

    const { local, remote } = getESQLSourcesByLocation({ core });

    expect(await local).toEqual([logs]);
    expect(await remote).toEqual([]);
    expect(requestedPaths()).toEqual([`${SOURCES_AUTOCOMPLETE_ROUTE}local`]);
  });

  it('rejects the remote sources when they cannot be fetched, and keeps the local ones', async () => {
    const { core } = setup({ remote: Promise.reject(new Error('remote failed')) });

    const { local, remote } = getESQLSourcesByLocation({
      core,
      getLicense: async () => licenseWithCcr(true),
    });

    await expect(remote).rejects.toThrow('remote failed');
    expect(await local).toEqual([logs]);
  });

  it('rejects the local sources when they cannot be fetched, and keeps the remote ones', async () => {
    const { core } = setup({ local: Promise.reject(new Error('local failed')) });

    const { local, remote } = getESQLSourcesByLocation({
      core,
      getLicense: async () => licenseWithCcr(true),
    });

    await expect(local).rejects.toThrow('local failed');
    expect(await remote).toEqual([remoteLogs]);
  });

  it('enriches only the local sources', async () => {
    const { core } = setup();
    const enrichSources = jest.fn(async (sources: Array<{ name: string }>) =>
      sources.map((source) => ({ ...source, hidden: false, title: `enriched ${source.name}` }))
    );

    const { local, remote } = getESQLSourcesByLocation({
      core,
      getLicense: async () => licenseWithCcr(true),
      enrichSources,
    });

    expect((await local).map(({ title }) => title)).toEqual(['enriched logs']);
    expect(await remote).toEqual([remoteLogs]);
    expect(enrichSources).toHaveBeenCalledTimes(1);
  });

  it('fetches everything in one request when there is a project routing', async () => {
    const core = coreMock.createStart();
    core.http.get = jest.fn().mockResolvedValue([logs, remoteLogs]);

    const { local, remote } = getESQLSourcesByLocation({
      core,
      getLicense: async () => licenseWithCcr(true),
      projectRouting: '_alias:_origin',
    });

    expect(await local).toEqual([logs, remoteLogs]);
    expect(await remote).toEqual([]);
    expect(core.http.get).toHaveBeenCalledTimes(1);
    expect(core.http.get).toHaveBeenCalledWith(
      `${SOURCES_AUTOCOMPLETE_ROUTE}all`,
      expect.objectContaining({ query: { projectRouting: '_alias:_origin' } })
    );
  });
});
