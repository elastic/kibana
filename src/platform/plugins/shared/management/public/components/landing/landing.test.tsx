/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, screen, act } from '@testing-library/react';
import { MemoryRouter } from '@kbn/shared-ux-router';
import { I18nProvider } from '@kbn/i18n-react';
import { coreMock } from '@kbn/core/public/mocks';

import { AppContextProvider } from '../management_app/management_context';
import { ManagementLandingPage } from './landing';
import type { AppDependencies } from '../../types';

beforeAll(() => {
  jest.useFakeTimers();
});

afterAll(() => {
  jest.useRealTimers();
});

const sectionsMock = [
  {
    id: 'data',
    title: 'Data',
    apps: [
      {
        id: 'ingest_pipelines',
        title: 'Ingest pipelines',
        enabled: true,
        basePath: '/app/management/ingest/pipelines',
      },
    ],
  },
] as AppDependencies['sections'];

const renderLandingPage = async (overrides: Partial<AppDependencies> = {}) => {
  const coreStart = coreMock.createStart();
  const contextDependencies: AppDependencies = {
    appBasePath: 'http://localhost:9001',
    kibanaVersion: '8.10.0',
    cardsNavigationConfig: { enabled: true },
    sections: sectionsMock,
    chromeStyle: 'classic',
    coreStart,
    isAirGapped: false,
    getAutoOpsStatusHook: () => () => ({ isCloudConnectAutoopsEnabled: false, isLoading: false }),
    ...overrides,
  };

  const result = render(
    <I18nProvider>
      <MemoryRouter initialEntries={['/management_landing']}>
        <AppContextProvider value={contextDependencies}>
          <ManagementLandingPage setBreadcrumbs={jest.fn()} onAppMounted={jest.fn()} />
        </AppContextProvider>
      </MemoryRouter>
    </I18nProvider>
  );

  // Wait for async rendering
  await act(async () => {
    await jest.runAllTimersAsync();
  });

  // Component is rendered when either cards-navigation-page, managementHome (classic) or managementHomeSolution (project) is present
  const cardsNav = screen.queryByTestId('cards-navigation-page');
  const managementHome = screen.queryByTestId('managementHome');
  const managementHomeSolution = screen.queryByTestId('managementHomeSolution');
  expect(cardsNav || managementHome || managementHomeSolution).toBeTruthy();

  return result;
};

describe('Landing Page', () => {
  describe('Can be configured through cardsNavigationConfig', () => {
    test('Shows cards navigation when feature is enabled', async () => {
      await renderLandingPage();
      expect(screen.getByTestId('cards-navigation-page')).toBeInTheDocument();
    });

    test('Hide cards navigation when feature is disabled', async () => {
      await renderLandingPage({ cardsNavigationConfig: { enabled: false } });

      expect(screen.queryByTestId('cards-navigation-page')).not.toBeInTheDocument();
      expect(screen.getByTestId('managementHome')).toBeInTheDocument();
    });
  });

  describe('Empty prompt', () => {
    test('Renders the default empty prompt when chromeStyle is "classic"', async () => {
      await renderLandingPage({
        chromeStyle: 'classic',
        cardsNavigationConfig: { enabled: false },
      });

      expect(screen.getByTestId('managementHome')).toBeInTheDocument();
    });

    test('Renders the solution empty prompt when chromeStyle is "project"', async () => {
      await renderLandingPage({
        chromeStyle: 'project',
        cardsNavigationConfig: { enabled: false },
      });

      expect(screen.queryByTestId('managementHome')).not.toBeInTheDocument();
      expect(screen.getByTestId('managementHomeSolution')).toBeInTheDocument();
    });
  });

  describe('AutoOps Promotion Callout', () => {
    test('Shows AutoOps callout when not in cloud', async () => {
      await renderLandingPage({
        chromeStyle: 'classic',
        cardsNavigationConfig: { enabled: false },
        cloud: { isCloudEnabled: false },
      });

      expect(screen.getByTestId('autoOpsPromotionCallout')).toBeInTheDocument();
    });

    test('Hides AutoOps callout when in cloud environment', async () => {
      await renderLandingPage({
        chromeStyle: 'classic',
        cardsNavigationConfig: { enabled: false },
        cloud: { isCloudEnabled: true },
      });

      expect(screen.queryByTestId('autoOpsPromotionCallout')).not.toBeInTheDocument();
    });

    test('Shows AutoOps callout when cloud service is not available', async () => {
      await renderLandingPage({
        chromeStyle: 'classic',
        cardsNavigationConfig: { enabled: false },
        // cloud service not provided - defaults to isCloudEnabled: false
      });

      expect(screen.getByTestId('autoOpsPromotionCallout')).toBeInTheDocument();
    });

    test('Hides AutoOps callout when in air-gapped environment', async () => {
      await renderLandingPage({
        chromeStyle: 'classic',
        cardsNavigationConfig: { enabled: false },
        cloud: { isCloudEnabled: false },
        isAirGapped: true,
      });

      expect(screen.queryByTestId('autoOpsPromotionCallout')).not.toBeInTheDocument();
    });

    test('Hides AutoOps callout when hideAnnouncements is true', async () => {
      const coreStart = coreMock.createStart();
      coreStart.notifications.tours.isEnabled.mockReturnValue(false);

      await renderLandingPage({
        chromeStyle: 'classic',
        cardsNavigationConfig: { enabled: false },
        cloud: { isCloudEnabled: false },
        coreStart,
      });

      expect(screen.queryByTestId('autoOpsPromotionCallout')).not.toBeInTheDocument();
    });
  });

  describe('AutoOps Enabled Banner', () => {
    const TEST_AUTOOPS_URL = 'https://cloud.elastic.co/performance/abc123';

    beforeEach(() => {
      localStorage.clear();
    });

    test('Shows AutoOps enabled banner when AutoOps is connected and a URL is available', async () => {
      await renderLandingPage({
        chromeStyle: 'classic',
        cardsNavigationConfig: { enabled: false },
        getAutoOpsStatusHook: () => () => ({
          isCloudConnectAutoopsEnabled: true,
          autoOpsServiceUrl: TEST_AUTOOPS_URL,
          autoOpsDocsUrl: 'https://www.elastic.co/docs/current/en/autoops',
          isLoading: false,
        }),
      });

      expect(screen.getByTestId('autoOpsEnabledCallout')).toBeInTheDocument();
      const openBtn = screen.getByTestId('autoOpsEnabledCalloutOpenBtn');
      expect(openBtn).toHaveAttribute('href', TEST_AUTOOPS_URL);
    });

    test('Does not show enabled banner when AutoOps is not connected', async () => {
      await renderLandingPage({
        chromeStyle: 'classic',
        cardsNavigationConfig: { enabled: false },
        getAutoOpsStatusHook: () => () => ({
          isCloudConnectAutoopsEnabled: false,
          isLoading: false,
        }),
      });

      expect(screen.queryByTestId('autoOpsEnabledCallout')).not.toBeInTheDocument();
    });

    test('Does not show enabled banner when in air-gapped environment', async () => {
      await renderLandingPage({
        chromeStyle: 'classic',
        cardsNavigationConfig: { enabled: false },
        isAirGapped: true,
        getAutoOpsStatusHook: () => () => ({
          isCloudConnectAutoopsEnabled: true,
          autoOpsServiceUrl: TEST_AUTOOPS_URL,
          isLoading: false,
        }),
      });

      expect(screen.queryByTestId('autoOpsEnabledCallout')).not.toBeInTheDocument();
    });

    test('Does not show enabled banner when hideAnnouncements is true', async () => {
      const coreStart = coreMock.createStart();
      coreStart.notifications.tours.isEnabled.mockReturnValue(false);

      await renderLandingPage({
        chromeStyle: 'classic',
        cardsNavigationConfig: { enabled: false },
        coreStart,
        getAutoOpsStatusHook: () => () => ({
          isCloudConnectAutoopsEnabled: true,
          autoOpsServiceUrl: TEST_AUTOOPS_URL,
          isLoading: false,
        }),
      });

      expect(screen.queryByTestId('autoOpsEnabledCallout')).not.toBeInTheDocument();
    });

    test('Promotion and enabled banners are mutually exclusive', async () => {
      // Promotion shows when !autoOpsEnabled; enabled shows when autoOpsEnabled — they never coexist
      await renderLandingPage({
        chromeStyle: 'classic',
        cardsNavigationConfig: { enabled: false },
        cloud: { isCloudEnabled: false },
        getAutoOpsStatusHook: () => () => ({
          isCloudConnectAutoopsEnabled: true,
          autoOpsServiceUrl: TEST_AUTOOPS_URL,
          isLoading: false,
        }),
      });

      expect(screen.queryByTestId('autoOpsPromotionCallout')).not.toBeInTheDocument();
      expect(screen.getByTestId('autoOpsEnabledCallout')).toBeInTheDocument();
    });
  });

  describe('AutoOps callouts in solution view (chromeStyle "project")', () => {
    const TEST_AUTOOPS_URL = 'https://cloud.elastic.co/deployments/deployment-id';

    beforeEach(() => {
      localStorage.clear();
    });

    test('Shows AutoOps enabled banner above the solution empty prompt', async () => {
      await renderLandingPage({
        chromeStyle: 'project',
        cardsNavigationConfig: { enabled: false },
        cloud: { isCloudEnabled: true },
        getAutoOpsStatusHook: () => () => ({
          isCloudConnectAutoopsEnabled: true,
          autoOpsServiceUrl: TEST_AUTOOPS_URL,
          isLoading: false,
        }),
      });

      expect(screen.getByTestId('managementHomeSolution')).toBeInTheDocument();
      expect(screen.getByTestId('autoOpsEnabledCallout')).toBeInTheDocument();
      expect(screen.getByTestId('autoOpsEnabledCalloutOpenBtn')).toHaveAttribute(
        'href',
        TEST_AUTOOPS_URL
      );
    });

    test('Shows AutoOps promotion callout above the solution empty prompt when not in cloud', async () => {
      await renderLandingPage({
        chromeStyle: 'project',
        cardsNavigationConfig: { enabled: false },
        cloud: { isCloudEnabled: false },
      });

      expect(screen.getByTestId('managementHomeSolution')).toBeInTheDocument();
      expect(screen.getByTestId('autoOpsPromotionCallout')).toBeInTheDocument();
    });

    test('Renders only the solution empty prompt when no callout applies', async () => {
      await renderLandingPage({
        chromeStyle: 'project',
        cardsNavigationConfig: { enabled: false },
        cloud: { isCloudEnabled: true },
      });

      expect(screen.getByTestId('managementHomeSolution')).toBeInTheDocument();
      expect(screen.queryByTestId('autoOpsPromotionCallout')).not.toBeInTheDocument();
      expect(screen.queryByTestId('autoOpsEnabledCallout')).not.toBeInTheDocument();
    });
  });
});
