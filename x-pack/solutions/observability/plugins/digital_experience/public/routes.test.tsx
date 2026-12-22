/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ComponentProps } from 'react';
import { render, screen } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import {
  InvalidRouteParamsException,
  RouteRenderer,
  RouterProvider,
} from '@kbn/typed-react-router-config';
import { encodeSessionFacets } from '../common/session_facets';
import { mobileFiltersParam } from '../common/mobile/mobile_filters';
import { digitalExperienceRouter } from './routes';

jest.mock('./application/digital_experience_layout', () => ({
  DigitalExperienceLayout: () => {
    const { Outlet: LayoutOutlet } = jest.requireActual('@kbn/typed-react-router-config');
    return <LayoutOutlet />;
  },
}));
jest.mock('./pages/frustration/frustration_page', () => ({
  FrustrationPage: ({ serviceName, source }: { serviceName: string; source: string }) => (
    <div data-test-subj="frustrationPage">{`${serviceName} ${source}`}</div>
  ),
}));
jest.mock('./pages/application_details/application_page', () => ({
  ApplicationPage: ({ selectedTab }: { selectedTab: string }) => (
    <div data-test-subj="applicationPage">{selectedTab}</div>
  ),
}));

const locationOf = (pathname: string) => ({ pathname, search: '', hash: '', state: undefined });
const include = (value: string) => [{ value, exclude: false }];

describe('digitalExperienceRouter', () => {
  it('matches / to the Applications list', () => {
    const matches = digitalExperienceRouter.matchRoutes(locationOf('/'));

    expect(matches.map(({ route }) => route.path)).toEqual(['/', '/']);
  });

  it('matches /{serviceName} to the Overview of the Application view with the path param', () => {
    const location = locationOf('/my-app');

    const matches = digitalExperienceRouter.matchRoutes(location);

    // The application route, then its Overview tab.
    expect(matches.map(({ route }) => route.path)).toEqual([
      '/',
      '/{serviceName}',
      '/{serviceName}',
    ]);
    expect(digitalExperienceRouter.getParams('/{serviceName}', location)).toEqual({
      path: { serviceName: 'my-app' },
      // Links without a source open the Classic Overview.
      query: { source: 'classic' },
    });
  });

  it('heals an unknown source to the Classic one', () => {
    const location = { ...locationOf('/my-app'), search: '?source=unknown' };

    expect(() => digitalExperienceRouter.matchRoutes(location)).toThrow(
      expect.objectContaining({
        constructor: InvalidRouteParamsException,
        patched: expect.objectContaining({ query: { source: 'classic' } }),
      })
    );
  });

  it('removes an unknown source filter from the list', () => {
    const location = { ...locationOf('/'), search: '?rangeFrom=now-15m&sourceFilter=unknown' };

    expect(() => digitalExperienceRouter.matchRoutes(location)).toThrow(
      expect.objectContaining({
        patched: expect.objectContaining({ query: { rangeFrom: 'now-15m' } }),
      })
    );
  });

  it('removes mobile filters the mobile routes reject, so the page never fails with a 400', () => {
    const mobileFilters = mobileFiltersParam.encode({ os: include('o'.repeat(65)) }) ?? '';
    const location = {
      ...locationOf('/my-app'),
      search: `?${new URLSearchParams({ source: 'otel', mobileFilters })}`,
    };

    expect(() => digitalExperienceRouter.matchRoutes(location)).toThrow(
      expect.objectContaining({
        constructor: InvalidRouteParamsException,
        patched: expect.objectContaining({ query: { source: 'otel' } }),
      })
    );
  });

  it('removes an environment longer than the routes accept', () => {
    const location = {
      ...locationOf('/'),
      search: `?rangeFrom=now-15m&environment=${'e'.repeat(1025)}`,
    };

    expect(() => digitalExperienceRouter.matchRoutes(location)).toThrow(
      expect.objectContaining({
        patched: expect.objectContaining({ query: { rangeFrom: 'now-15m' } }),
      })
    );
  });

  it('keeps mobile filters and an environment up to the longest the routes accept', () => {
    const query = {
      environment: 'e'.repeat(1024),
      source: 'otel',
      mobileFilters:
        mobileFiltersParam.encode({
          os: include('o'.repeat(64)),
          release: include('r'.repeat(1024)),
        }) ?? '',
    };
    const location = { ...locationOf('/my-app'), search: `?${new URLSearchParams(query)}` };

    expect(digitalExperienceRouter.getParams('/{serviceName}', location)).toEqual({
      path: { serviceName: 'my-app' },
      query,
    });
  });

  it('links an application with its source', () => {
    expect(
      digitalExperienceRouter.link('/{serviceName}', {
        path: { serviceName: 'my-app' },
        query: { source: 'otel' },
      })
    ).toBe('/my-app?source=otel');
  });

  it('reads the source from the query', () => {
    const location = { ...locationOf('/my-app'), search: '?source=otel' };

    expect(digitalExperienceRouter.getParams('/{serviceName}', location)).toEqual({
      path: { serviceName: 'my-app' },
      query: { source: 'otel' },
    });
  });

  it.each([
    ['network', 'networkFacets'],
    ['errors', 'errorFacets'],
  ])('removes invalid %s facets without dropping the environment', (tab, param) => {
    const location = {
      ...locationOf(`/shop/${tab}`),
      search: `?source=otel&environment=prod&${param}=invalid`,
    };
    expect(() => digitalExperienceRouter.matchRoutes(location)).toThrow(
      expect.objectContaining({
        patched: expect.objectContaining({ query: { source: 'otel', environment: 'prod' } }),
      })
    );
  });

  it('matches the Sessions tab and a session, below the application', () => {
    expect(
      digitalExperienceRouter
        .matchRoutes(locationOf('/my-app/sessions'))
        .map(({ route }) => route.path)
    ).toEqual(['/', '/{serviceName}', '/{serviceName}/sessions']);

    const location = { ...locationOf('/my-app/sessions/abc'), search: '?source=otel&os=Linux' };
    expect(digitalExperienceRouter.matchRoutes(location).map(({ route }) => route.path)).toEqual([
      '/',
      '/{serviceName}',
      '/{serviceName}/sessions/{sessionId}',
    ]);
    expect(
      digitalExperienceRouter.getParams('/{serviceName}/sessions/{sessionId}', location)
    ).toEqual({
      path: { serviceName: 'my-app', sessionId: 'abc' },
      query: { source: 'otel', os: 'Linux' },
    });
  });

  it('matches the Crashes tab, with the open crash group, and drops a too long one', () => {
    const location = { ...locationOf('/my-app/crashes'), search: '?source=otel&crashGroup=abc' };

    expect(digitalExperienceRouter.matchRoutes(location).map(({ route }) => route.path)).toEqual([
      '/',
      '/{serviceName}',
      '/{serviceName}/crashes',
    ]);
    expect(digitalExperienceRouter.getParams('/{serviceName}/crashes', location)).toEqual({
      path: { serviceName: 'my-app' },
      query: { source: 'otel', crashGroup: 'abc' },
    });
    expect(() =>
      digitalExperienceRouter.matchRoutes({
        ...locationOf('/my-app/crashes'),
        search: `?source=otel&crashGroup=${'a'.repeat(257)}`,
      })
    ).toThrow(
      expect.objectContaining({
        patched: expect.objectContaining({ query: { source: 'otel' } }),
      })
    );
  });

  it('removes invalid sessions list params', () => {
    const location = {
      ...locationOf('/my-app/sessions'),
      search: `?source=otel&withJsErrors=true&withFailedRequests=true&frustrationTarget=${'X'.repeat(
        1025
      )}&frustrationPage=&duration=forever&sortField=error_count&page=1001&perPage=30&os=&country=${'X'.repeat(
        17
      )}&browser=Chrome&facets=invalid`,
    };

    expect(() => digitalExperienceRouter.matchRoutes(location)).toThrow(
      expect.objectContaining({
        patched: expect.objectContaining({
          query: {
            source: 'otel',
            withJsErrors: 'true',
            withFailedRequests: 'true',
            browser: 'Chrome',
          },
        }),
      })
    );
  });

  it('keeps a remote cluster alias on a session and drops a value that is not one', () => {
    const detail = (cluster: string) => ({
      ...locationOf('/my-app/sessions/abc'),
      search: `?source=otel&cluster=${encodeURIComponent(cluster)}`,
    });

    expect(
      digitalExperienceRouter.getParams('/{serviceName}/sessions/{sessionId}', detail('remote-1'))
        .query
    ).toEqual({ source: 'otel', cluster: 'remote-1' });
    // A comma, a wildcard, a colon and a leading dash would search something else than a cluster.
    ['x,some-index,y', 'remote-*', 'a:b', '-remote'].forEach((cluster) => {
      expect(() => digitalExperienceRouter.matchRoutes(detail(cluster))).toThrow(
        expect.objectContaining({
          patched: expect.objectContaining({ query: { source: 'otel' } }),
        })
      );
    });
  });

  it('reads compound facets on both the list and detail routes', () => {
    const { facets } = encodeSessionFacets({ country: [{ value: 'DE', exclude: true }] });
    const search = `?source=otel&browser=Chrome&facets=${encodeURIComponent(facets ?? '')}`;
    const query = { source: 'otel', browser: 'Chrome', facets };
    expect(
      digitalExperienceRouter.getParams('/{serviceName}/sessions', {
        ...locationOf('/my-app/sessions'),
        search,
      }).query
    ).toEqual(query);
    expect(
      digitalExperienceRouter.getParams('/{serviceName}/sessions/{sessionId}', {
        ...locationOf('/my-app/sessions/abc'),
        search,
      }).query
    ).toEqual(query);
  });

  it('drops the encoded param if it duplicates a scalar facet', () => {
    const { facets } = encodeSessionFacets({ browser: [{ value: 'Safari', exclude: true }] });
    const location = {
      ...locationOf('/my-app/sessions'),
      search: `?source=otel&browser=Chrome&facets=${encodeURIComponent(facets ?? '')}`,
    };
    expect(() => digitalExperienceRouter.matchRoutes(location)).toThrow(
      expect.objectContaining({
        patched: expect.objectContaining({ query: { source: 'otel', browser: 'Chrome' } }),
      })
    );
  });

  it('reads the sessions list params as their types', () => {
    const location = {
      ...locationOf('/my-app/sessions'),
      search:
        '?source=otel&withJsErrors=true&withFailedRequests=false&withFrustration=true&frustrationTarget=%23pay&frustrationPage=%2Fcheckout&sortField=frustration_count&page=2&perPage=50&browser=Chrome',
    };

    expect(digitalExperienceRouter.getParams('/{serviceName}/sessions', location)).toEqual({
      path: { serviceName: 'my-app' },
      query: {
        source: 'otel',
        withJsErrors: true,
        withFailedRequests: false,
        withFrustration: true,
        frustrationTarget: '#pay',
        frustrationPage: '/checkout',
        sortField: 'frustration_count',
        page: 2,
        perPage: 50,
        browser: 'Chrome',
      },
    });
  });

  it('links a session with the sessions list state', () => {
    expect(
      digitalExperienceRouter.link('/{serviceName}/sessions/{sessionId}', {
        path: { serviceName: 'my-app', sessionId: 'abc' },
        query: { source: 'otel', withFailedRequests: true, perPage: 50 },
      })
    ).toBe('/my-app/sessions/abc?perPage=50&source=otel&withFailedRequests=true');
  });

  it('matches the frustration page below the application, and not as a tab', () => {
    expect(
      digitalExperienceRouter
        .matchRoutes({ ...locationOf('/my-app/frustration'), search: '?source=otel' })
        .map(({ route }) => route.path)
    ).toEqual(['/', '/{serviceName}', '/{serviceName}/frustration']);
  });

  it('links the frustration page with the source', () => {
    expect(
      digitalExperienceRouter.link('/{serviceName}/frustration', {
        path: { serviceName: 'my-app' },
        query: { source: 'otel', rangeFrom: 'now-7d', rangeTo: 'now', environment: 'production' },
      })
    ).toBe('/my-app/frustration?environment=production&rangeFrom=now-7d&rangeTo=now&source=otel');
  });

  it('matches the versions page below the application, and not as a tab', () => {
    expect(
      digitalExperienceRouter
        .matchRoutes({ ...locationOf('/my-app/versions'), search: '?source=otel' })
        .map(({ route }) => route.path)
    ).toEqual(['/', '/{serviceName}', '/{serviceName}/versions']);
  });

  it('links the versions page with the source', () => {
    expect(
      digitalExperienceRouter.link('/{serviceName}/versions', {
        path: { serviceName: 'my-app' },
        query: { source: 'otel', rangeFrom: 'now-7d', rangeTo: 'now', environment: 'production' },
      })
    ).toBe('/my-app/versions?environment=production&rangeFrom=now-7d&rangeTo=now&source=otel');
  });

  describe('rendering', () => {
    const renderAt = (url: string) =>
      render(
        <RouterProvider
          history={createMemoryHistory({ initialEntries: [url] })}
          router={
            digitalExperienceRouter as unknown as ComponentProps<typeof RouterProvider>['router']
          }
        >
          <RouteRenderer />
        </RouterProvider>
      );

    it('renders the frustration page for the application and source of the URL', () => {
      renderAt('/my-app/frustration?source=otel');

      expect(screen.getByTestId('frustrationPage')).toHaveTextContent('my-app otel');
      expect(screen.queryByTestId('applicationPage')).not.toBeInTheDocument();
    });

    it('still renders the Overview at the application path', () => {
      renderAt('/my-app?source=otel');

      expect(screen.getByTestId('applicationPage')).toHaveTextContent('overview');
      expect(screen.queryByTestId('frustrationPage')).not.toBeInTheDocument();
    });
  });
});
