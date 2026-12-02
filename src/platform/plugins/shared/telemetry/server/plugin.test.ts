/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/* eslint-disable dot-notation */
import { ElasticV3ServerShipper } from '@elastic/ebt/shippers/elastic_v3/server';
import { coreMock } from '@kbn/core/server/mocks';
import { usageCollectionPluginMock } from '@kbn/usage-collection-plugin/server/mocks';
import { telemetryCollectionManagerPluginMock } from '@kbn/telemetry-collection-manager-plugin/server/mocks';
import { buildShipperHeaders } from '../common/ebt_v3_endpoint';
import { TelemetryPlugin } from './plugin';
import type { NodeRoles } from '@kbn/core-node-server';
import type { SavedObjectsClient } from '@kbn/core/server';
import { Observable } from 'rxjs';

describe('TelemetryPlugin', () => {
  describe('setup', () => {
    describe('when initial config does not allow changing opt in status', () => {
      it('does not opt in at setup when telemetry.optIn is true, because the feature flag can disable it', () => {
        const initializerContext = coreMock.createPluginInitializerContext({
          optIn: true,
          allowChangingOptInStatus: false,
        });
        const coreSetupMock = coreMock.createSetup();

        new TelemetryPlugin(initializerContext).setup(coreSetupMock, {
          usageCollection: usageCollectionPluginMock.createSetupContract(),
          telemetryCollectionManager: telemetryCollectionManagerPluginMock.createSetupContract(),
        });

        expect(coreSetupMock.analytics.optIn).not.toHaveBeenCalled();
      });

      it('opts out at setup when telemetry.optIn is false', () => {
        const initializerContext = coreMock.createPluginInitializerContext({
          optIn: false,
          allowChangingOptInStatus: false,
        });
        const coreSetupMock = coreMock.createSetup();

        new TelemetryPlugin(initializerContext).setup(coreSetupMock, {
          usageCollection: usageCollectionPluginMock.createSetupContract(),
          telemetryCollectionManager: telemetryCollectionManagerPluginMock.createSetupContract(),
        });

        expect(coreSetupMock.analytics.optIn).toHaveBeenCalledTimes(1);
        expect(coreSetupMock.analytics.optIn).toHaveBeenCalledWith({
          global: { enabled: false },
        });
      });
    });

    it('skips usage collector registration when usageCollection is unavailable', () => {
      const initializerContext = coreMock.createPluginInitializerContext();
      const telemetryPlugin = new TelemetryPlugin(initializerContext);
      const registerUsageCollectors = (telemetryPlugin['registerUsageCollectors'] = jest.fn());

      telemetryPlugin.setup(coreMock.createSetup(), {
        telemetryCollectionManager: telemetryCollectionManagerPluginMock.createSetupContract(),
      });

      expect(registerUsageCollectors).not.toHaveBeenCalled();
    });

    describe('EBT shipper registration', () => {
      it('registers the Server telemetry shipper', () => {
        const initializerContext = coreMock.createPluginInitializerContext();
        const coreSetupMock = coreMock.createSetup();

        const telemetryPlugin = new TelemetryPlugin(initializerContext);
        telemetryPlugin['getSendToEnv'] = jest.fn();

        telemetryPlugin.setup(coreSetupMock, {
          usageCollection: usageCollectionPluginMock.createSetupContract(),
          telemetryCollectionManager: telemetryCollectionManagerPluginMock.createSetupContract(),
        });

        expect(telemetryPlugin['getSendToEnv']).toHaveBeenCalledTimes(1);
        expect(telemetryPlugin['getSendToEnv']).toHaveBeenCalledWith(undefined);

        expect(coreSetupMock.analytics.registerShipper).toHaveBeenCalledWith(
          ElasticV3ServerShipper,
          {
            channelName: 'kibana-server',
            version: 'version',
            buildShipperUrl: expect.any(Function),
            buildShipperHeaders,
          }
        );
      });

      it('registers the Server telemetry shipper (sendTo: production)', () => {
        const initializerContext = coreMock.createPluginInitializerContext({ sendUsageTo: 'prod' });
        const coreSetupMock = coreMock.createSetup();

        const telemetryPlugin = new TelemetryPlugin(initializerContext);
        telemetryPlugin['getSendToEnv'] = jest.fn();

        telemetryPlugin.setup(coreSetupMock, {
          usageCollection: usageCollectionPluginMock.createSetupContract(),
          telemetryCollectionManager: telemetryCollectionManagerPluginMock.createSetupContract(),
        });

        expect(telemetryPlugin['getSendToEnv']).toHaveBeenCalledTimes(1);
        expect(telemetryPlugin['getSendToEnv']).toHaveBeenCalledWith('prod');

        expect(coreSetupMock.analytics.registerShipper).toHaveBeenCalledWith(
          ElasticV3ServerShipper,
          {
            channelName: 'kibana-server',
            version: 'version',
            buildShipperUrl: expect.any(Function),
            buildShipperHeaders,
          }
        );
      });
    });
  });

  describe('start', () => {
    describe('per node behavior', () => {
      function createPluginForNodeRole(roles: Partial<NodeRoles>) {
        const initializerContext = coreMock.createPluginInitializerContext();
        initializerContext.node.roles = { ...initializerContext.node.roles, ...roles };

        const plugin = new TelemetryPlugin(initializerContext);

        const startFetcherMock = (plugin['startFetcher'] = jest.fn());

        plugin.setup(coreMock.createSetup(), {
          usageCollection: usageCollectionPluginMock.createSetupContract(),
          telemetryCollectionManager: telemetryCollectionManagerPluginMock.createSetupContract(),
        });

        const returnedStartDependencies = plugin.start(coreMock.createStart(), {
          telemetryCollectionManager: telemetryCollectionManagerPluginMock.createStartContract(),
        });

        return { startFetcherMock, returnedStartDependencies };
      }

      afterEach(() => {
        jest.resetAllMocks();
      });

      it('calls startFetcher when it is a UI node', () => {
        const { startFetcherMock } = createPluginForNodeRole({ ui: true });
        expect(startFetcherMock).toHaveBeenCalledTimes(1);
      });

      it('does not call startFetcher when not a UI node', () => {
        const { startFetcherMock } = createPluginForNodeRole({ ui: false });
        expect(startFetcherMock).toHaveBeenCalledTimes(0);
      });

      it('exposes isOptedIn$ Observable', () => {
        const { returnedStartDependencies } = createPluginForNodeRole({ ui: true });
        expect(returnedStartDependencies).toHaveProperty('isOptedIn$');
        expect(returnedStartDependencies.isOptedIn$).toBeInstanceOf(Observable);
      });
    });
  });

  describe('getOptInStatus', () => {
    it('keeps the last polled telemetry saved object when the next poll fails', async () => {
      const initializerContext = coreMock.createPluginInitializerContext({
        optIn: true,
        allowChangingOptInStatus: true,
        sendUsageFrom: 'server',
        labels: {},
      });
      const plugin = new TelemetryPlugin(initializerContext);

      const usageCollection = usageCollectionPluginMock.createSetupContract();
      let telemetryFetch: (() => Promise<unknown>) | undefined;
      usageCollection.makeUsageCollector.mockImplementation((options: any) => {
        if (options.type === 'telemetry' && !telemetryFetch) {
          telemetryFetch = options.fetch;
        }
        return undefined as any;
      });
      plugin['registerUsageCollectors'](usageCollection);

      const savedObject = {
        enabled: true,
        sendUsageFrom: 'browser',
        lastReported: 12345,
      };
      const get = jest
        .fn()
        .mockResolvedValueOnce({ attributes: savedObject })
        .mockRejectedValueOnce(new Error('Elasticsearch is down'));
      plugin['savedObjectsInternalClient$'].next({ get } as unknown as SavedObjectsClient);

      await plugin['getOptInStatus']();
      expect(plugin['telemetrySavedObject$'].value).toEqual(savedObject);
      expect(get).toHaveBeenCalledTimes(1);

      await plugin['getOptInStatus']();
      expect(plugin['telemetrySavedObject$'].value).toEqual(savedObject);
      expect(get).toHaveBeenCalledTimes(2);

      if (!telemetryFetch) throw new Error('telemetry collector was not registered');
      await expect(telemetryFetch()).resolves.toEqual({
        opt_in_status: true,
        last_reported: 12345,
        usage_fetcher: 'browser',
        labels: {},
      });
    });
  });
});
