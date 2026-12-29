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
import { getESQLSourcesByLocation } from '@kbn/esql-utils';
import { CACHE_INVALIDATE_DELAY } from './use_memoized_caches';
import {
  INCOMPLETE_SOURCES_CACHE_DELAY,
  clearSharedSources,
  fetchAllSharedSources,
  fetchSharedSources,
  getLoadedSharedSources,
  releaseSharedSources,
} from './shared_sources_cache';

jest.mock('@kbn/esql-utils', () => ({ getESQLSourcesByLocation: jest.fn() }));

const getESQLSourcesByLocationMock = jest.mocked(getESQLSourcesByLocation);
const core = {} as CoreStart;
const logs: ESQLSourceResult = { name: 'logs', hidden: false };
const remoteLogs: ESQLSourceResult = { name: 'remote:logs', hidden: false };
const pending = () => new Promise<ESQLSourceResult[]>(() => {});

interface Deferred {
  promise: Promise<ESQLSourceResult[]>;
  resolve: (sources: ESQLSourceResult[]) => void;
  reject: (error: Error) => void;
}

const defer = (): Deferred => {
  let resolve: Deferred['resolve'] = () => {};
  let reject: Deferred['reject'] = () => {};
  const promise = new Promise<ESQLSourceResult[]>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const mockSources = (
  local: Promise<ESQLSourceResult[]> = Promise.resolve([logs]),
  remote: Promise<ESQLSourceResult[]> = Promise.resolve([remoteLogs])
) => getESQLSourcesByLocationMock.mockReturnValue({ local, remote });

const fetchFor = (consumer: object, projectRouting?: string) =>
  fetchSharedSources({ core, projectRouting, consumer });
const lastSignal = () => getESQLSourcesByLocationMock.mock.calls.at(-1)?.[0].signal;

describe('shared sources cache', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    clearSharedSources();
    getESQLSourcesByLocationMock.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('local sources first', () => {
    it('returns the local sources without waiting for the remote ones', async () => {
      mockSources(Promise.resolve([logs]), pending());

      expect(await fetchFor({})).toEqual({ sources: [logs], hasPendingSources: true });
    });

    it('returns the remote sources too once they are loaded', async () => {
      const remote = defer();
      mockSources(Promise.resolve([logs]), remote.promise);
      await fetchFor({});

      remote.resolve([remoteLogs]);
      await remote.promise;

      expect(await fetchFor({})).toEqual({
        sources: [logs, remoteLogs],
        hasPendingSources: false,
      });
      expect(getESQLSourcesByLocationMock).toHaveBeenCalledTimes(1);
    });

    it('returns the local sources alone when the remote ones cannot be loaded', async () => {
      mockSources(Promise.resolve([logs]), Promise.reject(new Error('remote failed')));

      expect(await fetchFor({})).toEqual({ sources: [logs], hasPendingSources: false });
    });

    it('waits for the remote sources when all of them are asked for', async () => {
      const remote = defer();
      mockSources(Promise.resolve([logs]), remote.promise);
      let hasAllSources = false;

      const allSources = fetchAllSharedSources({ core, consumer: {} });
      allSources.then(() => {
        hasAllSources = true;
      });
      await fetchFor({});
      expect(hasAllSources).toBe(false);

      remote.resolve([remoteLogs]);

      expect(await allSources).toEqual([logs, remoteLogs]);
      expect(getESQLSourcesByLocationMock).toHaveBeenCalledTimes(1);
    });

    it('returns the local sources as all of them when the remote ones cannot be loaded', async () => {
      mockSources(Promise.resolve([logs]), Promise.reject(new Error('remote failed')));

      expect(await fetchAllSharedSources({ core, consumer: {} })).toEqual([logs]);
    });
  });

  describe('sources that validation can rely on', () => {
    it('reports the sources as loaded only when the remote ones are in', async () => {
      const remote = defer();
      mockSources(Promise.resolve([logs]), remote.promise);
      await fetchFor({});

      expect(getLoadedSharedSources()).toBeUndefined();

      remote.resolve([remoteLogs]);
      await remote.promise;

      expect(getLoadedSharedSources()).toEqual([logs, remoteLogs]);
    });

    it('does not report the sources as loaded when the remote ones cannot be loaded', async () => {
      mockSources(Promise.resolve([logs]), Promise.reject(new Error('remote failed')));

      expect(await fetchFor({})).toEqual({ sources: [logs], hasPendingSources: false });
      expect(getLoadedSharedSources()).toBeUndefined();
    });

    it('does not report the sources as loaded when the local ones cannot be loaded', async () => {
      mockSources(Promise.reject(new Error('local failed')), Promise.resolve([remoteLogs]));

      expect(await fetchAllSharedSources({ core, consumer: {} })).toEqual([remoteLogs]);
      expect(getLoadedSharedSources()).toBeUndefined();
    });

    it.each([
      ['an empty list', []],
      ['integrations only', [{ name: 'nginx', hidden: false, type: SOURCES_TYPES.INTEGRATION }]],
    ])('does not report local sources with %s and no remote ones as loaded', async (_, local) => {
      mockSources(Promise.resolve(local), Promise.resolve([]));
      await fetchFor({});

      expect(getLoadedSharedSources()).toBeUndefined();
    });

    it('reports the remote sources as loaded when there are no local indices', async () => {
      mockSources(Promise.resolve([]), Promise.resolve([remoteLogs]));
      await fetchFor({});

      expect(getLoadedSharedSources()).toEqual([remoteLogs]);
    });
  });

  describe('sharing and expiry', () => {
    it('fetches the sources once for every editor', async () => {
      mockSources();

      await fetchFor({});
      await fetchFor({});

      expect(getESQLSourcesByLocationMock).toHaveBeenCalledTimes(1);
    });

    it('fetches the sources separately for each project routing', async () => {
      mockSources();

      await fetchFor({});
      await fetchFor({}, '_alias:_origin');

      expect(
        getESQLSourcesByLocationMock.mock.calls.map(([{ projectRouting }]) => projectRouting)
      ).toEqual([undefined, '_alias:_origin']);
      expect(getLoadedSharedSources('_alias:other')).toBeUndefined();
    });

    it('fetches the sources again after they expire', async () => {
      mockSources();
      await fetchFor({});

      jest.advanceTimersByTime(CACHE_INVALIDATE_DELAY - 1);
      await fetchFor({});
      expect(getESQLSourcesByLocationMock).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(1);
      expect(getLoadedSharedSources()).toBeUndefined();
      await fetchFor({});
      expect(getESQLSourcesByLocationMock).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['sources without indices', Promise.resolve([]), Promise.resolve([])],
      [
        'remote sources that cannot be loaded',
        Promise.resolve([logs]),
        Promise.reject(new Error('remote failed')),
      ],
      [
        'local sources that cannot be loaded',
        Promise.reject(new Error('local failed')),
        Promise.resolve([remoteLogs]),
      ],
    ])('keeps %s for a shorter time', async (_, local, remote) => {
      mockSources(local, remote);
      await fetchFor({});

      jest.advanceTimersByTime(INCOMPLETE_SOURCES_CACHE_DELAY - 1);
      await fetchFor({});
      expect(getESQLSourcesByLocationMock).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(1);
      await fetchFor({});
      expect(getESQLSourcesByLocationMock).toHaveBeenCalledTimes(2);
    });

    it('keeps the remote sources for the full time when there are no local indices', async () => {
      mockSources(Promise.resolve([]), Promise.resolve([remoteLogs]));
      await fetchFor({});

      jest.advanceTimersByTime(CACHE_INVALIDATE_DELAY - 1);
      await fetchFor({});

      expect(getESQLSourcesByLocationMock).toHaveBeenCalledTimes(1);
    });

    it('does not fetch again while the remote sources are slow to load', async () => {
      mockSources(Promise.resolve([]), pending());
      await fetchFor({});

      jest.advanceTimersByTime(INCOMPLETE_SOURCES_CACHE_DELAY * 2);
      await fetchFor({});

      expect(getESQLSourcesByLocationMock).toHaveBeenCalledTimes(1);
    });

    it('fetches the sources again after they are cleared', async () => {
      mockSources();
      await fetchFor({});

      clearSharedSources();

      expect(getLoadedSharedSources()).toBeUndefined();
      await fetchFor({});
      expect(getESQLSourcesByLocationMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('releasing', () => {
    it('keeps the requests while another editor still waits for them', async () => {
      mockSources(Promise.resolve([logs]), pending());
      const firstEditor = {};
      await fetchFor(firstEditor);
      await fetchFor({});

      releaseSharedSources(firstEditor);
      await fetchFor({});

      expect(lastSignal()?.aborted).toBe(false);
      expect(getESQLSourcesByLocationMock).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['the local sources', pending(), pending()],
      ['the local sources only', pending(), Promise.resolve([])],
      ['the remote sources', Promise.resolve([logs]), pending()],
    ])(
      'aborts and forgets the requests when the last editor leaves while %s load',
      async (_, local, remote) => {
        mockSources(local, remote);
        const firstEditor = {};
        const secondEditor = {};
        fetchFor(firstEditor);
        fetchFor(secondEditor);
        await Promise.resolve();

        releaseSharedSources(firstEditor);
        releaseSharedSources(secondEditor);

        expect(lastSignal()?.aborted).toBe(true);

        fetchFor({});
        expect(getESQLSourcesByLocationMock).toHaveBeenCalledTimes(2);
      }
    );

    it('keeps the loaded sources after every editor has left', async () => {
      mockSources();
      const editor = {};
      await fetchFor(editor);

      releaseSharedSources(editor);

      expect(lastSignal()?.aborted).toBe(false);
      expect(getLoadedSharedSources()).toEqual([logs, remoteLogs]);
    });
  });
});
