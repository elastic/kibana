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
import { createLazyAddIntegrationModal } from './lazy_add_integration_modal';
import { teardownIntegrations } from './applications/integrations';
import { teardownFleet } from './applications/fleet';
import { createSetupDepsMock, createStartDepsMock } from './mock/plugin_dependencies';

const MockAddIntegrationModal = () => null;
jest.mock('./lazy_add_integration_modal', () => ({
  createLazyAddIntegrationModal: jest.fn(() => MockAddIntegrationModal),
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

  const startPlugin = (
    license$?: BehaviorSubject<ILicense>,
    addIntegrationModalFlag$ = new BehaviorSubject(false)
  ) => {
    const setupDeps = createSetupDepsMock();
    const startDeps = createStartDepsMock();
    if (license$) {
      startDeps.licensing.license$ = license$;
    }
    const coreSetup = coreMock.createSetup();
    const coreStart = coreMock.createStart();
    (coreStart.featureFlags.getBooleanValue$ as jest.Mock).mockImplementation((flagName: string) =>
      flagName === 'fleet.enablePortableAddIntegrations' ? addIntegrationModalFlag$ : of(false)
    );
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

    expect(createLazyAddIntegrationModal).toHaveBeenCalledTimes(1);
    const [{ startServices, config }] = (createLazyAddIntegrationModal as jest.Mock).mock.calls[0];
    expect(fleetStart.addIntegrationModal.Component).toBe(MockAddIntegrationModal);
    expect(startServices.http).toBe(coreStart.http);
    expect(startServices.customIntegrations).toBe(startDeps.customIntegrations);
    expect(startServices.cloud).toEqual({ ...setupDeps.cloud, ...startDeps.cloud });
    expect(startServices.authz).toBe(fleetStart.authz);
    expect(config).toBe(fleetStart.config);
  });

  it('enables the Add integration modal only when its feature flag is on', () => {
    const { fleetStart, coreStart } = startPlugin();
    expect(coreStart.featureFlags.getBooleanValue$).toHaveBeenCalledWith(
      'fleet.enablePortableAddIntegrations',
      false
    );
    expect(fleetStart.addIntegrationModal.isEnabled()).toBe(false);
  });

  it('follows the Add integration modal feature flag when it changes', () => {
    const flag$ = new BehaviorSubject(true);
    const { plugin, fleetStart } = startPlugin(undefined, flag$);
    expect(fleetStart.addIntegrationModal.isEnabled()).toBe(true);

    flag$.next(false);
    expect(fleetStart.addIntegrationModal.isEnabled()).toBe(false);

    plugin.stop();
    flag$.next(true);
    expect(fleetStart.addIntegrationModal.isEnabled()).toBe(false);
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
});
