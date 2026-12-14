/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, savedObjectsRepositoryMock } from '@kbn/core/server/mocks';
import { cloudMock } from '@kbn/cloud-plugin/server/mocks';
import {
  createCollectorFetchContextMock,
  usageCollectionPluginMock,
  type Collector,
} from '@kbn/usage-collection-plugin/server/mocks';
import { config } from './config';
import { CloudExperimentsPlugin } from './plugin';
import { ProviderWrapper } from './provider_wrapper';
import type { Usage } from './usage/register_usage_collector';

const CONFIDENCE_ENCRYPTION_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const getUsageCollector = (
  usageCollection: ReturnType<typeof usageCollectionPluginMock.createSetupContract>
) => usageCollection.registerCollector.mock.calls[0][0] as unknown as Collector<Usage>;

describe('Cloud Experiments server plugin', () => {
  jest.useFakeTimers();

  afterEach(() => {
    jest.clearAllTimers();
    jest.clearAllMocks();
  });

  describe('constructor', () => {
    test('successfully creates a new when in dev mode plugin if provided an empty configuration', () => {
      const initializerContext = coreMock.createPluginInitializerContext();
      initializerContext.env.mode.dev = true; // ensure it's true
      const plugin = new CloudExperimentsPlugin(initializerContext);
      expect(plugin).toHaveProperty('setup');
      expect(plugin).toHaveProperty('start');
      expect(plugin).toHaveProperty('stop');
    });

    test('fails if no provider is provided in the config and it is a non-dev environment', () => {
      const initializerContext = coreMock.createPluginInitializerContext();
      initializerContext.env.mode.dev = false;
      expect(() => new CloudExperimentsPlugin(initializerContext)).toThrow(
        'One of xpack.cloud_integrations.experiments.{launch_darkly,config_cat,confidence} configurations should exist'
      );
    });

    test.each([
      ['launch_darkly', { launch_darkly: { sdk_key: 'sdk-1234' } }],
      ['config_cat', { config_cat: { sdk_key: 'sdk-1234' } }],
      [
        'confidence',
        { confidence: { sdk_key: 'sdk-1234', encryption_key: CONFIDENCE_ENCRYPTION_KEY } },
      ],
    ])('succeeds in a non-dev environment when %s is provided', (_, providerConfig) => {
      const initializerContext = coreMock.createPluginInitializerContext(
        config.schema.validate(providerConfig, { dev: false })
      );
      initializerContext.env.mode.dev = false;
      expect(() => new CloudExperimentsPlugin(initializerContext)).not.toThrow();
    });
  });

  describe('OpenFeature provider', () => {
    let plugin: CloudExperimentsPlugin;

    afterEach(() => {
      plugin.stop();
    });

    test('does not set any provider when none is configured', async () => {
      const initializerContext = coreMock.createPluginInitializerContext(
        config.schema.validate({}, { dev: true })
      );
      initializerContext.env.mode.dev = true;
      plugin = new CloudExperimentsPlugin(initializerContext);
      const coreSetupMock = coreMock.createSetup();
      const usageCollection = usageCollectionPluginMock.createSetupContract();
      plugin.setup(coreSetupMock, { cloud: cloudMock.createSetup(), usageCollection });

      expect(coreSetupMock.featureFlags.setProvider).not.toHaveBeenCalled();
      expect(coreSetupMock.featureFlags.setInitialFeatureFlagsGetter).not.toHaveBeenCalled();
      const collector = getUsageCollector(usageCollection);
      await expect(collector.fetch(createCollectorFetchContextMock())).resolves.toStrictEqual({
        initialized: false,
        flagNames: [],
        flags: {},
      });
    });

    test.each([
      ['LaunchDarkly', { launch_darkly: { sdk_key: 'sdk-1234' } }],
      ['ConfigCat', { config_cat: { sdk_key: 'sdk-1234' } }],
      [
        'Confidence',
        { confidence: { sdk_key: 'sdk-1234', encryption_key: CONFIDENCE_ENCRYPTION_KEY } },
      ],
    ])('sets the %s provider and uses it to get all the flags', async (name, providerConfig) => {
      const getAllFlagsSpy = jest
        .spyOn(ProviderWrapper.prototype, 'getAllFlags')
        .mockResolvedValue({ 'myPlugin.myFlag': true });
      plugin = new CloudExperimentsPlugin(
        coreMock.createPluginInitializerContext(
          config.schema.validate(providerConfig, { dev: true })
        )
      );
      const coreSetupMock = coreMock.createSetup();
      const usageCollection = usageCollectionPluginMock.createSetupContract();
      plugin.setup(coreSetupMock, { cloud: cloudMock.createSetup(), usageCollection });

      const [provider] = coreSetupMock.featureFlags.setProvider.mock.calls[0];
      expect(provider).toBeInstanceOf(ProviderWrapper);
      expect(provider.metadata).toStrictEqual({ name });

      const [initialFlagsGetter] =
        coreSetupMock.featureFlags.setInitialFeatureFlagsGetter.mock.calls[0];
      await expect(initialFlagsGetter()).resolves.toStrictEqual({ 'myPlugin.myFlag': true });

      const collector = getUsageCollector(usageCollection);
      await expect(collector.fetch(createCollectorFetchContextMock())).resolves.toStrictEqual({
        initialized: true,
        flagNames: ['myPlugin.myFlag'],
        flags: { 'myPlugin.myFlag': true },
      });
      expect(getAllFlagsSpy).toHaveBeenCalledTimes(2);

      getAllFlagsSpy.mockRestore();
    });

    test('lets the initial flags getter fail if the provider fails to get them', async () => {
      const getAllFlagsSpy = jest
        .spyOn(ProviderWrapper.prototype, 'getAllFlags')
        .mockRejectedValue(new Error('Provider is not ready'));
      plugin = new CloudExperimentsPlugin(
        coreMock.createPluginInitializerContext(
          config.schema.validate({ config_cat: { sdk_key: 'sdk-1234' } }, { dev: true })
        )
      );
      const coreSetupMock = coreMock.createSetup();
      plugin.setup(coreSetupMock, {
        cloud: cloudMock.createSetup(),
        usageCollection: usageCollectionPluginMock.createSetupContract(),
      });

      // Core decides how to handle the failure: rendering falls back to no flags, while OFREP reports the error.
      const [initialFlagsGetter] =
        coreSetupMock.featureFlags.setInitialFeatureFlagsGetter.mock.calls[0];
      await expect(initialFlagsGetter()).rejects.toThrow('Provider is not ready');

      getAllFlagsSpy.mockRestore();
    });

    test('reports the flags as not initialized until the provider is loaded', async () => {
      plugin = new CloudExperimentsPlugin(
        coreMock.createPluginInitializerContext(
          config.schema.validate({ config_cat: { sdk_key: 'sdk-1234' } }, { dev: true })
        )
      );
      const coreSetupMock = coreMock.createSetup();
      const usageCollection = usageCollectionPluginMock.createSetupContract();
      plugin.setup(coreSetupMock, { cloud: cloudMock.createSetup(), usageCollection });

      const [initialFlagsGetter] =
        coreSetupMock.featureFlags.setInitialFeatureFlagsGetter.mock.calls[0];
      await expect(initialFlagsGetter()).resolves.toStrictEqual({});
      const collector = getUsageCollector(usageCollection);
      await expect(collector.fetch(createCollectorFetchContextMock())).resolves.toStrictEqual({
        initialized: false,
        flagNames: [],
        flags: {},
      });
    });

    test('prefers LaunchDarkly when multiple providers are configured', () => {
      plugin = new CloudExperimentsPlugin(
        coreMock.createPluginInitializerContext(
          config.schema.validate(
            {
              launch_darkly: { sdk_key: 'sdk-1234' },
              config_cat: { sdk_key: 'sdk-1234' },
              confidence: { sdk_key: 'sdk-1234', encryption_key: CONFIDENCE_ENCRYPTION_KEY },
            },
            { dev: true }
          )
        )
      );
      const coreSetupMock = coreMock.createSetup();
      plugin.setup(coreSetupMock, {
        cloud: cloudMock.createSetup(),
        usageCollection: usageCollectionPluginMock.createSetupContract(),
      });

      const [provider] = coreSetupMock.featureFlags.setProvider.mock.calls[0];
      expect(provider.metadata).toStrictEqual({ name: 'LaunchDarkly' });
    });
  });

  describe('setup', () => {
    let plugin: CloudExperimentsPlugin;

    beforeEach(() => {
      const initializerContext = coreMock.createPluginInitializerContext(
        config.schema.validate(
          {
            launch_darkly: { sdk_key: 'sdk-1234', client_id: 'fake-client-id' },
          },
          { dev: true }
        )
      );
      plugin = new CloudExperimentsPlugin(initializerContext);
    });

    afterEach(() => {
      plugin.stop();
    });

    test('registers the usage collector when available', () => {
      const usageCollection = usageCollectionPluginMock.createSetupContract();
      expect(
        plugin.setup(coreMock.createSetup(), {
          cloud: cloudMock.createSetup(),
          usageCollection,
        })
      ).toBeUndefined();
      expect(usageCollection.makeUsageCollector).toHaveBeenCalledTimes(1);
      expect(usageCollection.registerCollector).toHaveBeenCalledTimes(1);
    });

    test('updates the user metadata on setup', async () => {
      const coreSetupMock = coreMock.createSetup();
      plugin.setup(coreSetupMock, {
        cloud: { ...cloudMock.createSetup(), isCloudEnabled: true },
        usageCollection: usageCollectionPluginMock.createSetupContract(),
      });

      const initializerContext = coreMock.createPluginInitializerContext();

      await jest.advanceTimersByTimeAsync(100); // Remove the debounceTime effect
      expect(coreSetupMock.featureFlags.appendContext).toHaveBeenCalledWith({
        kind: 'multi',
        kibana: {
          key: 'deployment-id',
          offering: 'traditional',
          version: initializerContext.env.packageInfo.version,
          build_num: initializerContext.env.packageInfo.buildNum,
          build_sha: initializerContext.env.packageInfo.buildSha,
          build_sha_short: initializerContext.env.packageInfo.buildShaShort,
        },
        organization: {
          key: 'organization-id',
          trial_end_date: expect.any(Date),
          in_trial: false,
          is_elastic_staff: true,
        },
      });
    });

    test('adds created_at, csp and region to the kibana context without requiring Serverless', async () => {
      const coreSetupMock = coreMock.createSetup();
      const createdAt = new Date('2026-11-04T14:16:56.000Z');
      plugin.setup(coreSetupMock, {
        cloud: {
          ...cloudMock.createSetup(),
          isCloudEnabled: true,
          isServerlessEnabled: false,
          createdAt,
          csp: 'aws',
          region: 'us-east-1',
        },
        usageCollection: usageCollectionPluginMock.createSetupContract(),
      });

      await jest.advanceTimersByTimeAsync(100); // Remove the debounceTime effect
      expect(coreSetupMock.featureFlags.appendContext).toHaveBeenCalledWith(
        expect.objectContaining({
          kibana: expect.objectContaining({
            created_at: '2026-11-04T14:16:56.000Z',
            csp: 'aws',
            region: 'us-east-1',
          }),
        })
      );
    });

    test('registers the initial feature flags getter to enable bootstrapping', async () => {
      const coreSetupMock = coreMock.createSetup();
      plugin.setup(coreSetupMock, {
        cloud: cloudMock.createSetup(),
        usageCollection: usageCollectionPluginMock.createSetupContract(),
      });
      expect(coreSetupMock.featureFlags.setInitialFeatureFlagsGetter).toHaveBeenCalledTimes(1);
    });
  });

  describe('start', () => {
    let plugin: CloudExperimentsPlugin;

    beforeEach(() => {
      const initializerContext = coreMock.createPluginInitializerContext(
        config.schema.validate(
          {
            launch_darkly: { sdk_key: 'sdk-1234', client_id: 'fake-client-id' },
          },
          { dev: true }
        )
      );
      plugin = new CloudExperimentsPlugin(initializerContext);
    });

    afterEach(() => {
      plugin.stop();
    });

    test('returns the contract', () => {
      plugin.setup(coreMock.createSetup(), {
        cloud: cloudMock.createSetup(),
        usageCollection: usageCollectionPluginMock.createSetupContract(),
      });
      const coreStart = coreMock.createStart();
      expect(plugin.start(coreStart)).toBeUndefined();
      expect(coreStart.featureFlags.getBooleanValue$).toHaveBeenCalledWith(
        'cloudExperiments.rolloutEvaluationProbe',
        false
      );
    });

    test('triggers a userMetadataUpdate for `hasData`', async () => {
      const coreSetup = coreMock.createSetup();
      plugin.setup(coreSetup, {
        cloud: { ...cloudMock.createSetup(), isCloudEnabled: true },
        usageCollection: usageCollectionPluginMock.createSetupContract(),
      });
      const coreStart = coreMock.createStart();
      const repository = savedObjectsRepositoryMock.create();
      repository.find.mockResolvedValue({ total: 1, saved_objects: [], per_page: 0, page: 1 });
      coreStart.savedObjects.createInternalRepository.mockReturnValue(repository);
      plugin.start(coreStart);

      // After scheduler kicks in...
      await jest.advanceTimersByTimeAsync(100);
      expect(coreSetup.featureFlags.appendContext).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'multi',
          kibana: expect.objectContaining({
            has_data: true,
          }),
        })
      );
    });
  });

  describe('stop', () => {
    let plugin: CloudExperimentsPlugin;

    beforeEach(() => {
      const initializerContext = coreMock.createPluginInitializerContext(
        config.schema.validate(
          {
            launch_darkly: { sdk_key: 'sdk-1234', client_id: 'fake-client-id' },
          },
          { dev: true }
        )
      );
      plugin = new CloudExperimentsPlugin(initializerContext);
      plugin.setup(coreMock.createSetup(), {
        cloud: { ...cloudMock.createSetup(), isCloudEnabled: true },
        usageCollection: usageCollectionPluginMock.createSetupContract(),
      });
      plugin.start(coreMock.createStart());
    });

    test('stops the Metadata Service', () => {
      // eslint-disable-next-line dot-notation
      const metadataServiceStopSpy = jest.spyOn(plugin['metadataService'], 'stop');
      plugin.stop();
      expect(metadataServiceStopSpy).toHaveBeenCalledTimes(1);
    });

    test('stops rollout evaluation probe subscriptions', () => {
      const unsubscribe = jest.fn();
      const coreStart = coreMock.createStart();
      coreStart.featureFlags.getBooleanValue$ = jest.fn().mockReturnValue({
        subscribe: jest.fn().mockReturnValue({ unsubscribe }),
      });

      plugin.start(coreStart);
      plugin.stop();

      expect(unsubscribe).toHaveBeenCalledTimes(1);
    });
  });
});
