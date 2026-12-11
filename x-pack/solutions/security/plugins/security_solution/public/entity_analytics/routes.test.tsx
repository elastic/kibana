/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import { MemoryRouter, Route, Routes } from '@kbn/shared-ux-router';
import {
  ENTITY_ANALYTICS_ALL_ENTITIES_PATH,
  ENTITY_ANALYTICS_MANAGEMENT_PATH,
  ENTITY_ANALYTICS_PRIVILEGED_USER_MONITORING_PATH,
  ENTITY_ANALYTICS_HOME_PAGE_PATH,
  ENTITY_ANALYTICS_LANDING_PATH,
  ENTITY_ANALYTICS_OVERVIEW_PATH,
  ENTITY_ANALYTICS_REIMAGINE_NAVIGATION_FLAG,
  USE_NEW_ENTITY_ANALYTICS_HOME_PAGE_FLAG,
} from '../../common/constants';
import { routes } from './routes';

const mockFlags: Record<string, boolean> = {};

jest.mock('../common/lib/kibana', () => ({
  useKibana: () => ({
    services: {
      featureFlags: {
        useBooleanValue: (flag: string, fallback: boolean) => mockFlags[flag] ?? fallback,
      },
    },
  }),
}));

const mockExperimentalFlags: Record<string, boolean> = {};

jest.mock('../common/hooks/use_experimental_features', () => ({
  useIsExperimentalFeatureEnabled: (flag: string) => mockExperimentalFlags[flag] ?? false,
}));

// The route wrapper checks links and privileges, which is not what these tests are about.
jest.mock('../common/components/security_route_page_wrapper', () => ({
  withSecurityRoutePageWrapper: (Component: React.ComponentType) => Component,
  SecurityRoutePageWrapper: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('../common/components/plugin_template_wrapper', () => ({
  PluginTemplateWrapper: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('../app/404', () => ({ NotFoundPage: () => <div data-test-subj="notFoundPage" /> }));

jest.mock('./pages/entity_analytics_management_page', () => ({
  EntityAnalyticsManagementPage: () => null,
}));

jest.mock('./pages/entity_analytics_home_page', () => ({
  EntityAnalyticsHomePage: () => <div data-test-subj="legacyHomePage" />,
}));

jest.mock('./pages/entity_analytics_overview_page', () => ({
  EntityAnalyticsOverviewPage: () => <div data-test-subj="overviewPage" />,
}));

// Shows which page and title the route asked for.
jest.mock('./pages/entity_analytics_new_home_page', () => ({
  EntityAnalyticsNewHomePage: ({ pageName, title }: { pageName: string; title: string }) => (
    <div data-test-subj="entitiesPage">{`${pageName} | ${title}`}</div>
  ),
}));

const CurrentLocation = () => {
  const { pathname, search } = useLocation();
  return <div data-test-subj="currentLocation">{`${pathname}${search}`}</div>;
};

const renderAt = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        {routes.map(({ path, component }) => (
          <Route key={path} path={path} component={component} />
        ))}
      </Routes>
      <CurrentLocation />
    </MemoryRouter>
  );

const currentLocation = () => screen.getByTestId('currentLocation').textContent;

describe('Entity analytics routes', () => {
  beforeEach(() => {
    Object.keys(mockFlags).forEach((flag) => delete mockFlags[flag]);
    Object.keys(mockExperimentalFlags).forEach((flag) => delete mockExperimentalFlags[flag]);
    mockFlags[USE_NEW_ENTITY_ANALYTICS_HOME_PAGE_FLAG] = true;
  });

  describe('with the reimagine navigation on', () => {
    beforeEach(() => {
      mockFlags[ENTITY_ANALYTICS_REIMAGINE_NAVIGATION_FLAG] = true;
    });

    it('sends the landing path to the overview', () => {
      renderAt(ENTITY_ANALYTICS_LANDING_PATH);

      expect(currentLocation()).toBe(ENTITY_ANALYTICS_OVERVIEW_PATH);
      expect(screen.getByTestId('overviewPage')).toBeInTheDocument();
    });

    it('opens the overview on its own path', () => {
      renderAt(ENTITY_ANALYTICS_OVERVIEW_PATH);

      expect(currentLocation()).toBe(ENTITY_ANALYTICS_OVERVIEW_PATH);
      expect(screen.getByTestId('overviewPage')).toBeInTheDocument();
    });

    it('opens All entities on its own path', () => {
      renderAt(ENTITY_ANALYTICS_ALL_ENTITIES_PATH);

      expect(screen.getByTestId('entitiesPage')).toHaveTextContent(
        'entity_analytics-all_entities | All entities'
      );
    });

    it('sends the old home page path to All entities and keeps the query string', () => {
      const search = '?query=(language:kuery,query:%27host.name:%20a%27)';
      renderAt(`${ENTITY_ANALYTICS_HOME_PAGE_PATH}${search}`);

      expect(currentLocation()).toBe(`${ENTITY_ANALYTICS_ALL_ENTITIES_PATH}${search}`);
      expect(screen.getByTestId('entitiesPage')).toHaveTextContent(
        'entity_analytics-all_entities | All entities'
      );
    });
  });

  describe('with the reimagine navigation off', () => {
    beforeEach(() => {
      mockFlags[ENTITY_ANALYTICS_REIMAGINE_NAVIGATION_FLAG] = false;
    });

    it.each([ENTITY_ANALYTICS_LANDING_PATH, ENTITY_ANALYTICS_OVERVIEW_PATH])(
      'sends %s to the home page',
      (path) => {
        renderAt(path);

        expect(currentLocation()).toBe(ENTITY_ANALYTICS_HOME_PAGE_PATH);
        expect(screen.getByTestId('entitiesPage')).toHaveTextContent(
          'entity_analytics-home_page | Entity analytics'
        );
        expect(screen.queryByTestId('overviewPage')).not.toBeInTheDocument();
      }
    );

    it('keeps the home page where it is, without redirecting', () => {
      renderAt(ENTITY_ANALYTICS_HOME_PAGE_PATH);

      expect(currentLocation()).toBe(ENTITY_ANALYTICS_HOME_PAGE_PATH);
      expect(screen.getByTestId('entitiesPage')).toHaveTextContent(
        'entity_analytics-home_page | Entity analytics'
      );
    });
  });

  describe('retired privileged user monitoring URL', () => {
    it.each([
      { watchlists: true, expectedPathname: `${ENTITY_ANALYTICS_MANAGEMENT_PATH}/watchlists` },
      { watchlists: false, expectedPathname: ENTITY_ANALYTICS_MANAGEMENT_PATH },
    ])(
      'redirects to $expectedPathname and keeps the query string when watchlists=$watchlists',
      ({ watchlists, expectedPathname }) => {
        mockExperimentalFlags.entityAnalyticsWatchlistEnabled = watchlists;

        renderAt(`${ENTITY_ANALYTICS_PRIVILEGED_USER_MONITORING_PATH}?foo=bar`);

        expect(currentLocation()).toBe(`${expectedPathname}?foo=bar`);
      }
    );
  });
});
