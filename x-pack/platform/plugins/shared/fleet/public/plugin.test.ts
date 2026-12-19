/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject, NEVER, firstValueFrom, of } from 'rxjs';
import { waitFor } from '@testing-library/react';

import { coreMock } from '@kbn/core/public/mocks';
import { licensingMock } from '@kbn/licensing-plugin/public/mocks';
import type { ILicense } from '@kbn/licensing-types';
import type { GlobalSearchResultProvider } from '@kbn/global-search-plugin/public';

import { allowedExperimentalValues } from '../common/experimental_features';

import { FleetPlugin } from './plugin';
import type { FleetSetupDeps, FleetStartDeps } from './plugin';
import { ExperimentalFeaturesService } from './services/experimental_features';
import { createAddIntegrationModalStart } from './lazy_add_integration_modal';
import { teardownIntegrations } from './applications/integrations';
import { teardownFleet } from './applications/fleet';
import { createSetupDepsMock, createStartDepsMock } from './mock/plugin_dependencies';

const mockAddIntegrationModalStart = { useIsEnabled: () => false, Component: () => null };
jest.mock('./lazy_add_integration_modal', () => ({
  createAddIntegrationModalStart: jest.fn(() => mockAddIntegrationModalStart),
}));

jest.mock('./hooks/use_request/epm', () => {
  return {
    ...jest.requireActual('./hooks/use_request/epm'),
    sendGetPackages: jest.fn(),
  };
});

import { licenseService, sendGetPackages } from './hooks';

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

describe('FleetPlugin start', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const startPlugin = (license$?: BehaviorSubject<ILicense>) => {
    const setupDeps = createSetupDepsMock();
    const startDeps = createStartDepsMock();
    if (license$) {
      startDeps.licensing.license$ = license$;
    }
    const coreSetup = coreMock.createSetup();
    const coreStart = coreMock.createStart();
    (coreStart.featureFlags.getBooleanValue$ as jest.Mock).mockReturnValue(of(false));
    coreStart.application.capabilities = {
      ...coreStart.application.capabilities,
      fleetv2: { all: true },
      fleet: { all: true, read: true },
      transform: {},
    };

    const plugin = new FleetPlugin(coreMock.createPluginInitializerContext({}));
    plugin.setup(coreSetup as any, setupDeps as unknown as FleetSetupDeps);
    const fleetStart = plugin.start(coreStart, startDeps as unknown as FleetStartDeps);

    return { plugin, fleetStart, coreStart, setupDeps, startDeps };
  };

  it('builds the Add integration modal once, with its own start services', () => {
    const { fleetStart, coreStart, setupDeps, startDeps } = startPlugin();

    expect(createAddIntegrationModalStart).toHaveBeenCalledTimes(1);
    const [{ startServices, config }] = (createAddIntegrationModalStart as jest.Mock).mock.calls[0];
    expect(fleetStart.addIntegrationModal).toBe(mockAddIntegrationModalStart);
    expect(startServices.http).toBe(coreStart.http);
    expect(startServices.customIntegrations).toBe(startDeps.customIntegrations);
    expect(startServices.cloud).toEqual({ ...setupDeps.cloud, ...startDeps.cloud });
    expect(startServices.authz).toBe(fleetStart.authz);
    expect(config).toBe(fleetStart.config);
  });

  it('keeps tracking the license after the Fleet and Integrations apps unmount', () => {
    const license$ = new BehaviorSubject<ILicense>(licensingMock.createLicense());
    const { plugin, coreStart } = startPlugin(license$);

    teardownFleet(coreStart);
    teardownIntegrations(coreStart);
    const upgradedLicense = licensingMock.createLicense({ license: { type: 'enterprise' } });
    license$.next(upgradedLicense);
    expect(licenseService.getLicenseInformation()).toBe(upgradedLicense);

    plugin.stop();
    license$.next(licensingMock.createLicense());
    expect(licenseService.getLicenseInformation()).toBe(upgradedLicense);
  });

  describe('isInitialized', () => {
    const startPluginWithFleetStatus = (getImplementation: () => Promise<unknown>) => {
      const started = startPlugin();
      const { http } = started.coreStart;
      (http.fetch as jest.Mock).mockResolvedValue({ success: true });
      (http.get as jest.Mock).mockImplementation(getImplementation);
      (http.post as jest.Mock).mockResolvedValue({ isInitialized: true, nonFatalErrors: [] });
      return started;
    };

    it('does not run setup when the last setup run completed without non-fatal errors', async () => {
      const { fleetStart, coreStart } = startPluginWithFleetStatus(async () => ({
        isReady: true,
        setup: { status: 'completed', non_fatal_errors: [] },
      }));

      await expect(fleetStart.isInitialized()).resolves.toBe(true);
      expect(coreStart.http.post).not.toHaveBeenCalled();
    });

    it('runs setup when the last setup run did not complete', async () => {
      const { fleetStart, coreStart } = startPluginWithFleetStatus(async () => ({
        isReady: true,
        setup: { status: 'failed', non_fatal_errors: [] },
      }));

      await expect(fleetStart.isInitialized()).resolves.toBe(true);
      expect(coreStart.http.post).toHaveBeenCalledWith('/api/fleet/setup', expect.anything());
    });

    it('runs setup and rejects with its error when the status request fails', async () => {
      const { fleetStart, coreStart } = startPluginWithFleetStatus(async () => {
        throw new Error('Not Found');
      });
      const setupError = new Error('Internal Server Error');
      (coreStart.http.post as jest.Mock).mockRejectedValue(setupError);

      await expect(fleetStart.isInitialized()).rejects.toBe(setupError);
    });
  });
});
