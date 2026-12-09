/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createHashHistory } from 'history';
import { filter, firstValueFrom } from 'rxjs';
import { cpsServiceMock, resetCpsMock } from '@kbn/cps/public/__mocks__';
import { createKbnUrlStateStorage } from '@kbn/kibana-utils-plugin/public';
import type { DashboardState } from '@kbn/as-code-dashboard-schema';
import type { DashboardCreationOptions } from '../types';
import { setStubKibanaServices } from '../../services/mocks';
import type { EmbeddablePackageState } from '@kbn/embeddable-plugin/public';
import { getSampleDashboardState } from '../../mocks';
import { getDashboardBackupService } from '../../services/dashboard_api_services';
import { dataService } from '../../services/kibana_services';
import { getDashboardApi } from '../get_dashboard_api';

import { getReplayCacheContextKey } from './get_replay_cache_context_key';

const timeRange = { from: 'now-15m', to: 'now' };
const cachedTimeRange = { from: '2026-11-01T11:45:00.000Z', to: '2026-11-01T12:00:00.000Z' };
const freshTimeRange = { from: '2026-11-01T12:45:00.000Z', to: '2026-11-01T13:00:00.000Z' };
const replay = {
  hit: true as const,
  sessionId: 'cached-session',
  timeRange: { ...cachedTimeRange, mode: 'absolute' as const },
  lastFetched: cachedTimeRange.to,
};

setStubKibanaServices({ cps: { ...cpsServiceMock, isTierEligible: true } });

const { replayCache, search, query, nowProvider } = dataService;
const { session } = search;
// The session reference time that relative ranges (`now-15m`) are resolved against.
const setNow = (now: string) => jest.mocked(nowProvider.get).mockReturnValue(new Date(now));
const cleanupCallbacks: Array<() => void> = [];

const setup = (
  overrides: {
    savedObjectId?: string;
    incomingEmbeddables?: EmbeddablePackageState[];
    sessionIdToRestore?: string;
    initialState?: Partial<DashboardState>;
    creationOptions?: DashboardCreationOptions;
    skipReplay?: boolean;
  } = {}
) => {
  const { savedObjectId, incomingEmbeddables, sessionIdToRestore, initialState, creationOptions } =
    {
      savedObjectId: 'dashboard-id',
      ...overrides,
    };
  const settings = {
    sessionIdToRestore,
    getSearchSessionIdFromURL: jest.fn<string | undefined, []>(),
    removeSessionIdFromUrl: jest.fn(),
    createSessionRestorationDataProvider: jest.fn(),
  };
  const dashboard = getDashboardApi({
    savedObjectId,
    skipReplay: overrides.skipReplay,
    incomingEmbeddables,
    initialState: getSampleDashboardState({ time_range: timeRange, ...initialState }),
    creationOptions: { searchSessionSettings: settings, ...creationOptions },
  });
  cleanupCallbacks.push(dashboard.cleanup);
  return { ...dashboard, settings };
};

// Fetch resumes a tick after load, once the children have published their filters.
const waitForFetchResumed = ({ isFetchPaused$ }: ReturnType<typeof setup>['api']) =>
  firstValueFrom(isFetchPaused$.pipe(filter((isFetchPaused) => !isFetchPaused)));

const getStorageAvailability = () => {
  const [[, config]] = jest.mocked(session.enableStorage).mock.calls;
  return config?.isDisabled();
};

describe('Dashboard search sessions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetCpsMock();
    jest.mocked(replayCache.get).mockReturnValue({ hit: false });
    jest.mocked(session.getSessionId).mockReturnValue(undefined);
    jest.mocked(session.isCurrentSession).mockReturnValue(false);
    jest.mocked(session.isRestore).mockReturnValue(false);
    jest.mocked(session.getSearchOptions).mockReturnValue(null);
    jest.mocked(session.start).mockImplementation(() => {
      setNow(freshTimeRange.to);
      return 'fresh-session';
    });
    setNow(cachedTimeRange.to);
    jest.mocked(query.filterManager.getGlobalFilters).mockReturnValue([]);
    jest.mocked(getDashboardBackupService().getState).mockReturnValue(undefined);
  });

  afterEach(() => {
    cleanupCallbacks.splice(0).forEach((cleanup) => cleanup());
  });

  test('registers a first visit after starting the session and advancing now', () => {
    const { api } = setup();

    expect(api.searchSessionId$.value).toBe('fresh-session');
    expect(api.resolvedTimeRange$.value).toEqual({ ...freshTimeRange, mode: 'absolute' });
    expect(replayCache.set).toHaveBeenCalledTimes(1);
    expect(replayCache.set).toHaveBeenCalledWith('dashboard:dashboard-id', {
      sessionId: 'fresh-session',
      timeRange: { ...freshTimeRange, mode: 'absolute' },
      contextKey: getReplayCacheContextKey({ timeRange, pinnedFilters: [] }),
    });
  });

  test('continues a compatible session without registering or changing the relative selection', async () => {
    jest.mocked(replayCache.get).mockReturnValue(replay);
    const { api, internalApi, cleanup } = setup();

    expect(session.continue).toHaveBeenCalledWith('cached-session');
    expect(await api.requestSearchSessionId?.()).toBe('cached-session');
    expect(api.timeRange$.value).toEqual(timeRange);
    expect(internalApi.replayCacheLastFetched$.value).toBe(replay.lastFetched);
    // the cached range, not one resolved again
    expect(api.resolvedTimeRange$.value).toEqual(replay.timeRange);
    expect(nowProvider.get).not.toHaveBeenCalled();
    expect(session.start).not.toHaveBeenCalled();
    expect(replayCache.set).not.toHaveBeenCalled();
    expect(query.timefilter.timefilter.setTime).not.toHaveBeenCalled();
    expect(getStorageAvailability()?.disabled).toBe(true);
    cleanup();
    expect(replayCache.delete).not.toHaveBeenCalled();
  });

  test('starts and registers a new session when navigation skips replay', () => {
    jest.mocked(replayCache.get).mockReturnValue(replay);
    const { api, internalApi } = setup({ skipReplay: true });

    expect(session.continue).not.toHaveBeenCalled();
    expect(api.searchSessionId$.value).toBe('fresh-session');
    expect(internalApi.replayCacheLastFetched$.value).toBeUndefined();
    expect(replayCache.set).toHaveBeenCalledWith(
      'dashboard:dashboard-id',
      expect.objectContaining({ sessionId: 'fresh-session' })
    );
  });

  test('Refresh replaces a replay with one newly registered session', async () => {
    jest.mocked(replayCache.get).mockReturnValue(replay);
    const { api, internalApi } = setup();
    await waitForFetchResumed(api);
    api.forceRefresh();

    expect(session.start).toHaveBeenCalledTimes(1);
    expect(replayCache.set).toHaveBeenCalledTimes(1);
    expect(api.searchSessionId$.value).toBe('fresh-session');
    expect(api.resolvedTimeRange$.value).toEqual({ ...freshTimeRange, mode: 'absolute' });
    expect(internalApi.replayCacheLastFetched$.value).toBeUndefined();
    expect(getStorageAvailability()).toEqual({ disabled: false });
  });

  test('keeps the resolved range on the time picker selection while fetch is paused', () => {
    const { api } = setup();
    expect(api.resolvedTimeRange$.value).toEqual({ ...freshTimeRange, mode: 'absolute' });
    expect(session.start).toHaveBeenCalledTimes(1);

    // no session starts while paused, so the range is resolved against the session's reference time
    api.setFetchPaused(true);
    api.setTimeRange({ from: 'now-1h', to: 'now' });

    expect(session.start).toHaveBeenCalledTimes(1);
    expect(api.resolvedTimeRange$.value).toEqual({
      from: '2026-11-01T12:00:00.000Z',
      to: '2026-11-01T13:00:00.000Z',
    });
  });

  test('publishes the range of the new session when the time picker changes', async () => {
    const { api } = setup();
    await waitForFetchResumed(api);
    api.setTimeRange({ from: 'now-1h', to: 'now' });

    expect(session.start).toHaveBeenCalledTimes(2);
    expect(api.resolvedTimeRange$.value).toEqual({
      from: '2026-11-01T12:00:00.000Z',
      to: '2026-11-01T13:00:00.000Z',
      mode: 'absolute',
    });
  });

  test('resolves the time range of a panel against the reference time of the session', () => {
    const { api } = setup();
    setNow(cachedTimeRange.to);

    expect(api.resolveTimeRange({ from: 'now-15m', to: 'now' })).toEqual(cachedTimeRange);
  });

  test('publishes the resolved range of a new session before its ID', async () => {
    const { api } = setup();
    await waitForFetchResumed(api);
    const resolvedWhenSessionChanged: unknown[] = [];
    api.searchSessionId$.subscribe(() =>
      resolvedWhenSessionChanged.push(api.resolvedTimeRange$.value)
    );
    resolvedWhenSessionChanged.length = 0;

    jest.mocked(session.start).mockImplementationOnce(() => {
      setNow(cachedTimeRange.to);
      return 'next-session';
    });
    api.forceRefresh();

    expect(api.searchSessionId$.value).toBe('next-session');
    expect(resolvedWhenSessionChanged).toEqual([{ ...cachedTimeRange, mode: 'absolute' }]);
  });

  test('looks up replay with the restored time and routing', () => {
    const storedTime = { from: 'now-1d', to: 'now' };
    const storedRouting = '_alias:_origin';

    setup({
      initialState: {
        time_range: storedTime,
        project_routing: storedRouting,
      },
      creationOptions: {
        useUnifiedSearchIntegration: true,
        unifiedSearchSettings: {
          kbnUrlStateStorage: createKbnUrlStateStorage({
            history: createHashHistory(),
            useHash: false,
          }),
        },
      },
    });

    expect(replayCache.get).toHaveBeenCalledWith(
      'dashboard:dashboard-id',
      getReplayCacheContextKey({
        timeRange: storedTime,
        pinnedFilters: [],
        projectRouting: storedRouting,
      })
    );
  });

  test('keeps the session and cache registration when routing changes', async () => {
    const { api } = setup();
    await waitForFetchResumed(api);
    api.setProjectRouting('_alias:_origin');

    expect(session.start).toHaveBeenCalledTimes(1);
    expect(replayCache.set).toHaveBeenCalledTimes(1);
    expect(replayCache.set).toHaveBeenLastCalledWith(
      'dashboard:dashboard-id',
      expect.objectContaining({
        contextKey: getReplayCacheContextKey({
          timeRange,
          pinnedFilters: [],
        }),
      })
    );
  });

  test('Cancel invalidates responses while keeping a replay unavailable for background saving', () => {
    jest.mocked(replayCache.get).mockReturnValue(replay);
    const { api, internalApi } = setup();
    api.cancelAllRequests();

    expect(replayCache.delete).toHaveBeenCalledWith('dashboard:dashboard-id');
    expect(internalApi.replayCacheLastFetched$.value).toBe(replay.lastFetched);
    expect(getStorageAvailability()?.disabled).toBe(true);
    expect(replayCache.set).not.toHaveBeenCalled();
  });

  test('discarding dashboard edits keeps its replay registration', async () => {
    jest.mocked(replayCache.get).mockReturnValue(replay);
    const { api } = setup();
    await api.asyncResetToLastSavedState();

    expect(replayCache.delete).not.toHaveBeenCalled();
  });

  test('restores a background search on load without registering it for replay', () => {
    jest.mocked(replayCache.get).mockReturnValue(replay);
    const { api, internalApi } = setup({ sessionIdToRestore: 'background-session' });

    expect(session.restore).toHaveBeenCalledWith('background-session');
    expect(api.searchSessionId$.value).toBe('background-session');
    expect(internalApi.replayCacheLastFetched$.value).toBeUndefined();
    expect(session.continue).not.toHaveBeenCalled();
    expect(session.start).not.toHaveBeenCalled();
    expect(replayCache.set).not.toHaveBeenCalled();
    expect(replayCache.delete).toHaveBeenCalledWith('dashboard:dashboard-id');
  });

  test('restores a background session from a changed URL without registering it for replay', async () => {
    jest.mocked(replayCache.get).mockReturnValue(replay);
    const { api, internalApi, settings } = setup();
    await waitForFetchResumed(api);
    settings.getSearchSessionIdFromURL.mockReturnValue('background-session');
    api.forceRefresh();

    expect(session.restore).toHaveBeenCalledWith('background-session');
    expect(api.searchSessionId$.value).toBe('background-session');
    expect(internalApi.replayCacheLastFetched$.value).toBeUndefined();
    expect(replayCache.delete).toHaveBeenCalledWith('dashboard:dashboard-id');
    expect(replayCache.set).not.toHaveBeenCalled();
    expect(session.start).not.toHaveBeenCalled();
  });

  test('replaces an older registration with the session returned from an editor', () => {
    jest.mocked(replayCache.get).mockReturnValue(replay);
    jest.mocked(session.continue).mockImplementationOnce(() => {
      setNow(freshTimeRange.to);
    });
    const { api } = setup({
      incomingEmbeddables: [
        { type: 'lens', serializedState: {}, searchSessionId: 'editor-session' },
      ],
    });

    expect(session.continue).toHaveBeenCalledWith('editor-session');
    expect(api.searchSessionId$.value).toBe('editor-session');
    expect(session.start).not.toHaveBeenCalled();
    expect(replayCache.set).toHaveBeenCalledTimes(1);
    expect(replayCache.set).toHaveBeenCalledWith('dashboard:dashboard-id', {
      sessionId: 'editor-session',
      timeRange: { ...freshTimeRange, mode: 'absolute' },
      contextKey: getReplayCacheContextKey({ timeRange, pinnedFilters: [] }),
    });
  });

  test('replays with the cached range when an editor returns the registered session', () => {
    jest.mocked(replayCache.get).mockReturnValue(replay);
    const { api, internalApi } = setup({
      incomingEmbeddables: [
        { type: 'lens', serializedState: {}, searchSessionId: replay.sessionId },
      ],
    });

    expect(api.resolvedTimeRange$.value).toEqual(replay.timeRange);
    expect(internalApi.replayCacheLastFetched$.value).toBe(replay.lastFetched);
    expect(replayCache.set).not.toHaveBeenCalled();
    expect(replayCache.delete).not.toHaveBeenCalled();
  });

  test('registers the session returned from an editor when nothing was cached', () => {
    const { api } = setup({
      incomingEmbeddables: [
        { type: 'lens', serializedState: {}, searchSessionId: 'editor-session' },
      ],
    });

    expect(api.searchSessionId$.value).toBe('editor-session');
    expect(replayCache.set).toHaveBeenCalledTimes(1);
    expect(replayCache.set).toHaveBeenCalledWith(
      'dashboard:dashboard-id',
      expect.objectContaining({ sessionId: 'editor-session' })
    );
  });

  test('does not continue an editor session that is already current', () => {
    jest.mocked(session.isCurrentSession).mockReturnValue(true);
    const { api } = setup({
      incomingEmbeddables: [
        { type: 'lens', serializedState: {}, searchSessionId: 'editor-session' },
      ],
    });

    expect(session.continue).not.toHaveBeenCalled();
    expect(api.searchSessionId$.value).toBe('editor-session');
  });

  test('loads like a normal visit when incoming panels have no search session', () => {
    jest.mocked(replayCache.get).mockReturnValue(replay);
    const { api } = setup({
      incomingEmbeddables: [{ type: 'lens', serializedState: {} }],
    });

    expect(session.continue).toHaveBeenCalledWith('cached-session');
    expect(api.searchSessionId$.value).toBe('cached-session');
  });

  test.each([
    { draft: undefined, sessionId: 'fresh-session' },
    { draft: { viewMode: 'edit' as const }, sessionId: 'cached-session' },
  ])('uses the backup draft identity when its state is $draft', ({ draft, sessionId }) => {
    jest.mocked(getDashboardBackupService().getState).mockReturnValue(draft);
    jest.mocked(replayCache.get).mockReturnValue(replay);
    const { api } = setup({ savedObjectId: undefined });

    expect(api.searchSessionId$.value).toBe(sessionId);
  });
});
