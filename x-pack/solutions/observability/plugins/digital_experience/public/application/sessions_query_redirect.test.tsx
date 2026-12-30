/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ComponentProps } from 'react';
import { act, render, screen } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import {
  createRouter,
  Outlet,
  RouteRenderer,
  RouterProvider,
} from '@kbn/typed-react-router-config';
import { useDigitalExperienceParams } from '../hooks/use_digital_experience_params';
import { sessionsListStateOf } from '../pages/sessions/hooks/use_sessions_list_query';
import {
  createDigitalExperienceRoutes,
  SESSION_DETAIL_ROUTE,
  SESSIONS_ROUTE,
} from '../route_definitions';
import { SessionsQueryRedirect } from './sessions_query_redirect';

function SessionsState({ path }: { path: typeof SESSIONS_ROUTE | typeof SESSION_DETAIL_ROUTE }) {
  const { query } = useDigitalExperienceParams(path);
  return (
    <output data-test-subj="sessionsState">
      {JSON.stringify({ query, state: sessionsListStateOf(query) })}
    </output>
  );
}

const emptyElement = <></>;
const router = createRouter(
  createDigitalExperienceRoutes({
    layout: <Outlet />,
    applicationOutlet: <Outlet />,
    sessions: <SessionsState path={SESSIONS_ROUTE} />,
    sessionDetail: <SessionsState path={SESSION_DETAIL_ROUTE} />,
    applicationsList: emptyElement,
    frustration: emptyElement,
    versions: emptyElement,
    journeys: emptyElement,
    errors: emptyElement,
    network: emptyElement,
    reportsScorecard: emptyElement,
    reports: emptyElement,
    crashes: emptyElement,
    alerts: emptyElement,
    overview: emptyElement,
  })
);

const renderAt = (url: string) => {
  const history = createMemoryHistory({ initialEntries: [url] });
  render(
    <RouterProvider
      history={history}
      router={router as unknown as ComponentProps<typeof RouterProvider>['router']}
    >
      <SessionsQueryRedirect>
        <RouteRenderer />
      </SessionsQueryRedirect>
    </RouterProvider>
  );
  return history;
};

const readSessionsState = () => JSON.parse(screen.getByTestId('sessionsState').textContent ?? '');

describe('SessionsQueryRedirect', () => {
  const baseQuery = 'rangeFrom=now-1h&rangeTo=now&source=otel';
  const defaultState = {
    withJsErrors: false,
    withFailedRequests: false,
    withFrustration: false,
    withReplay: false,
    withoutUser: false,
    sortField: 'start_time',
    sortDirection: 'desc',
    page: 0,
    perPage: 25,
  };

  it.each([
    ['search=', '/storefront-web/sessions'],
    ['sortField=nonsense', '/storefront-web/sessions'],
    ['search=&sortField=nonsense', '/storefront-web/sessions/session-1'],
    ['search=one&search=two&page=1001&perPage=30', '/storefront-web/sessions'],
  ])('drops %s on %s without a render error', (invalidQuery, pathname) => {
    const pageErrors: string[] = [];
    const onError = ({ message }: ErrorEvent) => pageErrors.push(message);
    window.addEventListener('error', onError);
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const history = renderAt(
        `${pathname}?${baseQuery}&${invalidQuery}&withFailedRequests=true#details`
      );

      expect(pageErrors).toEqual([]);
      expect(consoleError).not.toHaveBeenCalled();
      expect(history.location).toMatchObject({
        pathname,
        search: `?${baseQuery}&withFailedRequests=true`,
        hash: '#details',
      });
      expect(history.action).toBe('REPLACE');
      expect(history.length).toBe(1);
      expect(readSessionsState()).toEqual({
        query: {
          rangeFrom: 'now-1h',
          rangeTo: 'now',
          source: 'otel',
          withFailedRequests: true,
        },
        state: { ...defaultState, withFailedRequests: true },
      });
    } finally {
      consoleError.mockRestore();
      window.removeEventListener('error', onError);
    }
  });

  it('keeps valid URL values and applies list defaults when values are omitted', () => {
    const history = renderAt('/storefront-web/sessions');
    expect(history.location.search).toBe('');
    expect(readSessionsState()).toEqual({ query: { source: 'classic' }, state: defaultState });

    const validSearch =
      '?source=otel&search=checkout&sortField=duration_ms&sortDirection=asc&page=2&perPage=50&withJsErrors=true&withFailedRequests=false';
    act(() => history.push({ ...history.location, search: validSearch }));

    expect(history.location.search).toBe(validSearch);
    const validValues = {
      search: 'checkout',
      sortField: 'duration_ms',
      sortDirection: 'asc',
      page: 2,
      perPage: 50,
      withJsErrors: true,
      withFailedRequests: false,
    };
    expect(readSessionsState()).toEqual({
      query: { source: 'otel', ...validValues },
      state: { ...defaultState, ...validValues },
    });
  });

  it('preserves the replay filter and focus when cleaning a Sessions detail URL', () => {
    const history = renderAt(
      '/storefront-web/sessions/session-1?search=&withReplay=true&focus=replay'
    );

    expect(history.action).toBe('REPLACE');
    expect(Object.fromEntries(new URLSearchParams(history.location.search))).toEqual({
      focus: 'replay',
      withReplay: 'true',
    });
    expect(readSessionsState()).toEqual({
      query: { source: 'classic', withReplay: true, focus: 'replay' },
      state: { ...defaultState, withReplay: true },
    });
  });

  it('preserves the existing boolean coercion for unrecognized values', () => {
    const history = renderAt('/storefront-web/sessions?withJsErrors=maybe');

    expect(history.action).toBe('POP');
    expect(history.location.search).toBe('?withJsErrors=maybe');
    expect(readSessionsState()).toEqual({
      query: { source: 'classic', withJsErrors: false },
      state: defaultState,
    });
  });

  it('cleans up in-app navigation without changing the history state', () => {
    const history = renderAt('/storefront-web/sessions');

    act(() =>
      history.push({
        pathname: '/storefront-web/sessions',
        search: '?search=&sortField=duration_ms',
        state: { previousTab: 'overview' },
      })
    );

    expect(history.action).toBe('REPLACE');
    expect(history.length).toBe(2);
    expect(history.location).toMatchObject({
      search: '?sortField=duration_ms',
      state: { previousTab: 'overview' },
    });
    expect(readSessionsState()).toEqual({
      query: { source: 'classic', sortField: 'duration_ms' },
      state: { ...defaultState, sortField: 'duration_ms' },
    });
  });

  it('leaves query values on other tabs alone', () => {
    const history = renderAt('/storefront-web/errors?source=otel&sortField=nonsense');

    expect(history.action).toBe('POP');
    expect(history.location.search).toBe('?source=otel&sortField=nonsense');
  });
});
