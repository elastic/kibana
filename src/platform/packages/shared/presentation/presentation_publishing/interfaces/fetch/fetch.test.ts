/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AggregateQuery, Filter, Query, TimeRange } from '@kbn/es-query';
import { waitFor } from '@testing-library/react';
import { BehaviorSubject, Subject, skip } from 'rxjs';
import { fetch$ } from './fetch';

const searchSessionRequestCompleteCallback = jest.fn();
const waitForSearchSession = async () => {
  await waitFor(() => {
    expect(searchSessionRequestCompleteCallback).toHaveBeenCalled();
    searchSessionRequestCompleteCallback.mockClear();
  });
};

describe('onFetchContextChanged', () => {
  const onFetchMock = jest.fn();
  const searchSessionId$ = new BehaviorSubject<string | undefined>(undefined);
  const parentApi = {
    filters$: new BehaviorSubject<Filter[] | undefined>(undefined),
    query$: new BehaviorSubject<Query | AggregateQuery | undefined>(undefined),
    reload$: new Subject<void>(),
    searchSessionId$,
    timeRange$: new BehaviorSubject<TimeRange | undefined>(undefined),
    timeslice$: new BehaviorSubject<[number, number] | undefined>(undefined),
    requestSearchSessionId: jest.fn().mockImplementation(async () => {
      const sessionId = await new Promise<string | undefined>((resolve) => {
        setTimeout(() => {
          resolve(searchSessionId$.getValue());
        }, 10);
      });
      searchSessionRequestCompleteCallback();
      return sessionId;
    }),
  };

  beforeEach(() => {
    onFetchMock.mockReset();
    searchSessionRequestCompleteCallback.mockClear();
    parentApi.filters$.next(undefined);
    parentApi.query$.next(undefined);
    parentApi.searchSessionId$.next(undefined);
    parentApi.timeRange$.next(undefined);
    parentApi.timeslice$.next(undefined);
  });

  describe('searchSessionId', () => {
    let i = 0;
    function setSearchSession() {
      i++;
      parentApi.searchSessionId$.next(`${i}`);
    }
    beforeEach(() => {
      i = 0;
      setSearchSession();
    });

    test('should emit once on fetch context changes', async () => {
      const subscription = fetch$({ parentApi }).pipe(skip(1)).subscribe(onFetchMock);
      await waitForSearchSession();
      expect(onFetchMock).not.toHaveBeenCalled();

      parentApi.filters$.next([]);
      parentApi.query$.next({ language: 'kquery', query: '' });
      parentApi.timeRange$.next({
        from: 'now-24h',
        to: 'now',
      });
      parentApi.timeslice$.next([0, 1]);
      setSearchSession();

      await waitFor(() => {
        expect(onFetchMock).toHaveBeenCalledTimes(1);
      });
      const fetchContext = onFetchMock.mock.calls[0][0];
      expect(fetchContext).toEqual({
        filters: [],
        isApproximate: false,
        isReload: false,
        query: {
          language: 'kquery',
          query: '',
        },
        searchSessionId: '2',
        timeRange: {
          from: 'now-24h',
          to: 'now',
        },
        timeslice: [0, 1],
      });
      subscription.unsubscribe();
    });

    test('should emit once on reload', async () => {
      const subscription = fetch$({ parentApi }).pipe(skip(1)).subscribe(onFetchMock);
      await waitForSearchSession();
      expect(onFetchMock).not.toHaveBeenCalled();

      parentApi.reload$.next();
      setSearchSession();
      await waitFor(() => {
        expect(onFetchMock).toHaveBeenCalledTimes(1);
      });

      const fetchContext = onFetchMock.mock.calls[0][0];
      expect(fetchContext).toEqual(
        expect.objectContaining({
          isReload: true,
          searchSessionId: '2',
        })
      );
      subscription.unsubscribe();
    });

    test('should emit once on local time range change', async () => {
      const api = {
        parentApi,
        timeRange$: new BehaviorSubject<TimeRange | undefined>(undefined),
      };
      const subscription = fetch$(api).pipe(skip(1)).subscribe(onFetchMock);
      await waitForSearchSession();
      expect(onFetchMock).not.toHaveBeenCalled();

      api.timeRange$.next({
        from: 'now-15m',
        to: 'now',
      });
      await waitFor(() => {
        expect(onFetchMock).toHaveBeenCalledTimes(1);
      });

      const fetchContext = onFetchMock.mock.calls[0][0];
      expect(fetchContext).toEqual(
        expect.objectContaining({
          isReload: false,
          timeRange: { from: 'now-15m', to: 'now' },
        })
      );
      subscription.unsubscribe();
    });
  });

  describe('with isFetchPaused$', () => {
    test('should skip emits while fetch is paused', async () => {
      const isFetchPaused$ = new BehaviorSubject<boolean>(true);
      const api = {
        parentApi,
        isFetchPaused$,
      };
      const subscription = fetch$(api).subscribe(onFetchMock);

      parentApi.filters$.next([]);
      parentApi.query$.next({ language: 'kquery', query: 'hello' });
      parentApi.reload$.next();

      await new Promise((resolve) => setTimeout(resolve, 100)); // search session ID is not requested so use generic timeout
      expect(onFetchMock).not.toHaveBeenCalled();

      subscription.unsubscribe();
    });

    test('should emit most recent context when fetch becomes un-paused', async () => {
      const isFetchPaused$ = new BehaviorSubject<boolean>(true);
      const api = {
        parentApi,
        isFetchPaused$,
      };
      const subscription = fetch$(api).subscribe(onFetchMock);

      parentApi.filters$.next([]);
      parentApi.query$.next({ language: 'kquery', query: '' });
      parentApi.reload$.next();

      isFetchPaused$.next(false);
      await waitFor(() => {
        expect(onFetchMock).toHaveBeenCalledTimes(1);
      });
      const fetchContext = onFetchMock.mock.calls[0][0];
      expect(fetchContext).toEqual({
        filters: [],
        isApproximate: false,
        isReload: true,
        query: {
          language: 'kquery',
          query: '',
        },
        searchSessionId: undefined,
        timeRange: undefined,
        timeslice: undefined,
      });

      subscription.unsubscribe();
    });
  });

  describe('no searchSession$', () => {
    test('should emit once on reload', async () => {
      const subscription = fetch$({ parentApi }).pipe(skip(1)).subscribe(onFetchMock);
      await waitForSearchSession();
      expect(onFetchMock).not.toHaveBeenCalled();

      parentApi.query$.next({ language: 'kquery', query: '' });
      parentApi.reload$.next();

      await waitFor(() => {
        expect(onFetchMock).toHaveBeenCalledTimes(1);
      });
      const fetchContext = onFetchMock.mock.calls[0][0];
      expect(fetchContext.isReload).toBe(true);
      subscription.unsubscribe();
    });

    test('should emit once on fetch context changes', async () => {
      const subscription = fetch$({ parentApi }).pipe(skip(1)).subscribe(onFetchMock);
      await waitForSearchSession();
      expect(onFetchMock).not.toHaveBeenCalled();

      parentApi.filters$.next([]);
      parentApi.query$.next({ language: 'kquery', query: '' });
      parentApi.timeRange$.next({
        from: 'now-24h',
        to: 'now',
      });
      parentApi.timeslice$.next([0, 1]);

      await waitFor(() => {
        expect(onFetchMock).toHaveBeenCalledTimes(1);
      });
      const fetchContext = onFetchMock.mock.calls[0][0];
      expect(fetchContext).toEqual({
        filters: [],
        isApproximate: false,
        isReload: false,
        query: {
          language: 'kquery',
          query: '',
        },
        searchSessionId: undefined,
        timeRange: {
          from: 'now-24h',
          to: 'now',
        },
        timeslice: [0, 1],
      });
      subscription.unsubscribe();
    });

    describe('local and parent time range', () => {
      const api = {
        parentApi,
        timeRange$: new BehaviorSubject<TimeRange | undefined>(undefined),
      };

      beforeEach(() => {
        api.timeRange$.next({
          from: 'now-15m',
          to: 'now',
        });
        api.parentApi.timeRange$.next({
          from: 'now-24h',
          to: 'now',
        });
      });

      test('should emit on subscribe (timeRange is local time range)', async () => {
        const subscription = fetch$(api).subscribe(onFetchMock);
        await waitFor(() => {
          expect(onFetchMock).toHaveBeenCalledTimes(1);
        });
        const fetchContext = onFetchMock.mock.calls[0][0];
        expect(fetchContext.timeRange).toEqual({
          from: 'now-15m',
          to: 'now',
        });
        subscription.unsubscribe();
      });

      test('should emit once on local time range change', async () => {
        const subscription = fetch$(api).pipe(skip(1)).subscribe(onFetchMock);
        await waitForSearchSession();

        api.timeRange$.next({
          from: 'now-16m',
          to: 'now',
        });
        await waitFor(() => {
          expect(onFetchMock).toHaveBeenCalledTimes(1);
        });

        const fetchContext = onFetchMock.mock.calls[0][0];
        expect(fetchContext.timeRange).toEqual({
          from: 'now-16m',
          to: 'now',
        });
        subscription.unsubscribe();
      });

      test('should drop the time slice as soon as a local time range is set', async () => {
        api.timeRange$.next(undefined);
        parentApi.timeslice$.next([0, 1]);
        const subscription = fetch$(api).pipe(skip(1)).subscribe(onFetchMock);
        await waitForSearchSession();
        parentApi.requestSearchSessionId.mockClear();

        api.timeRange$.next({ from: 'now-15m', to: 'now' });
        await waitFor(() => {
          expect(onFetchMock).toHaveBeenCalledTimes(1);
        });
        expect(parentApi.requestSearchSessionId).toHaveBeenCalledTimes(1);

        const fetchContext = onFetchMock.mock.calls[0][0];
        expect(fetchContext.timeRange).toEqual({ from: 'now-15m', to: 'now' });
        expect(fetchContext.timeslice).toBeUndefined();
        subscription.unsubscribe();
      });

      test('should bring the time slice back as soon as the local time range is cleared', async () => {
        parentApi.timeslice$.next([0, 1]);
        const subscription = fetch$(api).pipe(skip(1)).subscribe(onFetchMock);
        await waitForSearchSession();
        parentApi.requestSearchSessionId.mockClear();

        api.timeRange$.next(undefined);
        await waitFor(() => {
          expect(onFetchMock).toHaveBeenCalledTimes(1);
        });
        expect(parentApi.requestSearchSessionId).toHaveBeenCalledTimes(1);

        const fetchContext = onFetchMock.mock.calls[0][0];
        expect(fetchContext.timeRange).toEqual({ from: 'now-24h', to: 'now' });
        expect(fetchContext.timeslice).toEqual([0, 1]);
        subscription.unsubscribe();
      });

      test('should not emit on parent time range change', async () => {
        const subscription = fetch$(api).pipe(skip(1)).subscribe(onFetchMock);
        await waitForSearchSession();
        expect(onFetchMock).not.toHaveBeenCalled();

        api.parentApi.timeRange$.next({
          from: 'now-25h',
          to: 'now',
        });
        await new Promise((resolve) => setTimeout(resolve, 100)); // search session ID is not requested so use generic timeout
        expect(onFetchMock).not.toHaveBeenCalled();
        subscription.unsubscribe();
      });

      test('should emit once when local time range is cleared (timeRange is parent time range)', async () => {
        const subscription = fetch$(api).pipe(skip(1)).subscribe(onFetchMock);
        await waitForSearchSession();
        expect(onFetchMock).not.toHaveBeenCalled();

        api.timeRange$.next(undefined);
        await waitFor(() => {
          expect(onFetchMock).toHaveBeenCalledTimes(1);
        });
        const fetchContext = onFetchMock.mock.calls[0][0];
        expect(fetchContext.timeRange).toEqual({
          from: 'now-24h',
          to: 'now',
        });
        subscription.unsubscribe();
      });
    });

    describe('only parent time range', () => {
      const api = {
        parentApi,
      };
      beforeEach(() => {
        api.parentApi.timeRange$.next({
          from: 'now-24h',
          to: 'now',
        });
      });

      test('should emit on subscribe (timeRange is parent time range)', async () => {
        const subscription = fetch$(api).subscribe(onFetchMock);
        await waitFor(() => {
          expect(onFetchMock).toHaveBeenCalledTimes(1);
        });
        const fetchContext = onFetchMock.mock.calls[0][0];
        expect(fetchContext.timeRange).toEqual({
          from: 'now-24h',
          to: 'now',
        });
        subscription.unsubscribe();
      });

      test('should emit once on parent time range change', async () => {
        const subscription = fetch$(api).pipe(skip(1)).subscribe(onFetchMock);
        await waitForSearchSession();
        expect(onFetchMock).not.toHaveBeenCalled();

        api.parentApi.timeRange$.next({
          from: 'now-25h',
          to: 'now',
        });

        await waitFor(() => {
          expect(onFetchMock).toHaveBeenCalledTimes(1);
        });
        const fetchContext = onFetchMock.mock.calls[0][0];
        expect(fetchContext.timeRange).toEqual({
          from: 'now-25h',
          to: 'now',
        });
        subscription.unsubscribe();
      });
    });
  });

  describe('isApproximate', () => {
    test('propagates isApproximate from parent API', async () => {
      const api = {
        parentApi: {
          ...parentApi,
          isApproximate$: new BehaviorSubject<boolean>(true),
        },
      };
      const subscription = fetch$(api).subscribe(onFetchMock);
      await waitFor(() => {
        expect(onFetchMock).toHaveBeenCalledTimes(1);
      });
      const fetchContext = onFetchMock.mock.calls[0][0];
      expect(fetchContext.isApproximate).toBe(true);
      subscription.unsubscribe();
    });

    test('isApproximate is false when parent API does not publish it', async () => {
      const subscription = fetch$({ parentApi }).subscribe(onFetchMock);
      await waitFor(() => {
        expect(onFetchMock).toHaveBeenCalledTimes(1);
      });
      const fetchContext = onFetchMock.mock.calls[0][0];
      expect(fetchContext.isApproximate).toBe(false);
      subscription.unsubscribe();
    });

    test('emits a new fetch context when isApproximate toggles', async () => {
      const isApproximate$ = new BehaviorSubject<boolean>(false);
      const api = { parentApi: { ...parentApi, isApproximate$ } };
      const subscription = fetch$(api).subscribe(onFetchMock);
      await waitFor(() => expect(onFetchMock).toHaveBeenCalledTimes(1));
      isApproximate$.next(true);
      await waitFor(() => expect(onFetchMock).toHaveBeenCalledTimes(2));
      expect(onFetchMock.mock.calls[1][0].isApproximate).toBe(true);
      subscription.unsubscribe();
    });
  });

  describe('filter / variable meta data', () => {
    test('does not receive its own filters', async () => {
      const subscription = fetch$({
        uuid: 'ignore me',
        parentApi,
      })
        .pipe(skip(1))
        .subscribe(onFetchMock);
      await waitForSearchSession();
      expect(onFetchMock).not.toHaveBeenCalled();

      parentApi.filters$.next([
        { meta: { controlledBy: 'keep me' } },
        { meta: { controlledBy: 'ignore me' } },
      ]);
      await waitFor(() => {
        expect(onFetchMock).toHaveBeenCalledTimes(1);
      });
      const fetchContext = onFetchMock.mock.calls[0][0];
      expect(fetchContext.filters).toEqual([{ meta: { controlledBy: 'keep me' } }]);

      subscription.unsubscribe();
    });

    test('ignores filters when they are scoped to a different section', async () => {
      const api = {
        uuid: 'ignore me',
        parentApi: {
          ...parentApi,
          getPanelSection: () => undefined,
          panelSection$: () => new BehaviorSubject(undefined), // global panel
        },
      };
      const subscription = fetch$(api).pipe(skip(1)).subscribe(onFetchMock);
      await waitForSearchSession();
      expect(onFetchMock).not.toHaveBeenCalled();

      api.parentApi.filters$.next([
        { meta: { group: 'some section' } },
        { meta: { controlledBy: 'keep me' } },
      ]);
      await waitFor(() => {
        expect(onFetchMock).toHaveBeenCalledTimes(1);
      });
      const fetchContext = onFetchMock.mock.calls[0][0];
      expect(fetchContext.filters).toEqual([{ meta: { controlledBy: 'keep me' } }]);

      subscription.unsubscribe();
    });

    test('receives global and local filters', async () => {
      const api = {
        uuid: 'ignore me',
        parentApi: {
          ...parentApi,
          getPanelSection: () => 'some section',
          panelSection$: () => new BehaviorSubject('some section'),
        },
      };
      const subscription = fetch$(api).pipe(skip(1)).subscribe(onFetchMock);
      await waitForSearchSession();
      expect(onFetchMock).not.toHaveBeenCalled();

      const filters = [{ meta: { group: 'some section' } }, { meta: { controlledBy: 'keep me' } }];
      api.parentApi.filters$.next(filters);
      await waitFor(() => {
        expect(onFetchMock).toHaveBeenCalledTimes(1);
      });
      const fetchContext = onFetchMock.mock.calls[0][0];
      expect(fetchContext.filters).toEqual(filters);

      subscription.unsubscribe();
    });

    test('updates filters when sections change', async () => {
      const panelSection$ = new BehaviorSubject<string | undefined>(undefined);
      const api = {
        uuid: 'ignore me',
        parentApi: {
          ...parentApi,
          filters$: new BehaviorSubject([
            { meta: { group: 'some section' } },
            { meta: { controlledBy: 'keep me' } },
            { meta: { controlledBy: 'ignore me', group: 'some section' } },
          ]),
          panelSection$: () => panelSection$,
          getPanelSection: () => panelSection$.getValue(),
        },
      };
      const subscription = fetch$(api).pipe(skip(1)).subscribe(onFetchMock);
      await waitForSearchSession();
      expect(onFetchMock).not.toHaveBeenCalled();

      panelSection$.next('some section');
      await waitFor(() => {
        expect(onFetchMock).toHaveBeenCalledTimes(1);
      });
      const fetchContext = onFetchMock.mock.calls[0][0];
      expect(fetchContext.filters).toEqual([
        { meta: { group: 'some section' } },
        { meta: { controlledBy: 'keep me' } },
      ]);

      subscription.unsubscribe();
    });
  });
});

describe('resolvedTimeRange', () => {
  const onFetchMock = jest.fn();
  const relativeTimeRange: TimeRange = { from: 'now-15m', to: 'now' };
  const initialResolvedTimeRange: TimeRange = {
    from: '2026-01-01T00:00:00.000Z',
    to: '2026-01-01T00:15:00.000Z',
  };
  const nextResolvedTimeRange: TimeRange = {
    from: '2026-01-01T01:00:00.000Z',
    to: '2026-01-01T01:15:00.000Z',
  };

  const filter: Filter = { meta: { alias: 'a filter', disabled: false }, query: { match_all: {} } };

  // Stands in for the parent's resolver: it stamps the reference time of the current session.
  let now = 'session-1';
  const resolveTimeRange = jest.fn(({ from, to }: TimeRange) => ({
    from: `${from}@${now}`,
    to: `${to}@${now}`,
  }));

  let sessionCount = 0;
  const searchSessionId$ = new BehaviorSubject<string | undefined>(undefined);
  const generationInProgress$ = new BehaviorSubject<boolean>(false);
  const resolvedTimeRange$ = new BehaviorSubject<TimeRange | undefined>(undefined);
  const parentApi = {
    filters$: new BehaviorSubject<Filter[] | undefined>(undefined),
    query$: new BehaviorSubject<Query | AggregateQuery | undefined>(undefined),
    reload$: new Subject<void>(),
    resolvedTimeRange$,
    resolveTimeRange,
    searchSessionId$,
    timeRange$: new BehaviorSubject<TimeRange | undefined>(relativeTimeRange),
    timeslice$: new BehaviorSubject<[number, number] | undefined>(undefined),
    // Like the dashboard, resolves immediately unless a session is being generated.
    requestSearchSessionId: jest.fn(async () => {
      if (!generationInProgress$.getValue()) return searchSessionId$.getValue();
      return new Promise<string | undefined>((resolve) => {
        const subscription = generationInProgress$.subscribe((inProgress) => {
          if (inProgress) return;
          resolve(searchSessionId$.getValue());
          subscription.unsubscribe();
        });
      });
    }),
  };

  // Like the dashboard, a new session publishes its resolved range, then its ID, synchronously.
  const startSession = () => {
    generationInProgress$.next(true);
    sessionCount++;
    now = `session-${sessionCount}`;
    resolvedTimeRange$.next(nextResolvedTimeRange);
    searchSessionId$.next(`${sessionCount}`);
    generationInProgress$.next(false);
  };

  const subscribe = async () => {
    const subscription = fetch$({ uuid: 'panel', parentApi }).pipe(skip(1)).subscribe(onFetchMock);
    // let the initial emission settle
    await new Promise((resolve) => setTimeout(resolve, 10));
    onFetchMock.mockClear();
    return subscription;
  };

  beforeEach(() => {
    onFetchMock.mockReset();
    resolveTimeRange.mockClear();
    sessionCount = 1;
    now = 'session-1';
    parentApi.filters$.next(undefined);
    parentApi.query$.next(undefined);
    resolvedTimeRange$.next(initialResolvedTimeRange);
    searchSessionId$.next('1');
  });

  test('should fetch with the resolved range instead of the parent time range', async () => {
    const subscription = fetch$({ uuid: 'panel', parentApi }).subscribe(onFetchMock);
    await waitFor(() => expect(onFetchMock).toHaveBeenCalled());

    expect(onFetchMock.mock.calls[0][0]).toEqual(
      expect.objectContaining({ timeRange: initialResolvedTimeRange, searchSessionId: '1' })
    );
    subscription.unsubscribe();
  });

  test('should fall back to the parent time range while the resolved range is undefined', async () => {
    resolvedTimeRange$.next(undefined);
    const subscription = fetch$({ uuid: 'panel', parentApi }).subscribe(onFetchMock);
    await waitFor(() => expect(onFetchMock).toHaveBeenCalled());

    expect(onFetchMock.mock.calls[0][0].timeRange).toEqual(relativeTimeRange);
    subscription.unsubscribe();
  });

  describe('with a time range of its own', () => {
    const panelTimeRange: TimeRange = { from: 'now-1h', to: 'now' };
    const panelApi = { uuid: 'panel', parentApi, timeRange$: new BehaviorSubject(panelTimeRange) };

    test('should resolve it against the same session reference time', async () => {
      const subscription = fetch$(panelApi).subscribe(onFetchMock);
      await waitFor(() => expect(onFetchMock).toHaveBeenCalled());

      expect(onFetchMock.mock.calls[0][0].timeRange).toEqual({
        from: 'now-1h@session-1',
        to: 'now@session-1',
      });
      subscription.unsubscribe();
    });

    test('should resolve it again when a new session starts', async () => {
      const subscription = fetch$(panelApi).pipe(skip(1)).subscribe(onFetchMock);
      await new Promise((resolve) => setTimeout(resolve, 10));
      onFetchMock.mockClear();

      startSession();
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(onFetchMock).toHaveBeenCalledTimes(1);
      expect(onFetchMock.mock.calls[0][0].timeRange).toEqual({
        from: 'now-1h@session-2',
        to: 'now@session-2',
      });
      subscription.unsubscribe();
    });

    test('should keep it as it is while the parent has no resolved range', async () => {
      resolvedTimeRange$.next(undefined);
      const subscription = fetch$(panelApi).subscribe(onFetchMock);
      await waitFor(() => expect(onFetchMock).toHaveBeenCalled());

      expect(onFetchMock.mock.calls[0][0].timeRange).toEqual(panelTimeRange);
      expect(resolveTimeRange).not.toHaveBeenCalled();
      subscription.unsubscribe();
    });
  });

  describe.each([
    ['before', true],
    ['after', false],
  ])('when the session starts %s a filter change', (_, sessionFirst) => {
    test('should emit once', async () => {
      const subscription = await subscribe();

      if (sessionFirst) startSession();
      parentApi.filters$.next([filter]);
      if (!sessionFirst) startSession();
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(onFetchMock).toHaveBeenCalledTimes(1);
      expect(onFetchMock.mock.calls[0][0]).toEqual(
        expect.objectContaining({
          filters: [filter],
          isReload: false,
          searchSessionId: '2',
          timeRange: nextResolvedTimeRange,
        })
      );
      subscription.unsubscribe();
    });
  });

  // The dashboard subscribes to `reload$` to start the session before any panel does, so the
  // session and its resolved range are published before panels handle the reload. If a panel
  // handled it first, the resolved range emitted afterwards would replace the reload context
  // and `isReload` would be lost.
  test('should emit once for a reload, flagged as a reload', async () => {
    const subscription = await subscribe();

    startSession();
    parentApi.reload$.next();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(onFetchMock).toHaveBeenCalledTimes(1);
    expect(onFetchMock.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        isReload: true,
        searchSessionId: '2',
        timeRange: nextResolvedTimeRange,
      })
    );
    subscription.unsubscribe();
  });
});
