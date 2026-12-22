/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { renderHook } from '@testing-library/react';
import type { CoreStart } from '@kbn/core/public';
import * as sharedSourcesCache from './shared_sources_cache';
import { useSharedSources } from './use_shared_sources';

const core = {} as CoreStart;
const logs = { name: 'logs', hidden: false };
const remoteLogs = { name: 'remote:logs', hidden: false };

const render = () => renderHook(() => useSharedSources({ core, projectRouting: '_alias:_origin' }));

describe('useSharedSources', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns the sources loaded so far and tells whether more are loading', async () => {
    const fetchSpy = jest
      .spyOn(sharedSourcesCache, 'fetchSharedSources')
      .mockResolvedValueOnce({ sources: [logs], hasPendingSources: true })
      .mockResolvedValueOnce({ sources: [logs, remoteLogs], hasPendingSources: false });
    const { result } = render();

    expect(result.current.hasPendingSources()).toBe(false);

    expect(await result.current.getSources()).toEqual([logs]);
    expect(result.current.hasPendingSources()).toBe(true);

    expect(await result.current.getSources()).toEqual([logs, remoteLogs]);
    expect(result.current.hasPendingSources()).toBe(false);

    expect(fetchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ core, projectRouting: '_alias:_origin' })
    );
  });

  it('returns all the sources with the same request parameters', async () => {
    const fetchSpy = jest
      .spyOn(sharedSourcesCache, 'fetchSharedSources')
      .mockResolvedValue({ sources: [logs], hasPendingSources: true });
    const fetchAllSpy = jest
      .spyOn(sharedSourcesCache, 'fetchAllSharedSources')
      .mockResolvedValue([logs, remoteLogs]);
    const { result } = render();

    await result.current.getSources();

    expect(await result.current.getAllSources()).toEqual([logs, remoteLogs]);
    expect(fetchAllSpy.mock.calls[0][0]).toBe(fetchSpy.mock.calls[0][0]);
  });

  it('releases its requests when the editor unmounts', async () => {
    const fetchSpy = jest
      .spyOn(sharedSourcesCache, 'fetchSharedSources')
      .mockResolvedValue({ sources: [logs], hasPendingSources: true });
    const releaseSpy = jest.spyOn(sharedSourcesCache, 'releaseSharedSources');
    const { result, unmount, rerender } = render();

    await result.current.getSources();
    rerender();
    expect(releaseSpy).not.toHaveBeenCalled();

    unmount();

    // The same object, and not just an equal one: the cache identifies the editor by it.
    expect(releaseSpy.mock.calls).toHaveLength(1);
    expect(releaseSpy.mock.calls[0][0]).toBe(fetchSpy.mock.calls[0][0].consumer);
  });
});
