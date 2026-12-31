/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { types } from 'util';
import {
  elasticsearchServiceMock,
  httpServerMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import type { ConnectorSpec } from '@kbn/connector-specs';
import { connectorsSpecs, TEST_CONNECTOR_SUB_ACTION } from '@kbn/connector-specs';
import { ACTION_TYPE_SOURCES } from '@kbn/actions-types';
import { z as z4 } from '@kbn/zod/v4';
import { ActionTypeRegistry, type ActionTypeRegistryOpts } from '../../action_type_registry';
import { validateConfig, validateParams, validateSecrets } from '../validate_with_schema';
import { createConnectorTypeFromSpec } from './create_connector_from_spec';
import * as createConnectorNetworkSettingsModule from './create_connector_network_settings';
import * as generateConfigSchemaModule from './generate_config_schema';
import * as generateParamsSchemaModule from './generate_params_schema';
import * as generateSecretsSchemaModule from './generate_secrets_schema';
import { WorkflowsConnectorFeatureId } from '../../../common';
import type { PluginSetupContract as ActionsPluginSetupContract } from '../../plugin';
import { actionsConfigMock } from '../../actions_config.mock';

describe('createConnectorTypeFromSpec', () => {
  const mockGetAxiosInstanceWithAuth = jest.fn();
  const mockActionsConfigUtils = actionsConfigMock.create();

  const mockActionsPlugin: ActionsPluginSetupContract = {
    getActionsConfigurationUtilities: () => mockActionsConfigUtils,
    getAxiosInstanceWithAuth: mockGetAxiosInstanceWithAuth,
    getCredential: jest.fn().mockReturnValue({ getAuthHeaders: jest.fn().mockResolvedValue({}) }),
    getClientLeasePool: jest.fn().mockReturnValue({ lease: jest.fn() }),
  } as unknown as ActionsPluginSetupContract;

  const createMockSpec = (overrides: Partial<ConnectorSpec> = {}): ConnectorSpec =>
    ({
      metadata: {
        id: 'test-connector',
        displayName: 'Test Connector',
        minimumLicense: 'basic',
        supportedFeatureIds: ['alerting'],
        ...overrides.metadata,
      },
      schema: overrides.schema || z4.object({}),
      auth: overrides.auth || {
        types: ['none'],
      },
      actions: overrides.actions || {
        testAction: {
          scope: 'read',
          input: z4.object({ test: z4.string() }),
          handler: jest.fn(),
        },
      },
      test: overrides.test ?? { handler: jest.fn(), enabled: false },
      ...overrides,
    }) as ConnectorSpec;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('shipped specs', () => {
    for (const spec of Object.values(connectorsSpecs)) {
      it(`builds validators for ${spec.metadata.id}`, () => {
        const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

        expect(() => connectorType.validate.config.schema).not.toThrow();
        expect(() => connectorType.validate.secrets.schema).not.toThrow();
        if (connectorType.validate.params) {
          expect(() => connectorType.validate.params?.schema).not.toThrow();
        }
      });
    }
  });

  it('uses _test as the reserved test subAction', () => {
    expect(TEST_CONNECTOR_SUB_ACTION).toBe('_test');
  });

  it('creates connector type with executor and params for non-workflows connectors', () => {
    const spec = createMockSpec({
      actions: {
        testAction: {
          scope: 'read',
          input: z4.object({ test: z4.string() }),
          handler: jest.fn(),
        },
      },
    });

    const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

    expect(connectorType.id).toBe('test-connector');
    expect(connectorType.name).toBe('Test Connector');
    expect(connectorType.executor).toBeDefined();
    expect(connectorType.validate.params).toBeDefined();
    expect(connectorType.source).toBe(ACTION_TYPE_SOURCES.spec);
    expect(connectorType.isExperimental).toBeUndefined();
  });

  it('keeps a reference to the source spec', () => {
    const spec = createMockSpec();
    const result = createConnectorTypeFromSpec(spec, mockActionsPlugin);

    expect(result.spec).toBe(spec);
  });

  it('builds the connector network from the actions configuration utilities', () => {
    const createConnectorNetworkSettingsSpy = jest.spyOn(
      createConnectorNetworkSettingsModule,
      'createConnectorNetworkSettings'
    );

    createConnectorTypeFromSpec(createMockSpec(), mockActionsPlugin);

    expect(createConnectorNetworkSettingsSpy).toHaveBeenCalledWith(mockActionsConfigUtils);
    createConnectorNetworkSettingsSpy.mockRestore();
  });

  it('sets isExperimental from metadata.isTechnicalPreview', () => {
    const spec = createMockSpec({
      metadata: {
        id: 'preview-connector',
        displayName: 'Preview',
        description: 'd',
        minimumLicense: 'basic',
        supportedFeatureIds: ['alerting'],
        isTechnicalPreview: true,
      },
    });
    const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);
    expect(connectorType.isExperimental).toBe(true);
  });

  it('sets sandboxSupportedAuthTypes from auth type defs with supportsSandbox', () => {
    const spec = createMockSpec({
      auth: {
        types: [
          'basic',
          { type: 'bearer', supportsSandbox: true, defaults: {} },
          { type: 'oauth_authorization_code', supportsSandbox: true, defaults: {} },
        ],
      },
    });
    const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);
    expect(connectorType.sandboxSupportedAuthTypes).toEqual(['bearer', 'oauth_authorization_code']);
  });

  it('derives getSandboxHosts from the spec fixed hosts and configured URL hosts', () => {
    const spec = createMockSpec({
      sandbox: { hosts: ['api.example.com'], hostsFromConfig: ['url'] },
    });
    const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);
    expect(
      connectorType.getSandboxHosts?.({ config: { url: 'https://cluster.example.com:9243' } })
    ).toEqual(['api.example.com', 'cluster.example.com']);
  });

  it('returns no sandbox hosts when the spec declares none', () => {
    const connectorType = createConnectorTypeFromSpec(createMockSpec(), mockActionsPlugin);
    expect(connectorType.getSandboxHosts?.({ config: {} })).toEqual([]);
  });

  it('registers the shipped External Elasticsearch spec as sandbox capable for both auth types', () => {
    const connectorType = createConnectorTypeFromSpec(
      connectorsSpecs.Elasticsearch,
      mockActionsPlugin
    );
    expect(connectorType.sandboxSupportedAuthTypes).toEqual(['api_key_header', 'basic']);
  });

  it('registers the shipped New Relic spec with no sandbox supported auth types', () => {
    const connectorType = createConnectorTypeFromSpec(connectorsSpecs.NewRelic, mockActionsPlugin);
    expect(connectorType.sandboxSupportedAuthTypes).toEqual([]);
  });

  it('registers the shipped Rootly spec with no sandbox supported auth types', () => {
    const connectorType = createConnectorTypeFromSpec(connectorsSpecs.Rootly, mockActionsPlugin);
    expect(connectorType.sandboxSupportedAuthTypes).toEqual([]);
  });

  it('sets description from metadata.description', () => {
    const spec = createMockSpec({
      metadata: {
        id: 'connector-with-description',
        displayName: 'Connector with description',
        description: 'Connector description',
        minimumLicense: 'basic',
        supportedFeatureIds: ['alerting'],
      },
    });
    const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);
    expect(connectorType.description).toBe('Connector description');
  });

  it('creates connector type with executor and params for workflows connectors with multiple feature IDs', () => {
    const spec = createMockSpec({
      metadata: {
        id: 'workflows-multi-feature-connector',
        description: 'foobar',
        displayName: 'Workflows Multi Feature Connector',
        minimumLicense: 'basic',
        supportedFeatureIds: [WorkflowsConnectorFeatureId, 'alerting'],
      },
      actions: {
        testAction: {
          scope: 'read',
          input: z4.object({ test: z4.string() }),
          handler: jest.fn(),
        },
      },
    });

    const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

    expect(connectorType.id).toBe('workflows-multi-feature-connector');
    expect(connectorType.executor).toBeDefined();
    expect(connectorType.validate.params).toBeDefined();
    expect(connectorType.source).toBe(ACTION_TYPE_SOURCES.spec);
  });

  it('throws when there are no actions, no events, and test is disabled', () => {
    const spec = createMockSpec({
      metadata: {
        id: 'empty-connector',
        description: 'foobar',
        displayName: 'Empty',
        minimumLicense: 'basic',
        supportedFeatureIds: [WorkflowsConnectorFeatureId],
      },
      actions: {},
      test: { handler: jest.fn(), enabled: false },
    });

    expect(() => createConnectorTypeFromSpec(spec, mockActionsPlugin)).toThrow(
      'No actions or events defined'
    );
  });

  it('registers a type with no executor when the spec is events-only', () => {
    const spec = createMockSpec({
      metadata: {
        id: 'inbound-only-connector',
        description: 'foobar',
        displayName: 'Inbound Only',
        minimumLicense: 'basic',
        supportedFeatureIds: [WorkflowsConnectorFeatureId],
      },
      actions: {},
      test: { handler: jest.fn(), enabled: false },
      events: {
        definitions: {
          received: {
            eventId: 'inboundOnly.received',
            title: 'Received',
            description: 'Inbound event',
            eventSchema: z4.object({ body: z4.unknown() }),
          },
        },
        handleEvents: async () => ({ type: 'emit' as const, events: [] }),
      },
    });

    const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

    expect(connectorType.executor).toBeUndefined();
    expect(connectorType.validate.params).toBeUndefined();
    expect(connectorType.isTestable).toBe(false);
  });

  it('always includes config and secrets validators', () => {
    const spec = createMockSpec({
      metadata: {
        id: 'workflows-connector',
        description: 'foobar',
        displayName: 'Workflows Connector',
        minimumLicense: 'basic',
        supportedFeatureIds: [WorkflowsConnectorFeatureId],
      },
    });

    const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

    expect(connectorType.validate.config).toBeDefined();
    expect(connectorType.validate.secrets).toBeDefined();
  });

  it('includes globalAuthHeaders when provided in spec', () => {
    const spec = createMockSpec({
      auth: {
        types: [],
        headers: {
          'X-Custom-Header': 'value',
        },
      },
    });

    const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

    expect(connectorType.globalAuthHeaders).toEqual({
      'X-Custom-Header': 'value',
    });
  });

  describe('params schema validation', () => {
    it('generates params schema correctly', () => {
      const spec = createMockSpec({
        actions: {
          action1: {
            scope: 'read',
            input: z4.object({ field1: z4.string() }),
            handler: jest.fn(),
          },
          action2: {
            scope: 'read',
            input: z4.object({ field2: z4.number() }),
            handler: jest.fn(),
          },
          action3: {
            scope: 'read',
            input: z4.object({ field3: z4.boolean() }),
            handler: jest.fn(),
          },
        },
      });

      const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

      expect(connectorType.validate.params).toBeDefined();

      // Validate action1 params
      const params1 = { subAction: 'action1', subActionParams: { field1: 'test' } };
      expect(() => connectorType.validate.params!.schema.parse(params1)).not.toThrow();
      expect(connectorType.validate.params!.schema.parse(params1)).toEqual(params1);

      // Validate action2 params
      const params2 = { subAction: 'action2', subActionParams: { field2: 123 } };
      expect(() => connectorType.validate.params!.schema.parse(params2)).not.toThrow();
      expect(connectorType.validate.params!.schema.parse(params2)).toEqual(params2);

      // Validate action3 params
      const params3 = { subAction: 'action3', subActionParams: { field3: true } };
      expect(() => connectorType.validate.params!.schema.parse(params3)).not.toThrow();
      expect(connectorType.validate.params!.schema.parse(params3)).toEqual(params3);
    });

    it('rejects invalid subAction', () => {
      const spec = createMockSpec({
        actions: {
          testAction: {
            scope: 'read',
            input: z4.object({ test: z4.string() }),
            handler: jest.fn(),
          },
        },
      });

      const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

      const invalidParams = { subAction: 'invalidAction', subActionParams: { test: 'value' } };
      expect(() => connectorType.validate.params!.schema.parse(invalidParams)).toThrow();
    });

    it('rejects params with missing subActionParams', () => {
      const spec = createMockSpec({
        actions: {
          testAction: {
            scope: 'read',
            input: z4.object({ test: z4.string() }),
            handler: jest.fn(),
          },
        },
      });

      const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

      const invalidParams = { subAction: 'testAction' };
      expect(() => connectorType.validate.params!.schema.parse(invalidParams)).toThrow();
    });

    it('rejects params with invalid subActionParams structure', () => {
      const spec = createMockSpec({
        actions: {
          testAction: {
            scope: 'read',
            input: z4.object({ test: z4.string() }),
            handler: jest.fn(),
          },
        },
      });

      const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

      const invalidParams = {
        subAction: 'testAction',
        subActionParams: { wrongField: 'value' },
      };
      expect(() => connectorType.validate.params!.schema.parse(invalidParams)).toThrow();
    });

    it('rejects params with extra fields due to strict mode', () => {
      const spec = createMockSpec({
        actions: {
          testAction: {
            scope: 'read',
            input: z4.object({ test: z4.string() }),
            handler: jest.fn(),
          },
        },
      });

      const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

      const invalidParams = {
        subAction: 'testAction',
        subActionParams: { test: 'value' },
        extraField: 'should not be allowed',
      };
      expect(() => connectorType.validate.params!.schema.parse(invalidParams)).toThrow();
    });

    it('handles complex nested input schemas', () => {
      const spec = createMockSpec({
        actions: {
          complexAction: {
            scope: 'read',
            input: z4.object({
              nested: z4.object({
                field1: z4.string(),
                field2: z4.array(z4.number()),
              }),
              optional: z4.string().optional(),
            }),
            handler: jest.fn(),
          },
        },
      });

      const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

      const validParams = {
        subAction: 'complexAction',
        subActionParams: {
          nested: {
            field1: 'test',
            field2: [1, 2, 3],
          },
          optional: 'value',
        },
      };
      expect(() => connectorType.validate.params!.schema.parse(validParams)).not.toThrow();
      expect(connectorType.validate.params!.schema.parse(validParams)).toEqual(validParams);
    });
  });

  describe('secrets schema validation', () => {
    it('reads webhook settings when the secrets validator is first used', () => {
      const spec = createMockSpec({
        auth: {
          types: [{ type: 'api_key_header', defaults: { headerField: 'Key' } }],
        },
      });

      const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

      expect(mockActionsConfigUtils.getWebhookSettings).not.toHaveBeenCalled();
      void connectorType.validate.secrets.schema;
      expect(mockActionsConfigUtils.getWebhookSettings).toHaveBeenCalled();
    });

    it('reads pfx settings from webhook configuration when secrets are materialized', () => {
      mockActionsConfigUtils.getWebhookSettings.mockReturnValue({
        ssl: { pfx: { enabled: true } },
      });

      const spec = createMockSpec({});

      const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

      expect(connectorType.validate.secrets).toBeDefined();
      expect(mockActionsConfigUtils.getWebhookSettings).not.toHaveBeenCalled();
      void connectorType.validate.secrets.schema;
      expect(mockActionsConfigUtils.getWebhookSettings).toHaveBeenCalled();
    });
  });

  describe('lazy registration validators', () => {
    const installEvictableWeakRef = () => {
      const RealWeakRef = globalThis.WeakRef;
      const refs: Array<{ evict: () => void }> = [];

      class EvictableWeakRef<T extends object> {
        private target: T | undefined;

        constructor(target: T) {
          this.target = target;
          refs.push(this);
        }

        deref(): T | undefined {
          return this.target;
        }

        evict(): void {
          this.target = undefined;
        }
      }

      (globalThis as { WeakRef: typeof WeakRef }).WeakRef =
        EvictableWeakRef as unknown as typeof WeakRef;

      return {
        evict: () => {
          for (const ref of refs) {
            ref.evict();
          }
        },
        restore: () => {
          (globalThis as { WeakRef: typeof WeakRef }).WeakRef = RealWeakRef;
        },
      };
    };

    it('keeps registry validators lazy and validates again after the generated graphs are released', () => {
      const configSpy = jest.spyOn(generateConfigSchemaModule, 'generateConfigSchema');
      const secretsSpy = jest.spyOn(generateSecretsSchemaModule, 'generateSecretsSchema');
      const paramsSpy = jest.spyOn(generateParamsSchemaModule, 'generateParamsSchema');
      const weakRefs = installEvictableWeakRef();

      try {
        const spec = createMockSpec();
        const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

        expect(types.isProxy(connectorType.validate.config)).toBe(true);
        expect(types.isProxy(connectorType.validate.secrets)).toBe(true);
        expect(types.isProxy(connectorType.validate.params)).toBe(true);
        expect(configSpy).not.toHaveBeenCalled();
        expect(secretsSpy).not.toHaveBeenCalled();
        expect(paramsSpy).not.toHaveBeenCalled();

        const registry = new ActionTypeRegistry({
          licensing: { featureUsage: { register: jest.fn() } },
          taskManager: { registerTaskDefinitions: jest.fn() },
          taskRunnerFactory: { create: jest.fn() },
          actionsConfigUtils: mockActionsConfigUtils,
          licenseState: {
            ensureLicenseForActionType() {},
            isLicenseValidForActionType: () => ({ isValid: true }),
          },
          inMemoryConnectors: [],
        } as unknown as ActionTypeRegistryOpts);

        registry.register(connectorType);

        const registered = registry.get(spec.metadata.id);
        const listed = registry.list({ exposeValidation: true });
        expect(registered.validate.config).toBe(connectorType.validate.config);
        expect(listed[0].validate?.params).toBe(connectorType.validate.params);
        expect(configSpy).not.toHaveBeenCalled();
        expect(secretsSpy).not.toHaveBeenCalled();
        expect(paramsSpy).not.toHaveBeenCalled();

        const services = { configurationUtilities: mockActionsConfigUtils };
        const params = { subAction: 'testAction', subActionParams: { test: 'hello' } };

        expect(listed[0].validate?.params.schema.parse(params)).toEqual(params);
        expect(validateConfig(registered, {}, services)).toEqual({});
        expect(validateSecrets(registered, { authType: 'none' }, services)).toEqual({
          authType: 'none',
        });
        expect(validateParams(registered, params, services)).toEqual(params);
        expect(() => validateParams(registered, { subAction: 'missing' }, services)).toThrow(
          /error validating action params/
        );
        expect(() => validateConfig(registered, { selectedActions: [] }, services)).toThrow(
          /selectedActions must include at least one action/
        );
        expect(configSpy).toHaveBeenCalledTimes(1);
        expect(secretsSpy).toHaveBeenCalledTimes(1);
        expect(paramsSpy).toHaveBeenCalledTimes(1);

        weakRefs.evict();

        expect(validateConfig(registered, {}, services)).toEqual({});
        expect(validateSecrets(registered, { authType: 'none' }, services)).toEqual({
          authType: 'none',
        });
        expect(validateParams(registered, params, services)).toEqual(params);
        expect(() => validateConfig(registered, { selectedActions: [] }, services)).toThrow(
          /selectedActions must include at least one action/
        );
        expect(configSpy).toHaveBeenCalledTimes(2);
        expect(secretsSpy).toHaveBeenCalledTimes(2);
        expect(paramsSpy).toHaveBeenCalledTimes(2);
      } finally {
        weakRefs.restore();
        configSpy.mockRestore();
        secretsSpy.mockRestore();
        paramsSpy.mockRestore();
      }
    });
  });

  describe('test support', () => {
    it('sets isTestable to true when spec defines an enabled test', () => {
      const testHandler = jest.fn();
      const spec = createMockSpec({
        test: { handler: testHandler, enabled: true },
      });

      const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

      expect(connectorType.isTestable).toBe(true);
    });

    it('accepts _test params when spec defines an enabled test', () => {
      const spec = createMockSpec({
        test: { handler: jest.fn(), enabled: true },
      });

      const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);
      const testParams = { subAction: TEST_CONNECTOR_SUB_ACTION, subActionParams: {} };

      expect(() => connectorType.validate.params!.schema.parse(testParams)).not.toThrow();
      expect(connectorType.validate.params!.schema.parse(testParams)).toEqual(testParams);
    });

    it('sets isTestable to false when spec has no test', () => {
      const connectorType = createConnectorTypeFromSpec(createMockSpec(), mockActionsPlugin);

      expect(connectorType.isTestable).toBe(false);
    });

    it('does not enable test support when test is present but enabled is falsy', async () => {
      const testHandler = jest.fn();
      const specWithOnlyDisabledTest = createMockSpec({
        actions: {},
        test: { handler: testHandler, enabled: false },
      });

      expect(() =>
        createConnectorTypeFromSpec(specWithOnlyDisabledTest, mockActionsPlugin)
      ).toThrow('No actions or events defined');

      const specWithActions = createMockSpec({
        test: { handler: testHandler, enabled: false },
      });
      const connectorType = createConnectorTypeFromSpec(specWithActions, mockActionsPlugin);

      expect(connectorType.isTestable).toBe(false);

      mockGetAxiosInstanceWithAuth.mockResolvedValue({ get: jest.fn() });

      await expect(
        connectorType.executor!({
          actionId: 'connector-id',
          config: {},
          secrets: {},
          params: { subAction: TEST_CONNECTOR_SUB_ACTION, subActionParams: {} },
          logger: {
            error: jest.fn(),
            debug: jest.fn(),
            warn: jest.fn(),
            info: jest.fn(),
          } as never,
          services: {} as never,
          configurationUtilities: mockActionsConfigUtils,
          connectorUsageCollector: {} as never,
        })
      ).rejects.toThrow('Unsupported subAction type _test');

      expect(testHandler).not.toHaveBeenCalled();
    });

    it('routes _test subAction to spec.test.handler', async () => {
      const testHandler = jest.fn().mockResolvedValue({ connected: true });
      const spec = createMockSpec({
        test: { handler: testHandler, enabled: true },
      });

      const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);
      mockGetAxiosInstanceWithAuth.mockResolvedValue({ get: jest.fn() });

      const result = await connectorType.executor!({
        actionId: 'connector-id',
        config: {},
        secrets: {},
        params: { subAction: TEST_CONNECTOR_SUB_ACTION, subActionParams: {} },
        logger: { error: jest.fn(), debug: jest.fn(), warn: jest.fn(), info: jest.fn() } as never,
        services: {} as never,
        configurationUtilities: mockActionsConfigUtils,
        connectorUsageCollector: {} as never,
      });

      expect(result).toEqual({
        status: 'ok',
        data: { connected: true },
        actionId: 'connector-id',
      });
      expect(testHandler).toHaveBeenCalled();
    });

    it('throws when spec.actions contains the reserved _test key', () => {
      const spec = createMockSpec({
        actions: {
          [TEST_CONNECTOR_SUB_ACTION]: {
            scope: 'read',
            input: z4.object({ test: z4.string() }),
            handler: jest.fn(),
          },
        },
        test: { handler: jest.fn(), enabled: true },
      });

      expect(() => createConnectorTypeFromSpec(spec, mockActionsPlugin)).toThrow(
        TEST_CONNECTOR_SUB_ACTION
      );
    });

    it('throws when the spec config schema defines the reserved outboundEnabled key', () => {
      const spec = createMockSpec({
        schema: z4.object({ outboundEnabled: z4.boolean().optional() }),
      });

      expect(() => createConnectorTypeFromSpec(spec, mockActionsPlugin)).toThrow(
        `Connector spec "${spec.metadata.id}" defines a reserved config key "outboundEnabled".`
      );
    });

    it('does not mutate spec.actions when augmenting with test handler', () => {
      const actions = {
        testAction: {
          scope: 'read' as const,
          input: z4.object({ test: z4.string() }),
          handler: jest.fn(),
        },
      };
      const spec = createMockSpec({
        actions,
        test: { handler: jest.fn(), enabled: true },
      });

      createConnectorTypeFromSpec(spec, mockActionsPlugin);

      expect(spec.actions).toBe(actions);
      expect(spec.actions).not.toHaveProperty(TEST_CONNECTOR_SUB_ACTION);
    });

    it('throws when test is enabled without outbound actions', () => {
      const spec = createMockSpec({
        actions: {},
        test: { handler: jest.fn(), enabled: true },
        events: {
          definitions: {
            received: {
              eventId: 'test.received',
              title: 'Received',
              description: 'Inbound event',
              eventSchema: z4.object({ body: z4.unknown() }),
            },
          },
          handleEvents: async () => ({ type: 'emit' as const, events: [] }),
        },
      });

      expect(() => createConnectorTypeFromSpec(spec, mockActionsPlugin)).toThrow(
        'Connector spec "test-connector" cannot enable test without outbound actions.'
      );
    });

    it('creates executor and params validator for spec with only test and empty actions', () => {
      const spec = createMockSpec({
        actions: {},
        test: { handler: jest.fn(), enabled: true },
      });

      const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

      expect(connectorType.executor).toBeDefined();
      expect(connectorType.validate.params).toBeDefined();
      expect(connectorType.isTestable).toBe(true);

      const testParams = { subAction: TEST_CONNECTOR_SUB_ACTION, subActionParams: {} };
      expect(() => connectorType.validate.params!.schema.parse(testParams)).not.toThrow();
    });
  });

  describe('config schema validation', () => {
    it('generates schema with authType when schema is provided and authType is provided in the config', () => {
      const schema = z4.object({
        url: z4.string(),
      });

      const spec = createMockSpec({
        schema,
      });

      const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

      expect(connectorType.validate.config).toBeDefined();

      const config = {
        url: 'https://example.com',
        authType: 'basic',
      };

      expect(() => connectorType.validate.config.schema.parse(config)).not.toThrow();
      expect(connectorType.validate.config.schema.parse(config)).toEqual(config);
    });

    it('generates schema with authType when schema is provided and authType is not provided in the config', () => {
      const schema = z4.object({
        url: z4.string(),
      });

      const spec = createMockSpec({
        schema,
      });

      const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

      expect(connectorType.validate.config).toBeDefined();

      const configWithoutAuthType = {
        url: 'https://example.com',
      };

      expect(() => connectorType.validate.config.schema.parse(configWithoutAuthType)).not.toThrow();
      expect(connectorType.validate.config.schema.parse(configWithoutAuthType)).toEqual(
        configWithoutAuthType
      );
    });

    it('generates schema with authType when schema is not provided', () => {
      const spec = createMockSpec();
      spec.schema = undefined;

      const connectorType = createConnectorTypeFromSpec(spec, mockActionsPlugin);

      expect(connectorType.validate.config).toBeDefined();

      const configWithAuthType = { authType: 'basic' };

      expect(() => connectorType.validate.config.schema.parse(configWithAuthType)).not.toThrow();
      expect(connectorType.validate.config.schema.parse(configWithAuthType)).toEqual(
        configWithAuthType
      );
    });
  });

  describe('connectors that run on Elastic Agent', () => {
    const runner = {
      ensureAuthorized: jest.fn(),
      syncConnector: jest.fn(),
      deleteConnector: jest.fn(),
      execute: jest.fn(),
    };
    const getAgentConnectorRunner = jest.fn();
    const request = httpServerMock.createKibanaRequest();
    const spec = createMockSpec({
      schema: z4.object({
        url: z4.string().meta({ validate: { allowedHosts: true } }),
      }) as ConnectorSpec['schema'],
    });
    const createType = () =>
      createConnectorTypeFromSpec(spec, { ...mockActionsPlugin, getAgentConnectorRunner });

    const direct = { url: 'https://api.example.com' };
    const onAgent = { ...direct, agentPolicyId: 'policy-1' };
    const base = {
      connectorId: 'connector-id',
      secrets: { authType: 'none' },
      logger: loggingSystemMock.createLogger(),
      request,
      services: { scopedClusterClient: elasticsearchServiceMock.createScopedClusterClient() },
    };
    const saved = (config: Record<string, unknown>) => ({
      config,
      secrets: { authType: 'bearer', token: 'old' },
      isMissingSecrets: false,
    });
    const forbidden = new Error('forbidden');

    beforeEach(() => {
      jest.resetAllMocks();
      getAgentConnectorRunner.mockReturnValue(runner);
    });

    it('syncs the integration once the user is authorized', async () => {
      await createType().preSaveHook!({ ...base, config: onAgent, isUpdate: false });

      expect(runner.ensureAuthorized).toHaveBeenCalledWith({ request });
      expect(runner.syncConnector).toHaveBeenCalledWith(
        expect.objectContaining({
          connectorId: 'connector-id',
          connectorTypeId: 'test-connector',
          agentPolicyId: 'policy-1',
          baseUrl: 'https://api.example.com',
        })
      );
    });

    it.each([
      ['create', { config: onAgent, isUpdate: false }],
      ['edit', { config: onAgent, isUpdate: true, previousConfig: onAgent }],
      ['move onto the agent', { config: onAgent, isUpdate: true, previousConfig: direct }],
      ['move off the agent', { config: direct, isUpdate: true, previousConfig: onAgent }],
      [
        'turn outbound actions off',
        {
          config: onAgent,
          isUpdate: true,
          previousConfig: onAgent,
          isOutboundActionsEnabled: false,
        },
      ],
    ])('does not let an unauthorized user %s', async (_, params) => {
      runner.ensureAuthorized.mockRejectedValue(forbidden);

      await expect(createType().preSaveHook!({ ...base, ...params })).rejects.toThrow(forbidden);
      expect(runner.syncConnector).not.toHaveBeenCalled();
      expect(runner.deleteConnector).not.toHaveBeenCalled();
    });

    it('does not let an unauthorized user delete the connector', async () => {
      runner.ensureAuthorized.mockRejectedValue(forbidden);

      await expect(createType().preDeleteHook!({ ...base, config: onAgent })).rejects.toThrow(
        forbidden
      );
      expect(runner.deleteConnector).not.toHaveBeenCalled();
    });

    it('does not involve Fleet for a connector that never ran on the agent', async () => {
      const type = createType();
      const update = { ...base, config: direct, isUpdate: true, previousConfig: direct };

      await type.preSaveHook!(update);
      await type.postSaveHook!({ ...update, wasSuccessful: true });
      await type.preDeleteHook!({ ...base, config: direct });

      expect(runner.ensureAuthorized).not.toHaveBeenCalled();
      expect(runner.syncConnector).not.toHaveBeenCalled();
      expect(runner.deleteConnector).not.toHaveBeenCalled();
    });

    describe('moving off the agent', () => {
      const moves = [
        ['agentPolicyId is removed', { config: direct }],
        [
          'outbound actions are turned off without secrets',
          {
            config: onAgent,
            secrets: undefined as unknown as Record<string, unknown>,
            isOutboundActionsEnabled: false,
          },
        ],
      ] as const;

      it.each(moves)('deletes the integration before the save when %s', async (_, params) => {
        await createType().preSaveHook!({
          ...base,
          isUpdate: true,
          previousConfig: onAgent,
          ...params,
        });

        expect(runner.syncConnector).not.toHaveBeenCalled();
        expect(runner.deleteConnector).toHaveBeenCalledWith({
          connectorId: 'connector-id',
          request,
        });
      });

      it('fails the save when the integration cannot be deleted', async () => {
        runner.deleteConnector.mockRejectedValue(new Error('Fleet is down'));

        await expect(
          createType().preSaveHook!({
            ...base,
            config: direct,
            isUpdate: true,
            previousConfig: onAgent,
            getSavedConnector: async () => saved(onAgent),
          })
        ).rejects.toThrow('Fleet is down');
      });
    });

    describe('deleting the connector', () => {
      it('deletes the integration first, and keeps the connector if that fails', async () => {
        const type = createType();
        runner.deleteConnector.mockRejectedValueOnce(new Error('Fleet is down'));

        await expect(type.preDeleteHook!({ ...base, config: onAgent })).rejects.toThrow(
          'Fleet is down'
        );
        await expect(type.preDeleteHook!({ ...base, config: onAgent })).resolves.toBeUndefined();
        expect(runner.deleteConnector).toHaveBeenCalledTimes(2);
      });
    });

    describe('failed saves', () => {
      const failedUpdate = {
        ...base,
        config: { ...onAgent, url: 'https://new.example.com' },
        secrets: { authType: 'bearer', token: 'new' },
        isUpdate: true,
        previousConfig: onAgent,
        wasSuccessful: false,
      };
      const expectRestored = (url: string, token: string) =>
        expect(runner.syncConnector).toHaveBeenLastCalledWith(
          expect.objectContaining({
            connectorId: 'connector-id',
            agentPolicyId: 'policy-1',
            baseUrl: url,
            secrets: { authType: 'bearer', token },
            isUpdate: true,
          })
        );

      it('restores the integration from the stored connector', async () => {
        await createType().postSaveHook!({
          ...failedUpdate,
          getSavedConnector: async () => saved(onAgent),
        });

        expect(runner.syncConnector).toHaveBeenCalledTimes(1);
        expectRestored('https://api.example.com', 'old');
      });

      it('retries, and reads the stored connector again each time', async () => {
        runner.syncConnector.mockRejectedValueOnce(new Error('version conflict'));
        const getSavedConnector = jest
          .fn()
          .mockResolvedValueOnce(saved(onAgent))
          .mockResolvedValueOnce(saved({ ...onAgent, url: 'https://other.example.com' }));

        await createType().postSaveHook!({ ...failedUpdate, getSavedConnector });

        expect(runner.syncConnector).toHaveBeenCalledTimes(2);
        expectRestored('https://other.example.com', 'old');
      });

      it('says how to fix the integration when it cannot be restored', async () => {
        runner.syncConnector.mockRejectedValue(new Error('Fleet is down'));

        await expect(
          createType().postSaveHook!({
            ...failedUpdate,
            getSavedConnector: async () => saved(onAgent),
          })
        ).rejects.toThrow('Save the connector again to fix it: Fleet is down');
      });

      it.each([
        ['does not run on the agent', saved(direct)],
        ['was deleted', undefined],
        ['has no secrets', { ...saved(onAgent), secrets: {}, isMissingSecrets: true }],
      ])('deletes the integration when the stored connector %s', async (_, stored) => {
        await createType().postSaveHook!({ ...failedUpdate, getSavedConnector: async () => stored });

        expect(runner.syncConnector).not.toHaveBeenCalled();
        expect(runner.deleteConnector).toHaveBeenCalledTimes(1);
      });

      it('restores the integration when Fleet fails during an update', async () => {
        runner.syncConnector.mockRejectedValueOnce(new Error('policy update failed'));

        await expect(
          createType().preSaveHook!({
            ...failedUpdate,
            getSavedConnector: async () => saved(onAgent),
          })
        ).rejects.toThrow('policy update failed');
        expect(runner.syncConnector).toHaveBeenCalledTimes(2);
        expectRestored('https://api.example.com', 'old');
      });

      it('deletes the integration of a failed create, with retries', async () => {
        runner.deleteConnector.mockRejectedValueOnce(new Error('Fleet is down'));

        await createType().postSaveHook!({
          ...base,
          config: onAgent,
          isUpdate: false,
          wasSuccessful: false,
        });

        expect(runner.deleteConnector).toHaveBeenCalledTimes(2);
        expect(runner.syncConnector).not.toHaveBeenCalled();
      });

      it('leaves the integration alone when Fleet rejects a create', async () => {
        runner.syncConnector.mockRejectedValue(new Error('already exists'));

        await expect(
          createType().preSaveHook!({ ...base, config: onAgent, isUpdate: false })
        ).rejects.toThrow('already exists');
        expect(runner.deleteConnector).not.toHaveBeenCalled();
      });

      it('changes nothing after a successful save', async () => {
        await createType().postSaveHook!({ ...failedUpdate, wasSuccessful: true });

        expect(runner.syncConnector).not.toHaveBeenCalled();
        expect(runner.deleteConnector).not.toHaveBeenCalled();
      });
    });
  });
});
