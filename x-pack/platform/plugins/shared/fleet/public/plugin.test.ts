/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NEVER, firstValueFrom, of } from 'rxjs';
import { waitFor } from '@testing-library/react';

import { coreMock } from '@kbn/core/public/mocks';
import type { GlobalSearchResultProvider } from '@kbn/global-search-plugin/public';

import { allowedExperimentalValues } from '../common/experimental_features';

import { FleetPlugin } from './plugin';
import type { FleetSetupDeps } from './plugin';
import { ExperimentalFeaturesService } from './services/experimental_features';

jest.mock('./hooks/use_request/epm', () => {
  return {
    ...jest.requireActual('./hooks/use_request/epm'),
    sendGetPackages: jest.fn(),
  };
});

import { sendGetPackages } from './hooks';

const mockSendGetPackages = sendGetPackages as jest.Mock;

describe('FleetPlugin global search', () => {
  const setupGlobalSearch = async () => {
    ExperimentalFeaturesService.init(allowedExperimentalValues);

    const coreSetup = coreMock.createSetup();
    const coreStart = coreMock.createStart();
    (coreStart.featureFlags.getBooleanValue$ as jest.Mock).mockReturnValue(of(false));
    coreSetup.getStartServices.mockResolvedValue([coreStart, {}, {}] as any);

    mockSendGetPackages.mockResolvedValue({
      data: {
        items: [
          {
            description: 'Nginx',
            download: 'nginx',
            id: 'nginx',
            name: 'nginx',
            path: 'nginx',
            release: 'ga',
            status: 'not_installed',
            title: 'Nginx',
            version: '1.0.0',
          },
        ],
      },
    });

    const providers: GlobalSearchResultProvider[] = [];
    const deps = {
      globalSearch: {
        registerResultProvider: jest.fn((provider) => providers.push(provider)),
      },
      // Beats tutorials that used to show up in global search
      customIntegrations: {
        getReplacementCustomIntegrations: jest.fn().mockResolvedValue([
          {
            id: 'nginxLogs',
            title: 'Nginx Logs',
            uiInternalPath: '/app/home#/tutorial/nginxLogs',
            icons: [{ src: 'logoNginx' }],
          },
          {
            id: 'nginxMetrics',
            title: 'Nginx Metrics',
            uiInternalPath: '/app/home#/tutorial/nginxMetrics',
            icons: [{ src: 'logoNginx' }],
          },
        ]),
      },
    } as unknown as FleetSetupDeps;

    const plugin = new FleetPlugin(coreMock.createPluginInitializerContext({}));
    plugin.setup(coreSetup as any, deps);

    await waitFor(() => expect(deps.globalSearch!.registerResultProvider).toHaveBeenCalled());

    return providers;
  };

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('returns the Nginx integration and no Beats tutorials', async () => {
    const providers = await setupGlobalSearch();

    const results = (
      await Promise.all(
        providers.map((provider) =>
          firstValueFrom(
            provider.find({ term: 'nginx' }, { aborted$: NEVER, maxResults: 100, preference: '' })
          )
        )
      )
    ).flat();

    expect(results.map(({ id, title }) => ({ id, title }))).toEqual([
      { id: 'nginx', title: 'Nginx' },
    ]);
  });
});
