/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { of } from 'rxjs';
import { firstValueFrom } from 'rxjs';
import type { AppUpdater, CoreStart } from '@kbn/core/public';
import { coreMock } from '@kbn/core/public/mocks';
import { asSpaceId } from '@kbn/core-spaces-common';
import { spacesPluginMock } from '@kbn/spaces-plugin/public/mocks';
import { cloudMock } from '@kbn/cloud-plugin/public/mocks';
import type { CloudStart } from '@kbn/cloud-plugin/public';

import { createIngestHubStart, registerIngestHubApps } from './register';
import type { IngestFlow, IngestHubNavigationDeps } from './types';

const enableFeatureFlag = (coreStart: ReturnType<typeof coreMock.createStart>) => {
  (coreStart.featureFlags.getBooleanValue$ as jest.Mock).mockReturnValue(of(true));
};

const disableFeatureFlag = (coreStart: ReturnType<typeof coreMock.createStart>) => {
  (coreStart.featureFlags.getBooleanValue$ as jest.Mock).mockReturnValue(of(false));
};

const startIngestHub = (
  coreStart: CoreStart,
  deps: IngestHubNavigationDeps = {},
  {
    isServerless = false,
    ingestFlows = [],
  }: { isServerless?: boolean; ingestFlows?: IngestFlow[] } = {}
) => createIngestHubStart({ core: coreStart, deps, isServerless, ingestFlows });

describe('Ingest Hub registration', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('createIngestHubStart', () => {
    it('registerIngestFlow adds the flow to the shared list', () => {
      const ingestFlows: IngestFlow[] = [];
      const flow = {
        id: 'kubernetes',
        title: 'Kubernetes',
        description: 'Collect Kubernetes data',
        icon: 'logoKubernetes',
        category: 'Containers',
        component: () => null,
      };

      const { registerIngestFlow } = startIngestHub(coreMock.createStart(), {}, { ingestFlows });
      registerIngestFlow(flow);

      expect(ingestFlows).toEqual([flow]);
    });
  });

  describe('navigationAvailable$', () => {
    it('emits false when feature flag is disabled', async () => {
      const coreStart = coreMock.createStart();
      disableFeatureFlag(coreStart);

      const { navigationAvailable$ } = startIngestHub(coreStart);
      await expect(firstValueFrom(navigationAvailable$)).resolves.toBe(false);
    });

    describe('serverless', () => {
      let coreStart: ReturnType<typeof coreMock.createStart>;

      beforeEach(() => {
        coreStart = coreMock.createStart();
        enableFeatureFlag(coreStart);
      });

      it('emits true for observability project', async () => {
        const cloud = cloudMock.createStart();
        cloud.serverless = {
          projectId: 'test',
          projectType: 'observability',
        } as CloudStart['serverless'];

        const { navigationAvailable$ } = startIngestHub(
          coreStart,
          { cloud },
          { isServerless: true }
        );
        await expect(firstValueFrom(navigationAvailable$)).resolves.toBe(true);
      });

      it('emits false for security project', async () => {
        const cloud = cloudMock.createStart();
        cloud.serverless = {
          projectId: 'test',
          projectType: 'security',
        } as CloudStart['serverless'];

        const { navigationAvailable$ } = startIngestHub(
          coreStart,
          { cloud },
          { isServerless: true }
        );
        await expect(firstValueFrom(navigationAvailable$)).resolves.toBe(false);
      });
    });

    describe('classic deployment', () => {
      let coreStart: ReturnType<typeof coreMock.createStart>;

      beforeEach(() => {
        coreStart = coreMock.createStart();
        enableFeatureFlag(coreStart);
      });

      it('emits true without spaces plugin', async () => {
        const { navigationAvailable$ } = startIngestHub(coreStart);
        await expect(firstValueFrom(navigationAvailable$)).resolves.toBe(true);
      });

      it('emits true with oblt space solution', async () => {
        const spaces = spacesPluginMock.createStartContract();
        spaces.getActiveSpace.mockResolvedValue({
          id: asSpaceId('default'),
          name: 'Default',
          solution: 'oblt',
          disabledFeatures: [],
        });

        const { navigationAvailable$ } = startIngestHub(coreStart, { spaces });
        await expect(firstValueFrom(navigationAvailable$)).resolves.toBe(true);
      });

      it('emits false with es space solution', async () => {
        const spaces = spacesPluginMock.createStartContract();
        spaces.getActiveSpace.mockResolvedValue({
          id: asSpaceId('default'),
          name: 'Default',
          solution: 'es',
          disabledFeatures: [],
        });

        const { navigationAvailable$ } = startIngestHub(coreStart, { spaces });
        await expect(firstValueFrom(navigationAvailable$)).resolves.toBe(false);
      });
    });
  });

  describe('registerIngestHubApps', () => {
    let coreSetup: ReturnType<typeof coreMock.createSetup>;
    let coreStart: ReturnType<typeof coreMock.createStart>;

    const register = () =>
      registerIngestHubApps({ core: coreSetup, kibanaVersion: '9.0.0', ingestFlows: [] });

    beforeEach(() => {
      coreSetup = coreMock.createSetup();
      coreStart = coreMock.createStart();
      coreSetup.getStartServices.mockResolvedValue([coreStart, {}, {}]);
    });

    it('registers the Ingest Hub and Onboarding apps with unchanged ids and routes', () => {
      register();

      const registered = coreSetup.application.register.mock.calls.map(([app]) => ({
        id: app.id,
        appRoute: app.appRoute,
      }));
      expect(registered).toEqual([
        { id: 'ingestHub', appRoute: '/app/ingest-hub' },
        { id: 'onboarding', appRoute: '/app/onboarding' },
      ]);
    });

    describe('updater$', () => {
      it('sets app visible when feature flag is enabled', async () => {
        enableFeatureFlag(coreStart);
        register();

        const { updater$ } = coreSetup.application.register.mock.calls[0][0];
        const updater = await firstValueFrom(updater$!);
        expect((updater as AppUpdater)!({} as unknown as Parameters<AppUpdater>[0])).toEqual({
          visibleIn: ['classicSideNav', 'projectSideNav', 'globalSearch'],
        });
      });

      it('hides app when feature flag is disabled', async () => {
        disableFeatureFlag(coreStart);
        register();

        const { updater$ } = coreSetup.application.register.mock.calls[0][0];
        const updater = await firstValueFrom(updater$!);
        expect((updater as AppUpdater)!({} as unknown as Parameters<AppUpdater>[0])).toEqual({
          visibleIn: [],
        });
      });
    });

    describe('mount', () => {
      it('redirects to discover when feature flag is disabled', async () => {
        disableFeatureFlag(coreStart);
        register();

        const { mount } = coreSetup.application.register.mock.calls[0][0];
        const unmount = await mount(coreMock.createAppMountParameters());

        expect(coreStart.application.navigateToApp).toHaveBeenCalledWith('discover');
        unmount();
      });
    });
  });
});
