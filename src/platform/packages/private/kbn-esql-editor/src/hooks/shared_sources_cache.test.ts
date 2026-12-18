/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CoreStart } from '@kbn/core/public';
import { SOURCES_TYPES, type ESQLSourceResult } from '@kbn/esql-types';
import { getESQLSources } from '@kbn/esql-utils';
import { CACHE_INVALIDATE_DELAY } from './use_memoized_caches';
import {
  SOURCES_WITHOUT_INDICES_CACHE_DELAY,
  clearSharedSources,
  fetchSharedSources,
  getLoadedSharedSources,
  releaseSharedSources,
} from './shared_sources_cache';

jest.mock('@kbn/esql-utils', () => ({ getESQLSources: jest.fn() }));

const getESQLSourcesMock = jest.mocked(getESQLSources);
const core = {} as CoreStart;
const logs: ESQLSourceResult[] = [{ name: 'logs', hidden: false }];

const fetchFor = (consumer: object, projectRouting?: string) =>
  fetchSharedSources({ core, projectRouting, consumer });
const lastSignal = () => getESQLSourcesMock.mock.calls.at(-1)?.[3];

describe('shared sources cache', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    clearSharedSources();
    getESQLSourcesMock.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('fetches the sources once for every editor', async () => {
    getESQLSourcesMock.mockResolvedValue(logs);

    const first = fetchFor({});
    const second = fetchFor({});

    expect(await first).toBe(logs);
    expect(await second).toBe(logs);
    expect(getLoadedSharedSources()).toBe(logs);
    expect(getESQLSourcesMock).toHaveBeenCalledTimes(1);
  });

  it('replaces cached sources and forces browser revalidation when requested', async () => {
    const refreshed = [...logs, { name: 'new-lookup', hidden: false }];
    getESQLSourcesMock.mockResolvedValueOnce(logs).mockResolvedValueOnce(refreshed);
    await fetchFor({}, '_alias:_origin');

    const result = await fetchSharedSources({
      core,
      consumer: {},
      projectRouting: '_alias:_origin',
      forceRefresh: true,
    });

    expect(result).toBe(refreshed);
    expect(getESQLSourcesMock).toHaveBeenLastCalledWith(
      core,
      undefined,
      undefined,
      expect.any(AbortSignal),
      '_alias:_origin',
      true
    );
    expect(await fetchFor({}, '_alias:_origin')).toBe(refreshed);
    expect(getLoadedSharedSources('_alias:_origin')).toBe(refreshed);
    expect(getESQLSourcesMock).toHaveBeenCalledTimes(2);
  });

  it('fetches the sources separately for each project routing', async () => {
    getESQLSourcesMock.mockResolvedValue(logs);

    await fetchFor({});
    await fetchFor({}, '_alias:_origin');

    expect(getESQLSourcesMock.mock.calls.map(([, , , , routing]) => routing)).toEqual([
      undefined,
      '_alias:_origin',
    ]);
    expect(getLoadedSharedSources('_alias:other')).toBeUndefined();
  });

  it('fetches the sources again after they expire', async () => {
    getESQLSourcesMock.mockResolvedValue(logs);
    await fetchFor({});

    jest.advanceTimersByTime(CACHE_INVALIDATE_DELAY - 1);
    await fetchFor({});
    expect(getESQLSourcesMock).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(1);
    expect(getLoadedSharedSources()).toBeUndefined();
    await fetchFor({});
    expect(getESQLSourcesMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['an empty list', []],
    [
      'a list with integrations only',
      [{ name: 'nginx', hidden: false, type: SOURCES_TYPES.INTEGRATION }],
    ],
  ])('keeps %s for a shorter time and does not report it as loaded', async (_, sources) => {
    getESQLSourcesMock.mockResolvedValue(sources);
    await fetchFor({});

    expect(getLoadedSharedSources()).toBeUndefined();

    jest.advanceTimersByTime(SOURCES_WITHOUT_INDICES_CACHE_DELAY);
    await fetchFor({});

    expect(getESQLSourcesMock).toHaveBeenCalledTimes(2);
  });

  it('keeps the request while another editor still waits for it', () => {
    getESQLSourcesMock.mockReturnValue(new Promise(() => {}));
    const firstEditor = {};
    fetchFor(firstEditor);
    fetchFor({});

    releaseSharedSources(firstEditor);
    fetchFor({});

    expect(lastSignal()?.aborted).toBe(false);
    expect(getESQLSourcesMock).toHaveBeenCalledTimes(1);
  });

  it('aborts the request and forgets it when the last editor leaves', () => {
    getESQLSourcesMock.mockReturnValue(new Promise(() => {}));
    const firstEditor = {};
    const secondEditor = {};
    fetchFor(firstEditor);
    fetchFor(secondEditor);

    releaseSharedSources(firstEditor);
    releaseSharedSources(secondEditor);

    expect(lastSignal()?.aborted).toBe(true);

    fetchFor({});
    expect(getESQLSourcesMock).toHaveBeenCalledTimes(2);
  });

  it('keeps the loaded sources after every editor has left', async () => {
    getESQLSourcesMock.mockResolvedValue(logs);
    const editor = {};
    await fetchFor(editor);

    releaseSharedSources(editor);

    expect(lastSignal()?.aborted).toBe(false);
    expect(getLoadedSharedSources()).toBe(logs);
  });

  it('forgets a request that failed', async () => {
    getESQLSourcesMock.mockRejectedValueOnce(new Error('failed')).mockResolvedValue(logs);

    await expect(fetchFor({})).rejects.toThrow('failed');

    expect(await fetchFor({})).toBe(logs);
  });

  it('fetches the sources again after they are cleared', async () => {
    getESQLSourcesMock.mockResolvedValue(logs);
    await fetchFor({});

    clearSharedSources();

    expect(getLoadedSharedSources()).toBeUndefined();
    await fetchFor({});
    expect(getESQLSourcesMock).toHaveBeenCalledTimes(2);
  });
});
