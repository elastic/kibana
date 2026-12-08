/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import { errors } from '@elastic/elasticsearch';
import moment from 'moment';
import { BehaviorSubject, of } from 'rxjs';
import { ByteSizeValue } from '@kbn/config-schema';
import { z } from '@kbn/zod/v4';
import type { PluginInitializerContext, RequestHandlerContext } from '@kbn/core/server';
import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import { usageCollectionPluginMock } from '@kbn/usage-collection-plugin/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { featuresPluginMock } from '@kbn/features-plugin/server/mocks';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { eventLogMock } from '@kbn/event-log-plugin/server/mocks';
import { serverlessPluginMock } from '@kbn/serverless/server/mocks';
import { usageApiPluginMock } from '@kbn/usage-api-plugin/server/mocks';
import { packageRegistryPluginMock } from '@kbn/package-registry-plugin/server/mocks';
import type { ActionType, ActionsApiRequestHandlerContext, InMemoryConnector } from './types';
import type { ActionsConfig } from './config';
import { ActionTypeRegistry } from './action_type_registry';
import type {
  ActionsPluginsSetup,
  ActionsPluginsStart,
  PluginSetupContract,
  PluginStartContract,
} from './plugin';
import { ActionsPlugin } from './plugin';
import {
  ACTIONS_CONNECTOR_CATALOG_ENABLED_FLAG,
  AlertHistoryEsIndexConnectorId,
  DEFAULT_MICROSOFT_EXCHANGE_URL,
  DEFAULT_MICROSOFT_GRAPH_API_SCOPE,
  DEFAULT_MICROSOFT_GRAPH_API_URL,
} from '../common';
import { cloudMock } from '@kbn/cloud-plugin/server/mocks';
import { slack2HitlAction } from '@kbn/connector-topics';
import { getConnectorType } from './fixtures';
import {
  CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE,
  USER_CONNECTOR_TOKEN_SAVED_OBJECT_TYPE,
} from './constants/saved_objects';
import { LeasePool } from './lib';
import { defaultCatalogConfigs, defaultInboundEventsLimitConfigs } from './config';
import { registerConnectorEventTopics } from './inbound/register_connector_event_topics';
import * as publishConnectorEvent from './inbound/publish_connector_event';
import {
  CATALOG_PACKAGE_MAX_UNCOMPRESSED_BYTES,
  CATALOG_START_LOAD_TIMEOUT_MS,
  CATALOG_REQUEST_WAIT_MS,
  CONNECTOR_TYPE_CATALOG_INDEX,
  createEprCatalogSource,
  syncConnectorCatalog,
} from './lib/connector_catalog';
import { loadFixture } from './lib/declarative_connectors/__fixtures__/load_fixture';

jest.mock('./lib/connector_catalog', () => {
  const actual = jest.requireActual('./lib/connector_catalog');
  return {
    ...actual,
    createEprCatalogSource: jest.fn(),
    syncConnectorCatalog: jest.fn(actual.syncConnectorCatalog),
  };
});

function getConfig(overrides = {}) {
  return {
    enabled: true,
    enabledActionTypes: ['*'],
    allowedHosts: ['*'],
    preconfiguredAlertHistoryEsIndex: false,
    preconfigured: {
      preconfiguredServerLog: {
        actionTypeId: '.server-log',
        name: 'preconfigured-server-log',
        config: {},
        secrets: {},
      },
    },
    proxyBypassHosts: undefined,
    proxyOnlyHosts: undefined,
    maxResponseContentLength: new ByteSizeValue(1000000),
    responseTimeout: moment.duration('60s'),
    enableFooterInEmail: true,
    microsoftGraphApiUrl: DEFAULT_MICROSOFT_GRAPH_API_URL,
    microsoftGraphApiScope: DEFAULT_MICROSOFT_GRAPH_API_SCOPE,
    microsoftExchangeUrl: DEFAULT_MICROSOFT_EXCHANGE_URL,
    usage: {
      url: 'ca.path',
    },
    auth: {
      oauth_authorization_code: {
        rate_limits: {
          authorize: { lookbackWindow: '1h', limit: 100 },
          callback: { lookbackWindow: '1h', limit: 100 },
        },
      },
    },
    inboundEvents: {
      enabled: false,
      maxBodyBytes: new ByteSizeValue(1024 * 1024),
      maxEmitted: 25,
      ...defaultInboundEventsLimitConfigs,
    },
    connectorSigningKeys: { enabled: false },
    catalog: { enabled: false, ...defaultCatalogConfigs },
    ...overrides,
  };
}

const sampleConnectorType = getConnectorType({
  id: 'test',
  name: 'test',
});
const indexConnectorType = getConnectorType({
  id: '.index',
  name: 'Index',
});
const serverLogConnectorType = getConnectorType({
  id: '.server-log',
  name: 'Server log',
});
const slackConnectorType = getConnectorType({
  id: '.slack',
  name: 'Slack',
  minimumLicenseRequired: 'gold',
});
const casesConnectorType = getConnectorType({
  id: '.cases',
  name: 'Cases',
  minimumLicenseRequired: 'platinum',
  isSystemActionType: true,
});

describe('Actions Plugin', () => {
  afterEach(() => {
    publishConnectorEvent.setConnectorEventPublisher(undefined);
  });

  describe('setup()', () => {
    let context: PluginInitializerContext;
    let plugin: ActionsPlugin;
    let coreSetup: ReturnType<typeof coreMock.createSetup>;
    let pluginsSetup: jest.Mocked<ActionsPluginsSetup>;

    beforeEach(() => {
      context = coreMock.createPluginInitializerContext<ActionsConfig>({
        enabledActionTypes: ['*'],
        allowedHosts: ['*'],
        preconfiguredAlertHistoryEsIndex: false,
        preconfigured: {},
        maxResponseContentLength: new ByteSizeValue(1000000),
        responseTimeout: moment.duration(60000),
        enableFooterInEmail: true,
        microsoftGraphApiUrl: DEFAULT_MICROSOFT_GRAPH_API_URL,
        microsoftGraphApiScope: DEFAULT_MICROSOFT_GRAPH_API_SCOPE,
        microsoftExchangeUrl: DEFAULT_MICROSOFT_EXCHANGE_URL,
        usage: {
          url: 'ca.path',
        },
        auth: {
          oauth_authorization_code: {
            rate_limits: {
              authorize: { lookbackWindow: '1h', limit: 100 },
              callback: { lookbackWindow: '1h', limit: 100 },
            },
          },
        },
        inboundEvents: {
          enabled: false,
          maxBodyBytes: new ByteSizeValue(1024 * 1024),
          maxEmitted: 25,
          ...defaultInboundEventsLimitConfigs,
        },
        connectorSigningKeys: { enabled: false },
        catalog: { enabled: false, ...defaultCatalogConfigs },
      });
      plugin = new ActionsPlugin(context);
      coreSetup = coreMock.createSetup();

      pluginsSetup = {
        taskManager: taskManagerMock.createSetup(),
        encryptedSavedObjects: encryptedSavedObjectsMock.createSetup(),
        licensing: licensingMock.createSetup(),
        eventLog: eventLogMock.createSetup(),
        usageCollection: usageCollectionPluginMock.createSetupContract(),
        features: featuresPluginMock.createSetup(),
        cloud: cloudMock.createSetup(),
        packageRegistry: packageRegistryPluginMock.createSetupContract(),
        usageApi: usageApiPluginMock.createSetupContract(),
      };
      coreSetup.getStartServices.mockResolvedValue([
        coreMock.createStart(),
        {
          ...pluginsSetup,
          encryptedSavedObjects: encryptedSavedObjectsMock.createStart(),
        },
        {},
      ]);
    });

    it('should log warning when Encrypted Saved Objects plugin is missing encryption key', async () => {
      await plugin.setup(coreSetup, pluginsSetup);
      expect(pluginsSetup.encryptedSavedObjects.canEncrypt).toEqual(false);
      expect(context.logger.get().warn).toHaveBeenCalledWith(
        'APIs are disabled because the Encrypted Saved Objects plugin is missing encryption key. Please set xpack.encryptedSavedObjects.encryptionKey in the kibana.yml or use the bin/kibana-encryption-keys command.'
      );
    });

    it('should always register user_connector_token saved object type and encryption', async () => {
      await plugin.setup(coreSetup, pluginsSetup);
      expect(coreSetup.savedObjects.registerType).toHaveBeenCalledWith(
        expect.objectContaining({ name: USER_CONNECTOR_TOKEN_SAVED_OBJECT_TYPE })
      );
      expect(pluginsSetup.encryptedSavedObjects.registerType).toHaveBeenCalledWith(
        expect.objectContaining({ type: USER_CONNECTOR_TOKEN_SAVED_OBJECT_TYPE })
      );
    });

    it('should always register connector_ingress_credential without encryption', async () => {
      await plugin.setup(coreSetup, pluginsSetup);
      expect(coreSetup.savedObjects.registerType).toHaveBeenCalledWith(
        expect.objectContaining({ name: CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE })
      );
      expect(pluginsSetup.encryptedSavedObjects.registerType).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE })
      );
    });

    it('should expose the same client lease pool before start', async () => {
      const setupContract = await plugin.setup(coreSetup, pluginsSetup);

      const clientLeasePool = setupContract.getClientLeasePool();
      expect(clientLeasePool).toBeInstanceOf(LeasePool);
      expect(setupContract.getClientLeasePool()).toBe(clientLeasePool);
    });

    it('allows only one connector event emitter registration', async () => {
      const setupContract = await plugin.setup(coreSetup, pluginsSetup);
      const emitter = { emit: jest.fn() };

      setupContract.registerConnectorEventEmitter(emitter);
      expect(() => setupContract.registerConnectorEventEmitter({ emit: jest.fn() })).toThrow(
        /only one emitter is supported/
      );
    });

    it('does not register connector event topics while inbound events are disabled', async () => {
      await plugin.setup(coreSetup, pluginsSetup);

      expect(coreSetup.pubsub.registerTopic).not.toHaveBeenCalled();
    });

    it('registers connector event topics when inbound events are enabled', async () => {
      const enabledPlugin = new ActionsPlugin(
        coreMock.createPluginInitializerContext<ActionsConfig>(
          getConfig({
            inboundEvents: {
              enabled: true,
              maxBodyBytes: new ByteSizeValue(1024 * 1024),
              maxEmitted: 25,
              ...defaultInboundEventsLimitConfigs,
            },
          })
        )
      );
      const topics = registerConnectorEventTopics(jest.fn());

      await enabledPlugin.setup(coreSetup, pluginsSetup);

      const registeredNames = coreSetup.pubsub.registerTopic.mock.calls.map(
        ([topic]) => topic.name
      );
      expect(registeredNames).toEqual([...topics.values()].map((topic) => topic.name));
      expect([...topics.keys()]).not.toContain(slack2HitlAction.name);
      expect(registeredNames).not.toContain(slack2HitlAction.name);
    });

    describe('routeHandlerContext.getActionsClient()', () => {
      it('should not throw error when ESO plugin has encryption key', async () => {
        await plugin.setup(coreSetup, {
          ...pluginsSetup,
          encryptedSavedObjects: {
            ...pluginsSetup.encryptedSavedObjects,
            canEncrypt: true,
          },
        });

        expect(coreSetup.http.registerRouteHandlerContext).toHaveBeenCalledTimes(1);
        const handler = coreSetup.http.registerRouteHandlerContext.mock.calls[0] as [
          string,
          Function,
        ];
        expect(handler[0]).toEqual('actions');

        const actionsContextHandler = (await handler[1](
          {
            core: {
              savedObjects: {
                client: {},
              },
              elasticsearch: {
                client: jest.fn(),
              },
            },
          } as unknown as RequestHandlerContext,
          httpServerMock.createKibanaRequest(),
          httpServerMock.createResponseFactory()
        )) as unknown as ActionsApiRequestHandlerContext;
        expect(actionsContextHandler!.getActionsClient()).toBeDefined();
      });

      it('should throw error when ESO plugin is missing encryption key', async () => {
        await plugin.setup(coreSetup, pluginsSetup);

        expect(coreSetup.http.registerRouteHandlerContext).toHaveBeenCalledTimes(1);
        const handler = coreSetup.http.registerRouteHandlerContext.mock.calls[0] as [
          string,
          Function,
        ];
        expect(handler[0]).toEqual('actions');

        const actionsContextHandler = (await handler[1](
          {
            core: {
              savedObjects: {
                client: {},
              },
            },
          } as unknown as RequestHandlerContext,
          httpServerMock.createKibanaRequest(),
          httpServerMock.createResponseFactory()
        )) as unknown as ActionsApiRequestHandlerContext;
        expect(() => actionsContextHandler!.getActionsClient()).toThrowErrorMatchingInlineSnapshot(
          `"Unable to create actions client because the Encrypted Saved Objects plugin is missing encryption key. Please set xpack.encryptedSavedObjects.encryptionKey in the kibana.yml or use the bin/kibana-encryption-keys command."`
        );
      });

      it('the actions client should have the correct in-memory connectors', async () => {
        context = coreMock.createPluginInitializerContext<ActionsConfig>(getConfig());
        const pluginWithPreconfiguredConnectors = new ActionsPlugin(context);

        const coreStart = coreMock.createStart();
        const pluginsStart = {
          licensing: licensingMock.createStart(),
          taskManager: taskManagerMock.createStart(),
          encryptedSavedObjects: encryptedSavedObjectsMock.createStart(),
          eventLog: eventLogMock.createStart(),
        };

        /**
         * 1. In the setup of the actions plugin
         * the preconfigured connectors are being
         * set up. Also, the action router handler context
         * is registered
         */
        const pluginSetup = await pluginWithPreconfiguredConnectors.setup(coreSetup, {
          ...pluginsSetup,
          encryptedSavedObjects: {
            ...pluginsSetup.encryptedSavedObjects,
            canEncrypt: true,
          },
        });

        /**
         * 2. We simulate the registration of
         * a system action by another plugin
         * in the setup
         */
        pluginSetup.registerType(casesConnectorType);

        const handler = coreSetup.http.registerRouteHandlerContext.mock.calls[0];

        /**
         * 3. On start the system actions are being
         * created based on the system action types
         * that got registered on step 2
         */
        await pluginWithPreconfiguredConnectors.start(coreStart, pluginsStart);

        const actionsContextHandler = (await handler[1](
          {
            core: {
              savedObjects: {
                client: {},
              },
              elasticsearch: {
                client: jest.fn(),
              },
            },
          } as unknown as RequestHandlerContext,
          httpServerMock.createKibanaRequest(),
          httpServerMock.createResponseFactory()
        )) as unknown as ActionsApiRequestHandlerContext;

        /**
         * 4. We verify that the actions client inside
         * the router context has the correct system connectors
         * that got set up on start (step 3).
         */
        // @ts-expect-error: inMemoryConnectors can be accessed
        expect(actionsContextHandler.getActionsClient().context.inMemoryConnectors).toEqual([
          {
            id: 'preconfiguredServerLog',
            actionTypeId: '.server-log',
            name: 'preconfigured-server-log',
            config: {},
            secrets: {},
            isDeprecated: false,
            isPreconfigured: true,
            isSystemAction: false,
            isConnectorTypeDeprecated: false,
          },
          {
            id: 'system-connector-.cases',
            actionTypeId: '.cases',
            name: 'Cases',
            config: {},
            secrets: {},
            isDeprecated: false,
            isPreconfigured: false,
            isSystemAction: true,
            isMissingSecrets: false,
            isConnectorTypeDeprecated: false,
          },
        ]);
      });
    });

    describe('registerType()', () => {
      let setup: PluginSetupContract;

      beforeEach(async () => {
        // coreMock.createSetup doesn't support Plugin generics

        setup = await plugin.setup(coreSetup as any, pluginsSetup);
      });

      it('should throw error when license type is invalid', async () => {
        expect(() =>
          setup.registerType({
            ...sampleConnectorType,
            // we're faking an invalid value, this requires stripping the typing

            minimumLicenseRequired: 'foo' as any,
          })
        ).toThrowErrorMatchingInlineSnapshot(`"\\"foo\\" is not a valid license type"`);
      });

      it('should throw error when license type is less than gold', async () => {
        expect(() =>
          setup.registerType({
            ...sampleConnectorType,
            minimumLicenseRequired: 'basic',
          })
        ).toThrowErrorMatchingInlineSnapshot(
          `"Third party action type \\"test\\" can only set minimumLicenseRequired to a gold license or higher"`
        );
      });

      it('should not throw when license type is gold', async () => {
        setup.registerType({
          ...sampleConnectorType,
          minimumLicenseRequired: 'gold',
        });
      });

      it('should not throw when license type is higher than gold', async () => {
        setup.registerType({
          ...sampleConnectorType,
          minimumLicenseRequired: 'platinum',
        });
      });
    });

    describe('isPreconfiguredConnector', () => {
      function setup(config: ActionsConfig) {
        context = coreMock.createPluginInitializerContext<ActionsConfig>(config);
        plugin = new ActionsPlugin(context);
        coreSetup = coreMock.createSetup();
        pluginsSetup = {
          taskManager: taskManagerMock.createSetup(),
          encryptedSavedObjects: encryptedSavedObjectsMock.createSetup(),
          licensing: licensingMock.createSetup(),
          eventLog: eventLogMock.createSetup(),
          usageCollection: usageCollectionPluginMock.createSetupContract(),
          features: featuresPluginMock.createSetup(),
          cloud: cloudMock.createSetup(),
          packageRegistry: packageRegistryPluginMock.createSetupContract(),
        };
      }

      it('should correctly return whether connector is preconfigured', async () => {
        setup(getConfig());
        // coreMock.createSetup doesn't support Plugin generics

        const pluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);

        expect(pluginSetup.isPreconfiguredConnector('preconfiguredServerLog')).toEqual(true);
        expect(pluginSetup.isPreconfiguredConnector('anotherConnectorId')).toEqual(false);
      });
    });

    describe('setEnabledConnectorTypes (works only on serverless)', () => {
      function setup(config: ActionsConfig) {
        context = coreMock.createPluginInitializerContext<ActionsConfig>(config);
        plugin = new ActionsPlugin(context);
        coreSetup = coreMock.createSetup();
        pluginsSetup = {
          taskManager: taskManagerMock.createSetup(),
          encryptedSavedObjects: encryptedSavedObjectsMock.createSetup(),
          licensing: licensingMock.createSetup(),
          eventLog: eventLogMock.createSetup(),
          usageCollection: usageCollectionPluginMock.createSetupContract(),
          features: featuresPluginMock.createSetup(),
          serverless: serverlessPluginMock.createSetupContract(),
          cloud: cloudMock.createSetup(),
          packageRegistry: packageRegistryPluginMock.createSetupContract(),
        };
      }

      it('should set connector type enabled', async () => {
        setup(getConfig());
        // coreMock.createSetup doesn't support Plugin generics

        const pluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);
        const coreStart = coreMock.createStart();
        const pluginsStart = {
          licensing: licensingMock.createStart(),
          taskManager: taskManagerMock.createStart(),
          encryptedSavedObjects: encryptedSavedObjectsMock.createStart(),
          eventLog: eventLogMock.createStart(),
        };
        const pluginStart = plugin.start(coreStart, pluginsStart);

        pluginSetup.registerType(serverLogConnectorType);
        pluginSetup.registerType(slackConnectorType);
        pluginSetup.setEnabledConnectorTypes(['.server-log']);
        expect(pluginStart.isActionTypeEnabled('.server-log')).toBeTruthy();
        expect(pluginStart.isActionTypeEnabled('.slack')).toBeFalsy();
      });

      it('should set connector type enabled and check isActionTypeEnabled with plugin setup method', async () => {
        setup(getConfig());
        // coreMock.createSetup doesn't support Plugin generics

        const pluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);

        pluginSetup.registerType(serverLogConnectorType);
        pluginSetup.registerType(slackConnectorType);
        pluginSetup.setEnabledConnectorTypes(['.server-log']);

        // checking isActionTypeEnabled via plugin setup, not plugin start
        expect(pluginSetup.isActionTypeEnabled('.server-log')).toBeTruthy();
        expect(pluginSetup.isActionTypeEnabled('.slack')).toBeFalsy();
      });

      it('should set all the connector types enabled when null or ["*"] passed', async () => {
        setup(getConfig());
        // coreMock.createSetup doesn't support Plugin generics

        const pluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);
        const coreStart = coreMock.createStart();
        const pluginsStart = {
          licensing: licensingMock.createStart(),
          taskManager: taskManagerMock.createStart(),
          encryptedSavedObjects: encryptedSavedObjectsMock.createStart(),
          eventLog: eventLogMock.createStart(),
        };
        const pluginStart = plugin.start(coreStart, pluginsStart);

        pluginSetup.registerType(serverLogConnectorType);
        pluginSetup.registerType(indexConnectorType);
        pluginSetup.setEnabledConnectorTypes(['*']);
        expect(pluginStart.isActionTypeEnabled('.server-log')).toBeTruthy();
        expect(pluginStart.isActionTypeEnabled('.index')).toBeTruthy();
      });

      it('should set all the connector types disabled when [] passed', async () => {
        setup(getConfig());
        // coreMock.createSetup doesn't support Plugin generics

        const pluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);
        const coreStart = coreMock.createStart();
        const pluginsStart = {
          licensing: licensingMock.createStart(),
          taskManager: taskManagerMock.createStart(),
          encryptedSavedObjects: encryptedSavedObjectsMock.createStart(),
          eventLog: eventLogMock.createStart(),
        };
        const pluginStart = plugin.start(coreStart, pluginsStart);

        pluginSetup.registerType(serverLogConnectorType);
        pluginSetup.registerType(indexConnectorType);
        pluginSetup.setEnabledConnectorTypes([]);
        expect(pluginStart.isActionTypeEnabled('.server-log')).toBeFalsy();
        expect(pluginStart.isActionTypeEnabled('.index')).toBeFalsy();
      });

      it('should throw if the enabledActionTypes is already set by the config', async () => {
        setup({ ...getConfig(), enabledActionTypes: ['.email'] });
        // coreMock.createSetup doesn't support Plugin generics

        const pluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);

        expect(() => pluginSetup.setEnabledConnectorTypes(['.index'])).toThrow(
          "Enabled connector types can be set only if they haven't already been set in the config"
        );
      });
    });
  });

  describe('start()', () => {
    let context: PluginInitializerContext;
    let plugin: ActionsPlugin;
    let coreSetup: ReturnType<typeof coreMock.createSetup>;
    let coreStart: ReturnType<typeof coreMock.createStart>;
    let pluginsSetup: jest.Mocked<ActionsPluginsSetup>;
    let pluginsStart: jest.Mocked<ActionsPluginsStart>;

    beforeEach(() => {
      context = coreMock.createPluginInitializerContext<ActionsConfig>({
        enabledActionTypes: ['*'],
        allowedHosts: ['*'],
        preconfiguredAlertHistoryEsIndex: false,
        preconfigured: {
          preconfiguredServerLog: {
            actionTypeId: '.server-log',
            name: 'preconfigured-server-log',
            config: {},
            secrets: {},
          },
        },
        maxResponseContentLength: new ByteSizeValue(1000000),
        responseTimeout: moment.duration(60000),
        enableFooterInEmail: true,
        microsoftGraphApiUrl: DEFAULT_MICROSOFT_GRAPH_API_URL,
        microsoftGraphApiScope: DEFAULT_MICROSOFT_GRAPH_API_SCOPE,
        microsoftExchangeUrl: DEFAULT_MICROSOFT_EXCHANGE_URL,
        usage: {
          url: 'ca.path',
        },
        auth: {
          oauth_authorization_code: {
            rate_limits: {
              authorize: { lookbackWindow: '1h', limit: 100 },
              callback: { lookbackWindow: '1h', limit: 100 },
            },
          },
        },
        inboundEvents: {
          enabled: false,
          maxBodyBytes: new ByteSizeValue(1024 * 1024),
          maxEmitted: 25,
          ...defaultInboundEventsLimitConfigs,
        },
        connectorSigningKeys: { enabled: false },
        catalog: { enabled: false, ...defaultCatalogConfigs },
      });
      plugin = new ActionsPlugin(context);
      coreSetup = coreMock.createSetup();
      coreStart = coreMock.createStart();
      pluginsSetup = {
        taskManager: taskManagerMock.createSetup(),
        encryptedSavedObjects: encryptedSavedObjectsMock.createSetup(),
        licensing: licensingMock.createSetup(),
        eventLog: eventLogMock.createSetup(),
        usageCollection: usageCollectionPluginMock.createSetupContract(),
        features: featuresPluginMock.createSetup(),
        cloud: cloudMock.createSetup(),
        packageRegistry: packageRegistryPluginMock.createSetupContract(),
      };
      pluginsStart = {
        licensing: licensingMock.createStart(),
        taskManager: taskManagerMock.createStart(),
        encryptedSavedObjects: encryptedSavedObjectsMock.createStart(),
        eventLog: eventLogMock.createStart(),
      };
    });

    it('should throw when there is an invalid connector type in enabledActionTypes', async () => {
      const pluginSetup = await plugin.setup(coreSetup, {
        ...pluginsSetup,
        encryptedSavedObjects: {
          ...pluginsSetup.encryptedSavedObjects,
          canEncrypt: true,
        },
        serverless: serverlessPluginMock.createSetupContract(),
      });

      pluginSetup.registerType(serverLogConnectorType);

      pluginSetup.setEnabledConnectorTypes(['.server-log', 'non-existing']);

      await expect(async () =>
        plugin.start(coreStart, {
          ...pluginsStart,
          serverless: serverlessPluginMock.createStartContract(),
        })
      ).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Action type \\"non-existing\\" is not registered."`
      );
    });

    describe('connector event publisher', () => {
      let setPublisher: jest.SpiedFunction<typeof publishConnectorEvent.setConnectorEventPublisher>;

      beforeEach(() => {
        setPublisher = jest.spyOn(publishConnectorEvent, 'setConnectorEventPublisher');
      });

      afterEach(() => {
        setPublisher.mockRestore();
      });

      it('does not install a publisher while inbound events are disabled', async () => {
        await plugin.setup(coreSetup, pluginsSetup);
        plugin.start(coreStart, pluginsStart);

        expect(setPublisher).not.toHaveBeenCalled();
      });

      it('installs the publisher with the topics registered in setup', async () => {
        const enabledPlugin = new ActionsPlugin(
          coreMock.createPluginInitializerContext<ActionsConfig>(
            getConfig({
              inboundEvents: {
                enabled: true,
                maxBodyBytes: new ByteSizeValue(1024 * 1024),
                maxEmitted: 25,
                ...defaultInboundEventsLimitConfigs,
              },
            })
          )
        );
        const topics = registerConnectorEventTopics(jest.fn());

        await enabledPlugin.setup(coreSetup, pluginsSetup);
        enabledPlugin.start(coreStart, pluginsStart);

        expect(setPublisher).toHaveBeenCalledTimes(1);
        const [publisher] = setPublisher.mock.calls[0];
        expect(publisher).toEqual(
          expect.objectContaining({
            pubsub: coreStart.pubsub,
          })
        );
        if (publisher) {
          expect([...publisher.topics.keys()]).toEqual([...topics.keys()]);
        }
      });
    });

    describe('connector catalog feature flag', () => {
      it('subscribes to the connector catalog feature flag with a false fallback', async () => {
        await plugin.setup(coreSetup, pluginsSetup);
        plugin.start(coreStart, pluginsStart);

        expect(coreStart.featureFlags.getBooleanValue$).toHaveBeenCalledWith(
          ACTIONS_CONNECTOR_CATALOG_ENABLED_FLAG,
          false
        );
      });

      it('unsubscribes from the connector catalog feature flag on stop', async () => {
        const connectorCatalogEnabled$ = new BehaviorSubject(false);
        coreStart.featureFlags.getBooleanValue$.mockReturnValue(connectorCatalogEnabled$);

        await plugin.setup(coreSetup, pluginsSetup);
        plugin.start(coreStart, pluginsStart);
        expect(connectorCatalogEnabled$.observed).toBe(true);

        plugin.stop();
        expect(connectorCatalogEnabled$.observed).toBe(false);
      });
    });

    describe('connector catalog', () => {
      const SPEC_TYPE_ID = '.abuseipdb';
      const flush = () => new Promise((resolve) => setImmediate(resolve));
      const createSource = jest.mocked(createEprCatalogSource);
      const source = {
        getLatestVersion: jest.fn(),
        getManifest: jest.fn(),
        getDefinition: jest.fn(),
        getAsset: jest.fn(),
      };

      beforeEach(() => {
        createSource.mockReset().mockReturnValue(source);
        jest.mocked(syncConnectorCatalog).mockClear();
        source.getLatestVersion.mockReset().mockResolvedValue('2026.11.1');
        source.getManifest.mockReset();
      });

      const manifestDoc = {
        _index: CONNECTOR_TYPE_CATALOG_INDEX,
        _id: 'manifest',
        found: true,
        _seq_no: 0,
        _primary_term: 1,
        _source: {
          type: 'manifest',
          raw: JSON.stringify({ connectors: [{ id: SPEC_TYPE_ID, version: '1.1' }] }),
        },
      };

      const notFound = () =>
        new errors.ResponseError({
          statusCode: 404,
          body: { found: false },
          headers: {},
          warnings: [],
          meta: {} as never,
        });

      const getEsClient = () => coreStart.elasticsearch.client.asInternalUser as jest.Mocked<any>;

      const seedCatalog = () => {
        const esClient = getEsClient();
        esClient.get.mockResolvedValue(manifestDoc);
        esClient.mget.mockResolvedValue({
          docs: [
            {
              _index: CONNECTOR_TYPE_CATALOG_INDEX,
              _id: `definition:${SPEC_TYPE_ID}@1.1`,
              found: true,
              _source: {
                type: 'definition',
                connectorId: SPEC_TYPE_ID,
                version: '1.1',
                yaml: loadFixture('abuseipdb-1.1.yaml'),
                contentHash: 'sha256:abuseipdb',
                catalogVersion: '2026.11.1',
              },
            },
          ],
        });
      };

      const setupPlugin = async (
        enabledActionTypes?: string[],
        { catalogEnabled = true }: { catalogEnabled?: boolean } = {}
      ) => {
        context = coreMock.createPluginInitializerContext<ActionsConfig>({
          ...getConfig({
            catalog: { ...defaultCatalogConfigs, enabled: catalogEnabled },
          }),
          ...(enabledActionTypes && { enabledActionTypes }),
        });
        plugin = new ActionsPlugin(context);
        return plugin.setup(coreSetup, {
          ...pluginsSetup,
          encryptedSavedObjects: { ...pluginsSetup.encryptedSavedObjects, canEncrypt: true },
          ...(enabledActionTypes && { serverless: serverlessPluginMock.createSetupContract() }),
        });
      };

      const startServerlessPlugin = () =>
        plugin.start(coreStart, {
          ...pluginsStart,
          serverless: serverlessPluginMock.createStartContract(),
        });

      const getTypeIds = (pluginStart: PluginStartContract) => pluginStart.getAllTypes();

      describe('config on', () => {
        it('knows in-tree types only before ready, and the spec type after', async () => {
          seedCatalog();
          const catalogRead = Promise.withResolvers<object>();
          getEsClient().get.mockReturnValue(catalogRead.promise);
          await setupPlugin();
          const registerSpy = jest.spyOn(ActionTypeRegistry.prototype, 'register');

          const pluginStart = plugin.start(coreStart, pluginsStart);
          await flush();

          expect(getTypeIds(pluginStart)).not.toContain(SPEC_TYPE_ID);
          expect(() => pluginStart.isActionTypeEnabled(SPEC_TYPE_ID)).toThrow(
            `Action type "${SPEC_TYPE_ID}" is not registered.`
          );

          catalogRead.resolve(manifestDoc);
          await pluginStart.whenCatalogReady();

          expect(registerSpy).toHaveBeenCalledWith(expect.objectContaining({ id: SPEC_TYPE_ID }));
          expect(getTypeIds(pluginStart)).toContain(SPEC_TYPE_ID);
          expect(createSource).not.toHaveBeenCalled();
          expect(() => pluginStart.isActionTypeEnabled(SPEC_TYPE_ID)).not.toThrow();
          registerSpy.mockRestore();
        });

        it('returns from start while sync is pending and registers the type before ready', async () => {
          seedCatalog();
          const remoteManifest = JSON.stringify({
            catalogVersion: '2026.11.1',
            connectors: [
              {
                id: SPEC_TYPE_ID,
                version: '1.1',
                definitionUrl: 'abuseipdb.yaml',
                contentHash: `sha256:${'a'.repeat(64)}`,
              },
            ],
          });
          getEsClient()
            .get.mockRejectedValueOnce(notFound())
            // The sync step reads a stored manifest without a catalog version.
            .mockResolvedValueOnce(manifestDoc)
            .mockResolvedValue({
              ...manifestDoc,
              _source: { ...manifestDoc._source, raw: remoteManifest },
            });
          const { promise, resolve } = Promise.withResolvers<string>();
          source.getManifest.mockReturnValue(promise);
          await setupPlugin();

          const pluginStart = plugin.start(coreStart, pluginsStart);
          const onReady = jest.fn();
          const ready = pluginStart.whenCatalogReady().then(onReady);
          await flush();

          expect(pluginsSetup.packageRegistry.createClient).toHaveBeenCalledWith({
            read: expect.any(Function),
          });
          expect(createSource).toHaveBeenCalledWith(
            expect.objectContaining({
              client: jest.mocked(pluginsSetup.packageRegistry.createClient).mock.results[0].value,
              packageName: 'kibana_connector_specs',
              maxUnpackedBytes: CATALOG_PACKAGE_MAX_UNCOMPRESSED_BYTES,
            })
          );
          expect(syncConnectorCatalog).toHaveBeenCalledTimes(1);
          expect(source.getManifest).toHaveBeenCalledTimes(1);
          expect(onReady).not.toHaveBeenCalled();
          // The stored manifest check at start and the stored manifest read of the sync step.
          expect(getEsClient().get).toHaveBeenCalledTimes(2);
          expect(getTypeIds(pluginStart)).not.toContain(SPEC_TYPE_ID);

          resolve(remoteManifest);
          await ready;

          expect(getEsClient().get).toHaveBeenCalledTimes(3);
          expect(getTypeIds(pluginStart)).toContain(SPEC_TYPE_ID);
        });

        it('skips the sync and the registry when a manifest is stored', async () => {
          seedCatalog();
          await setupPlugin();

          const pluginStart = plugin.start(coreStart, pluginsStart);
          await pluginStart.whenCatalogReady();

          expect(createSource).not.toHaveBeenCalled();
          expect(syncConnectorCatalog).not.toHaveBeenCalled();
          expect(context.logger.get().debug).toHaveBeenCalledWith(
            'A connector catalog manifest is stored. Skipping the catalog sync at start.'
          );
          expect(getTypeIds(pluginStart)).toContain(SPEC_TYPE_ID);
        });

        it('warns and registers a stored type when sync fails', async () => {
          seedCatalog();
          getEsClient().get.mockRejectedValueOnce(notFound()).mockResolvedValue(manifestDoc);
          source.getManifest.mockRejectedValue(new Error('source unavailable'));
          await setupPlugin();

          const pluginStart = plugin.start(coreStart, pluginsStart);
          await expect(pluginStart.whenCatalogReady()).resolves.toBeUndefined();

          expect(context.logger.get().warn).toHaveBeenCalledWith(
            'The connector catalog sync failed: source unavailable'
          );
          expect(getTypeIds(pluginStart)).toContain(SPEC_TYPE_ID);
          expect(getEsClient().index).not.toHaveBeenCalled();
        });

        it('registers no catalog types and writes nothing when the catalog index is missing', async () => {
          seedCatalog();
          const missing = new errors.ResponseError({
            statusCode: 404,
            body: { found: false },
            headers: {},
            warnings: [],
            meta: {} as never,
          });
          getEsClient().get.mockRejectedValue(missing);
          await setupPlugin();

          const pluginStart = plugin.start(coreStart, pluginsStart);

          await expect(pluginStart.whenCatalogReady()).resolves.toBeUndefined();
          expect(getTypeIds(pluginStart)).not.toContain(SPEC_TYPE_ID);
          expect(getEsClient().mget).not.toHaveBeenCalled();
          expect(getEsClient().index).not.toHaveBeenCalled();
          expect(getEsClient().indices.create).not.toHaveBeenCalled();
          expect(getEsClient().indices.putIndexTemplate).not.toHaveBeenCalled();
        });

        it('resolves whenCatalogReady() when the read fails', async () => {
          seedCatalog();
          getEsClient().get.mockRejectedValue(new Error('read failed'));
          await setupPlugin();

          const pluginStart = plugin.start(coreStart, pluginsStart);

          await expect(pluginStart.whenCatalogReady()).resolves.toBeUndefined();
          expect(getTypeIds(pluginStart)).not.toContain(SPEC_TYPE_ID);
        });

        it('starts synchronously and accepts a configured type after a delayed catalog load', async () => {
          seedCatalog();

          await setupPlugin([SPEC_TYPE_ID]);
          const pluginStart = startServerlessPlugin();

          await pluginStart.whenCatalogReady();
          await flush();

          expect(getTypeIds(pluginStart)).toContain(SPEC_TYPE_ID);
          expect(context.logger.get().warn).not.toHaveBeenCalledWith(
            expect.stringContaining('are not registered')
          );
        });

        it('does not warn about a configured type when the plugin stops before the catalog load ends', async () => {
          const read = Promise.withResolvers<object>();
          getEsClient().get.mockReturnValue(read.promise);

          await setupPlugin([SPEC_TYPE_ID]);
          const pluginStart = startServerlessPlugin();
          plugin.stop();
          await pluginStart.whenCatalogReady();
          await flush();

          expect(context.logger.get().warn).not.toHaveBeenCalledWith(
            expect.stringContaining('are not registered')
          );
        });

        it('warns about a configured type that is still missing after the catalog load', async () => {
          getEsClient().get.mockResolvedValue({
            _index: CONNECTOR_TYPE_CATALOG_INDEX,
            _id: 'manifest',
            found: false,
          });

          await setupPlugin(['non-existing']);
          const pluginStart = startServerlessPlugin();

          await pluginStart.whenCatalogReady();

          expect(context.logger.get().warn).toHaveBeenCalledWith(
            'Connector types [non-existing] in xpack.actions.enabledActionTypes are not registered.'
          );
        });
      });

      describe('requests before the first load ends', () => {
        const getPendingState = (promise: Promise<unknown>) =>
          Promise.race([promise.then(() => 'resolved'), flush().then(() => 'pending')]);

        it('keeps the route handler context and the actions client pending, then resolves them', async () => {
          seedCatalog();
          let resolveGet: (value: unknown) => void = () => {};
          getEsClient().get.mockReturnValue(
            new Promise((resolve) => {
              resolveGet = resolve;
            })
          );
          await setupPlugin();
          const [, contextHandler] = coreSetup.http.registerRouteHandlerContext.mock
            .calls[0] as unknown as [string, Function];
          const pluginStart = plugin.start(coreStart, pluginsStart);

          const routeContext = contextHandler(
            { core: { elasticsearch: { client: jest.fn() }, savedObjects: { client: {} } } },
            httpServerMock.createKibanaRequest(),
            httpServerMock.createResponseFactory()
          ) as Promise<ActionsApiRequestHandlerContext>;
          const clientPromise = pluginStart.getActionsClientWithRequest(
            httpServerMock.createKibanaRequest()
          );

          expect(await getPendingState(routeContext)).toBe('pending');
          expect(await getPendingState(clientPromise)).toBe('pending');

          resolveGet(manifestDoc);
          await pluginStart.whenCatalogReady();

          await expect(routeContext).resolves.toBeDefined();
          await expect(clientPromise).resolves.toBeDefined();
          expect(pluginStart.listTypes().map(({ id }) => id)).toContain(SPEC_TYPE_ID);
        });
      });

      describe('request wait cap', () => {
        beforeEach(() => {
          jest.useFakeTimers();
        });

        afterEach(() => {
          jest.useRealTimers();
        });

        const trackSettled = (promise: Promise<unknown>) => {
          const state = { settled: false };
          const markSettled = () => {
            state.settled = true;
          };
          promise.then(markSettled, markSettled);
          return state;
        };

        const requestClient = (pluginStart: PluginStartContract) =>
          trackSettled(
            pluginStart.getActionsClientWithRequest(httpServerMock.createKibanaRequest())
          );

        it('lets a request at boot continue at 10 s with in-tree types only, and the load still ends later', async () => {
          seedCatalog();
          const catalogRead = Promise.withResolvers<object>();
          getEsClient().get.mockReturnValue(catalogRead.promise);
          await setupPlugin();
          const taskManager = taskManagerMock.createStart();
          taskManager.aggregate.mockResolvedValue({
            took: 1,
            timed_out: false,
            _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
            hits: { total: { value: 0, relation: 'eq' }, max_score: null, hits: [] },
          });
          const internalRepository = coreStart.savedObjects.createInternalRepository();
          jest.mocked(internalRepository.bulkCreate).mockResolvedValue({ saved_objects: [] });
          const pluginStart = plugin.start(coreStart, { ...pluginsStart, taskManager });

          const [, contextHandler] = coreSetup.http.registerRouteHandlerContext.mock
            .calls[0] as unknown as [string, Function];
          const clientPromise = pluginStart.getActionsClientWithRequest(
            httpServerMock.createKibanaRequest()
          );
          const request = trackSettled(clientPromise);
          const routeContextPromise: Promise<ActionsApiRequestHandlerContext> = contextHandler(
            { core: { elasticsearch: { client: jest.fn() }, savedObjects: { client: {} } } },
            httpServerMock.createKibanaRequest(),
            httpServerMock.createResponseFactory()
          );
          const routeContext = trackSettled(routeContextPromise);
          // An allowed requester waits for the catalog before it enqueues.
          const unsecuredPromise = pluginStart
            .getUnsecuredActionsClient()
            .bulkEnqueueExecution('functional_tester', []);
          const unsecuredClient = trackSettled(unsecuredPromise);
          const ready = trackSettled(pluginStart.whenCatalogReady());

          await jest.advanceTimersByTimeAsync(CATALOG_REQUEST_WAIT_MS - 1);
          expect(request.settled).toBe(false);
          expect(routeContext.settled).toBe(false);
          expect(unsecuredClient.settled).toBe(false);

          await jest.advanceTimersByTimeAsync(1);
          await expect(clientPromise).resolves.toBeDefined();
          await expect(routeContextPromise).resolves.toBeDefined();
          await expect(unsecuredPromise).resolves.toBeDefined();
          expect(internalRepository.bulkCreate).toHaveBeenCalledTimes(1);
          expect(ready.settled).toBe(false);
          expect(getTypeIds(pluginStart)).not.toContain(SPEC_TYPE_ID);

          catalogRead.resolve(manifestDoc);
          await jest.advanceTimersByTimeAsync(0);

          await expect(pluginStart.whenCatalogReady()).resolves.toBeUndefined();
          expect(getTypeIds(pluginStart)).toContain(SPEC_TYPE_ID);
        });

        it('does not make a request made after 10 s wait', async () => {
          getEsClient().get.mockReturnValue(new Promise(() => {}));
          await setupPlugin();
          const pluginStart = plugin.start(coreStart, pluginsStart);

          await jest.advanceTimersByTimeAsync(CATALOG_REQUEST_WAIT_MS);
          const request = requestClient(pluginStart);
          await jest.advanceTimersByTimeAsync(0);

          expect(request.settled).toBe(true);
        });

        it('ends the load at 30 s and resolves whenCatalogReady() then', async () => {
          // The sync finds no stored manifest and fails at once; then the load hangs.
          getEsClient()
            .get.mockRejectedValueOnce(notFound())
            .mockRejectedValueOnce(notFound())
            .mockReturnValue(new Promise(() => {}));
          source.getLatestVersion.mockRejectedValue(new Error('registry unavailable'));
          await setupPlugin();
          const pluginStart = plugin.start(coreStart, pluginsStart);
          const ready = trackSettled(pluginStart.whenCatalogReady());

          await jest.advanceTimersByTimeAsync(CATALOG_START_LOAD_TIMEOUT_MS - 1);
          expect(ready.settled).toBe(false);

          await jest.advanceTimersByTimeAsync(1);
          expect(ready.settled).toBe(true);
          expect(jest.getTimerCount()).toBe(0);
        });

        it('does not wait and creates no timer when the catalog config is off, even with the feature flag on', async () => {
          coreStart.featureFlags.getBooleanValue$.mockReturnValue(of(true));
          await setupPlugin(undefined, { catalogEnabled: false });
          const pluginStart = plugin.start(coreStart, pluginsStart);

          expect(jest.getTimerCount()).toBe(0);
          const request = requestClient(pluginStart);
          await jest.advanceTimersByTimeAsync(0);

          expect(request.settled).toBe(true);
        });

        it('waits only until the load is ready on a normal load, and leaves no timer', async () => {
          seedCatalog();
          const catalogRead = Promise.withResolvers<object>();
          getEsClient().get.mockReturnValue(catalogRead.promise);
          await setupPlugin();
          const pluginStart = plugin.start(coreStart, pluginsStart);

          const request = requestClient(pluginStart);
          await jest.advanceTimersByTimeAsync(2_000);
          expect(request.settled).toBe(false);

          catalogRead.resolve(manifestDoc);
          await jest.advanceTimersByTimeAsync(0);

          expect(request.settled).toBe(true);
          expect(getTypeIds(pluginStart)).toContain(SPEC_TYPE_ID);
          expect(jest.getTimerCount()).toBe(0);
        });

        it('clears the timer on stop()', async () => {
          getEsClient().get.mockReturnValue(new Promise(() => {}));
          await setupPlugin();
          plugin.start(coreStart, pluginsStart);

          plugin.stop();
          await jest.advanceTimersByTimeAsync(0);

          expect(jest.getTimerCount()).toBe(0);
        });
      });

      describe('config off', () => {
        beforeEach(() => {
          coreStart.featureFlags.getBooleanValue$.mockReturnValue(of(true));
        });

        it('throws on start when a catalog type is in the allowlist', async () => {
          await setupPlugin([SPEC_TYPE_ID], { catalogEnabled: false });

          expect(() => startServerlessPlugin()).toThrow(
            `Action type "${SPEC_TYPE_ID}" is not registered.`
          );
        });

        it('does not call Elasticsearch for the catalog index, even when the flag is on', async () => {
          seedCatalog();
          await setupPlugin(undefined, { catalogEnabled: false });

          const pluginStart = plugin.start(coreStart, pluginsStart);
          await pluginStart.whenCatalogReady();

          const esClient = getEsClient();
          expect(createSource).not.toHaveBeenCalled();
          expect(syncConnectorCatalog).not.toHaveBeenCalled();
          expect(source.getManifest).not.toHaveBeenCalled();
          expect(esClient.get).not.toHaveBeenCalled();
          expect(esClient.mget).not.toHaveBeenCalled();
          expect(esClient.index).not.toHaveBeenCalled();
          expect(esClient.indices.create).not.toHaveBeenCalled();
          expect(esClient.indices.putIndexTemplate).not.toHaveBeenCalled();
          expect(getTypeIds(pluginStart)).not.toContain(SPEC_TYPE_ID);
        });
      });
    });

    describe('getActionsClientWithRequest()', () => {
      it('should not throw error when ESO plugin has encryption key', async () => {
        await plugin.setup(coreSetup, {
          ...pluginsSetup,
          encryptedSavedObjects: {
            ...pluginsSetup.encryptedSavedObjects,
            canEncrypt: true,
          },
        });
        const pluginStart = await plugin.start(coreStart, pluginsStart);

        await pluginStart.getActionsClientWithRequest(httpServerMock.createKibanaRequest());
      });

      it('should throw error when ESO plugin is missing encryption key', async () => {
        await plugin.setup(coreSetup, pluginsSetup);
        const pluginStart = await plugin.start(coreStart, pluginsStart);

        expect(pluginsSetup.encryptedSavedObjects.canEncrypt).toEqual(false);
        await expect(
          pluginStart.getActionsClientWithRequest(httpServerMock.createKibanaRequest())
        ).rejects.toThrowErrorMatchingInlineSnapshot(
          `"Unable to create actions client because the Encrypted Saved Objects plugin is missing encryption key. Please set xpack.encryptedSavedObjects.encryptionKey in the kibana.yml or use the bin/kibana-encryption-keys command."`
        );
      });
    });

    describe('inMemoryConnectors', () => {
      function setup(config: ActionsConfig) {
        context = coreMock.createPluginInitializerContext<ActionsConfig>(config);
        plugin = new ActionsPlugin(context);
        coreSetup = coreMock.createSetup();
        coreStart = coreMock.createStart();
        pluginsSetup = {
          taskManager: taskManagerMock.createSetup(),
          encryptedSavedObjects: encryptedSavedObjectsMock.createSetup(),
          licensing: licensingMock.createSetup(),
          eventLog: eventLogMock.createSetup(),
          usageCollection: usageCollectionPluginMock.createSetupContract(),
          features: featuresPluginMock.createSetup(),
          cloud: cloudMock.createSetup(),
          packageRegistry: packageRegistryPluginMock.createSetupContract(),
        };
        pluginsStart = {
          licensing: licensingMock.createStart(),
          taskManager: taskManagerMock.createStart(),
          encryptedSavedObjects: encryptedSavedObjectsMock.createStart(),
          eventLog: eventLogMock.createStart(),
        };
      }

      describe('Preconfigured connectors', () => {
        it('should handle preconfigured actions', async () => {
          setup(getConfig());
          // coreMock.createSetup doesn't support Plugin generics

          const pluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);
          pluginSetup.registerType(serverLogConnectorType);

          const pluginStart = await plugin.start(coreStart, pluginsStart);

          expect(pluginStart.inMemoryConnectors.length).toEqual(1);
          expect(pluginStart.isActionExecutable('preconfiguredServerLog', '.server-log')).toBe(
            true
          );
        });

        it('should handle preconfiguredAlertHistoryEsIndex = true', async () => {
          setup(getConfig({ preconfiguredAlertHistoryEsIndex: true }));

          const pluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);
          pluginSetup.registerType(indexConnectorType);

          const pluginStart = await plugin.start(coreStart, pluginsStart);

          expect(pluginStart.inMemoryConnectors.length).toEqual(2);
          expect(
            pluginStart.isActionExecutable('preconfigured-alert-history-es-index', '.index')
          ).toBe(true);
        });

        it('should not allow preconfigured connector with same ID as AlertHistoryEsIndexConnectorId', async () => {
          setup(
            getConfig({
              preconfigured: {
                [AlertHistoryEsIndexConnectorId]: {
                  actionTypeId: '.index',
                  name: 'clashing preconfigured index connector',
                  config: {},
                  secrets: {},
                },
              },
            })
          );
          // coreMock.createSetup doesn't support Plugin generics

          await plugin.setup(coreSetup as any, pluginsSetup);
          const pluginStart = await plugin.start(coreStart, pluginsStart);

          expect(pluginStart.inMemoryConnectors.length).toEqual(0);
          expect(context.logger.get().warn).toHaveBeenCalledWith(
            `Preconfigured connectors cannot have the id "${AlertHistoryEsIndexConnectorId}" because this is a reserved id.`
          );
        });
      });

      describe('System actions', () => {
        it('should set system actions correctly', async () => {
          setup(getConfig());
          // coreMock.createSetup doesn't support Plugin generics

          const pluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);

          const platinumLicense = licensingMock.createLicense({
            license: { status: 'active', type: 'platinum' },
          });
          // @ts-ignore
          plugin.licenseState.updateInformation(platinumLicense);

          pluginSetup.registerType(casesConnectorType);

          const pluginStart = await plugin.start(coreStart, pluginsStart);

          // inMemoryConnectors holds both preconfigure and system connectors
          expect(pluginStart.inMemoryConnectors.length).toEqual(2);
          expect(pluginStart.inMemoryConnectors).toEqual([
            {
              id: 'preconfiguredServerLog',
              actionTypeId: '.server-log',
              name: 'preconfigured-server-log',
              config: {},
              secrets: {},
              isDeprecated: false,
              isPreconfigured: true,
              isSystemAction: false,
              isConnectorTypeDeprecated: false,
            },
            {
              id: 'system-connector-.cases',
              actionTypeId: '.cases',
              name: 'Cases',
              config: {},
              secrets: {},
              isDeprecated: false,
              isMissingSecrets: false,
              isPreconfigured: false,
              isSystemAction: true,
              isConnectorTypeDeprecated: false,
            },
          ]);
          expect(pluginStart.isActionExecutable('preconfiguredServerLog', '.cases')).toBe(true);
        });

        it('should throw if a system action type is set in preconfigured connectors', async () => {
          setup(
            getConfig({
              preconfigured: {
                preconfiguredServerLog: {
                  actionTypeId: 'test.system-action',
                  name: 'preconfigured-system-action',
                  config: {},
                  secrets: {},
                },
              },
            })
          );

          // coreMock.createSetup doesn't support Plugin generics

          const pluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);

          pluginSetup.registerType(
            getConnectorType({
              id: 'test.system-action',
              name: 'Test',
              minimumLicenseRequired: 'platinum',
              isSystemActionType: true,
            })
          );

          await expect(async () =>
            plugin.start(coreStart, pluginsStart)
          ).rejects.toThrowErrorMatchingInlineSnapshot(
            `"Setting system action types in preconfigured connectors are not allowed"`
          );
        });
      });

      describe('detectPreconfiguredConflicts', () => {
        it('should not modify inMemoryConnectors when there are no conflicts', async () => {
          setup(getConfig());

          const mockSearch = jest.fn().mockResolvedValue({
            hits: { hits: [] },
          });
          coreStart.savedObjects.createInternalRepository.mockReturnValue({
            search: mockSearch,
          } as any);

          const pluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);
          pluginSetup.registerType(serverLogConnectorType);

          const pluginStart = await plugin.start(coreStart, pluginsStart);

          await new Promise<void>((resolve) => setImmediate(resolve));

          expect(pluginStart.inMemoryConnectors).toHaveLength(1);
          expect(pluginStart.inMemoryConnectors[0].id).toBe('preconfiguredServerLog');
        });

        it('should remove conflicting preconfigured connector from inMemoryConnectors and log error', async () => {
          setup(getConfig());

          const mockSearch = jest.fn().mockResolvedValue({
            hits: { hits: [{ _id: 'action:preconfiguredServerLog', _source: { type: 'action' } }] },
          });
          coreStart.savedObjects.createInternalRepository.mockReturnValue({
            search: mockSearch,
          } as any);

          const pluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);
          pluginSetup.registerType(serverLogConnectorType);

          const pluginStart = plugin.start(coreStart, pluginsStart);

          await new Promise<void>((resolve) => setImmediate(resolve));

          expect(context.logger.get().error).toHaveBeenCalledWith(
            expect.stringContaining('preconfiguredServerLog')
          );
          const startResult = await pluginStart;
          expect(
            startResult.inMemoryConnectors.find((c) => c.id === 'preconfiguredServerLog')
          ).toBeUndefined();
        });

        it('should log debug when savedObjects search throws', async () => {
          setup(getConfig());

          const mockSearch = jest.fn().mockRejectedValue(new Error('SO error'));
          coreStart.savedObjects.createInternalRepository.mockReturnValue({
            search: mockSearch,
          } as any);

          const pluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);
          pluginSetup.registerType(serverLogConnectorType);

          plugin.start(coreStart, pluginsStart);

          await new Promise<void>((resolve) => setImmediate(resolve));

          expect(context.logger.get().debug).toHaveBeenCalledWith(
            'Failed to check for preconfigured connector conflicts: SO error'
          );
        });
      });

      describe('Dynamic connectors', () => {
        let pluginStart: PluginStartContract;
        let pluginSetup: PluginSetupContract;
        beforeEach(async () => {
          setup(getConfig());
          // coreMock.createSetup doesn't support Plugin generics

          pluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);
          pluginSetup.registerType(serverLogConnectorType);

          pluginStart = await plugin.start(coreStart, pluginsStart);

          expect(pluginStart.inMemoryConnectors.length).toEqual(1);
        });

        it('should allow adding a dynamic connector', () => {
          const newDynamicConnector: InMemoryConnector = {
            id: 'dynamic-connector-id',
            actionTypeId: '.inference',
            name: 'Inference Test',
            config: {},
            secrets: {},
            isPreconfigured: true,
            isDeprecated: false,
            isSystemAction: false,
            isConnectorTypeDeprecated: false,
          };
          expect(pluginStart.registerDynamicConnector(newDynamicConnector)).toEqual(true);

          expect(pluginStart.inMemoryConnectors.length).toEqual(2);
          expect(pluginStart.inMemoryConnectors[1]).toEqual({
            ...newDynamicConnector,
            isPreconfigured: true,
            isDynamic: true,
          });
        });
        it('should always add dynamic connector as isDynamic & isPreconfigured', () => {
          const newDynamicConnector: InMemoryConnector = {
            id: 'dynamic-connector-id',
            actionTypeId: '.inference',
            name: 'Inference Test',
            config: {},
            secrets: {},
            isPreconfigured: false,
            isDynamic: false,
            isDeprecated: false,
            isSystemAction: false,
            isConnectorTypeDeprecated: false,
          };
          expect(pluginStart.registerDynamicConnector(newDynamicConnector)).toEqual(true);

          expect(pluginStart.inMemoryConnectors.length).toEqual(2);
          expect(pluginStart.inMemoryConnectors[1].id).toBe(newDynamicConnector.id);
          expect(pluginStart.inMemoryConnectors[1].isPreconfigured).toBe(true);
          expect(pluginStart.inMemoryConnectors[1].isDynamic).toBe(true);
        });
        it('drops inbound events on a dynamic connector when inbound events are disabled', () => {
          const newDynamicConnector: InMemoryConnector = {
            id: 'dynamic-slack',
            actionTypeId: '.slack2',
            name: 'Slack',
            config: {},
            secrets: {},
            isPreconfigured: true,
            isDeprecated: false,
            isSystemAction: false,
            isConnectorTypeDeprecated: false,
            isInboundEventsEnabled: true,
          };
          expect(pluginStart.registerDynamicConnector(newDynamicConnector)).toEqual(true);

          expect(pluginStart.inMemoryConnectors[1]).not.toHaveProperty('isInboundEventsEnabled');
        });
        it('keeps inbound events on a dynamic connector when inbound events are enabled', async () => {
          setup(
            getConfig({
              inboundEvents: {
                enabled: true,
                maxBodyBytes: new ByteSizeValue(1024 * 1024),
                maxEmitted: 25,
                ...defaultInboundEventsLimitConfigs,
              },
              connectorSigningKeys: { enabled: false },
              catalog: { enabled: false, ...defaultCatalogConfigs },
            })
          );
          const enabledPluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);
          enabledPluginSetup.registerType(serverLogConnectorType);
          const enabledPluginStart = await plugin.start(coreStart, pluginsStart);
          const newDynamicConnector: InMemoryConnector = {
            id: 'dynamic-slack',
            actionTypeId: '.slack2',
            name: 'Slack',
            config: {},
            secrets: {},
            isPreconfigured: true,
            isDeprecated: false,
            isSystemAction: false,
            isConnectorTypeDeprecated: false,
            isInboundEventsEnabled: true,
          };

          expect(enabledPluginStart.registerDynamicConnector(newDynamicConnector)).toEqual(true);

          expect(enabledPluginStart.inMemoryConnectors[1].isInboundEventsEnabled).toBe(true);
        });
        it('should not allow adding a dynamic connector for an existing connector id', () => {
          const existingConnector = pluginStart.inMemoryConnectors[0];

          const newDynamicConnector: InMemoryConnector = {
            id: existingConnector.id,
            actionTypeId: '.inference',
            name: 'Inference',
            config: {},
            secrets: {},
            isPreconfigured: true,
            isDeprecated: false,
            isSystemAction: false,
            isConnectorTypeDeprecated: false,
          };
          expect(pluginStart.registerDynamicConnector(newDynamicConnector)).toEqual(false);

          expect(pluginStart.inMemoryConnectors.length).toEqual(1);
          expect(pluginStart.inMemoryConnectors[0]).toEqual(existingConnector);
        });

        it('should allow removing a previously registered dynamic connector', () => {
          const newDynamicConnector: InMemoryConnector = {
            id: 'dynamic-connector-id',
            actionTypeId: '.inference',
            name: 'Inference Test',
            config: {},
            secrets: {},
            isPreconfigured: true,
            isDeprecated: false,
            isSystemAction: false,
            isConnectorTypeDeprecated: false,
          };
          pluginStart.registerDynamicConnector(newDynamicConnector);
          expect(pluginStart.inMemoryConnectors.length).toEqual(2);

          expect(pluginStart.unregisterDynamicConnector(newDynamicConnector.id)).toEqual(true);
          expect(pluginStart.inMemoryConnectors.length).toEqual(1);
          expect(
            pluginStart.inMemoryConnectors.find((c) => c.id === newDynamicConnector.id)
          ).toBeUndefined();
        });

        it('should evict pooled clients when removing a dynamic connector', async () => {
          const newDynamicConnector: InMemoryConnector = {
            id: 'dynamic-connector-id',
            actionTypeId: '.inference',
            name: 'Inference Test',
            config: {},
            secrets: {},
            isPreconfigured: true,
            isDeprecated: false,
            isSystemAction: false,
            isConnectorTypeDeprecated: false,
          };
          pluginStart.registerDynamicConnector(newDynamicConnector);

          // A dynamic connector's ID can be re-registered with different config, and in-memory
          // connectors share one revision sentinel, so the lease key alone cannot invalidate a
          // stale client. Unregistering has to evict.
          const pool = pluginSetup.getClientLeasePool();
          const terminate = jest.fn().mockResolvedValue(undefined);
          await pool.lease(
            `${newDynamicConnector.id}:fake:shared:in-memory`,
            async () => ({}),
            terminate
          );

          pluginStart.unregisterDynamicConnector(newDynamicConnector.id);
          await new Promise(process.nextTick);

          expect(terminate).toHaveBeenCalledTimes(1);
        });

        it('should mutate the inMemoryConnectors array in place when removing a dynamic connector', () => {
          const newDynamicConnector: InMemoryConnector = {
            id: 'dynamic-connector-id',
            actionTypeId: '.inference',
            name: 'Inference Test',
            config: {},
            secrets: {},
            isPreconfigured: true,
            isDeprecated: false,
            isSystemAction: false,
            isConnectorTypeDeprecated: false,
          };
          pluginStart.registerDynamicConnector(newDynamicConnector);
          const liveReference = pluginStart.inMemoryConnectors;

          pluginStart.unregisterDynamicConnector(newDynamicConnector.id);

          expect(pluginStart.inMemoryConnectors).toBe(liveReference);
          expect(liveReference.length).toEqual(1);
        });

        it('should return false when removing a dynamic connector that does not exist', () => {
          expect(pluginStart.unregisterDynamicConnector('non-existent-id')).toEqual(false);
          expect(pluginStart.inMemoryConnectors.length).toEqual(1);
        });

        it('should not allow removing a non-dynamic preconfigured connector', () => {
          const existingConnector = pluginStart.inMemoryConnectors[0];
          expect(existingConnector.isDynamic).not.toEqual(true);

          expect(pluginStart.unregisterDynamicConnector(existingConnector.id)).toEqual(false);

          expect(pluginStart.inMemoryConnectors.length).toEqual(1);
          expect(pluginStart.inMemoryConnectors[0]).toEqual(existingConnector);
        });
      });
    });

    describe('isActionTypeEnabled()', () => {
      const actionType: ActionType = getConnectorType({
        minimumLicenseRequired: 'gold',
      });

      it('passes through the notifyUsage option when set to true', async () => {
        // coreMock.createSetup doesn't support Plugin generics

        const pluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);
        pluginSetup.registerType(actionType);
        const pluginStart = plugin.start(coreStart, pluginsStart);

        pluginStart.isActionTypeEnabled('my-connector-type', { notifyUsage: true });
        expect(pluginsStart.licensing.featureUsage.notifyUsage).toHaveBeenCalledWith(
          'Connector: My connector type'
        );
      });
    });

    describe('listTypes()', () => {
      it('passes through feature ID and sets exposeValidation to true', async () => {
        const actionTypeRegistryListMock = jest.spyOn(ActionTypeRegistry.prototype, 'list');
        const pluginSetup = await plugin.setup(coreSetup, pluginsSetup);
        pluginSetup.registerType(
          getConnectorType({
            id: '.server-log',
            name: 'Server log',
            validate: {
              config: { schema: z.object({}).strict() },
              secrets: { schema: z.object({}).strict() },
              params: {
                schema: z
                  .object({
                    text: z.string().min(1),
                  })
                  .strict(),
              },
            },
          })
        );
        const pluginStart = plugin.start(coreStart, pluginsStart);

        const result = pluginStart.listTypes('alerting');
        expect(result).toEqual([
          {
            id: '.server-log',
            name: 'Server log',
            enabled: true,
            enabledInConfig: true,
            enabledInLicense: true,
            minimumLicenseRequired: 'basic',
            supportedFeatureIds: ['alerting'],
            isSystemActionType: false,
            validate: { params: expect.any(Object) },
            isDeprecated: false,
            source: 'stack',
            isTestable: false,
          },
        ]);

        // check that validation works
        try {
          result[0].validate?.params.schema.parse({ text: '' });
        } catch (err) {
          expect(err.message).toMatchInlineSnapshot(`
            "[
              {
                \\"origin\\": \\"string\\",
                \\"code\\": \\"too_small\\",
                \\"minimum\\": 1,
                \\"inclusive\\": true,
                \\"path\\": [
                  \\"text\\"
                ],
                \\"message\\": \\"Too small: expected string to have >=1 characters\\"
              }
            ]"
          `);
        }

        expect(actionTypeRegistryListMock).toHaveBeenCalledWith({
          exposeValidation: true,
          featureId: 'alerting',
        });
      });
    });

    describe('isActionExecutable()', () => {
      const actionType: ActionType = getConnectorType({
        minimumLicenseRequired: 'gold',
      });

      it('passes through the notifyUsage option when set to true', async () => {
        // coreMock.createSetup doesn't support Plugin generics

        const pluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);
        pluginSetup.registerType(actionType);
        const pluginStart = plugin.start(coreStart, pluginsStart);

        pluginStart.isActionExecutable('123', 'my-connector-type', { notifyUsage: true });
        expect(pluginsStart.licensing.featureUsage.notifyUsage).toHaveBeenCalledWith(
          'Connector: My connector type'
        );
      });
    });

    describe('getActionsHealth()', () => {
      it('should return hasPermanentEncryptionKey false if canEncrypt of encryptedSavedObjects is false', async () => {
        // coreMock.createSetup doesn't support Plugin generics

        const pluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);
        expect(pluginSetup.getActionsHealth()).toEqual({ hasPermanentEncryptionKey: false });
      });
      it('should return hasPermanentEncryptionKey true if canEncrypt of encryptedSavedObjects is true', async () => {
        const pluginSetup = await plugin.setup(coreSetup, {
          ...pluginsSetup,
          encryptedSavedObjects: {
            ...pluginsSetup.encryptedSavedObjects,
            canEncrypt: true,
          },
        });
        expect(pluginSetup.getActionsHealth()).toEqual({ hasPermanentEncryptionKey: true });
      });
    });

    describe('isSystemActionConnector()', () => {
      it('should return true if the connector is a system connector', async () => {
        // coreMock.createSetup doesn't support Plugin generics

        const pluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);

        pluginSetup.registerType(casesConnectorType);

        const pluginStart = await plugin.start(coreStart, pluginsStart);
        expect(pluginStart.isSystemActionConnector('system-connector-.cases')).toBe(true);
      });

      it('should return false if the connector is not a system connector', async () => {
        // coreMock.createSetup doesn't support Plugin generics

        const pluginSetup = await plugin.setup(coreSetup as any, pluginsSetup);

        pluginSetup.registerType(casesConnectorType);

        const pluginStart = await plugin.start(coreStart, pluginsStart);
        expect(pluginStart.isSystemActionConnector('preconfiguredServerLog')).toBe(false);
      });
    });
  });
});
