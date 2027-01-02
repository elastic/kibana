/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TaskCost } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import type { ConnectorSpec } from '@kbn/connector-specs';
import { z } from '@kbn/zod/v4';
import type { ActionTypeRegistryOpts } from './action_type_registry';
import { ActionTypeRegistry } from './action_type_registry';
import { ACTION_TYPE_SOURCES } from '@kbn/actions-types';
import type { ActionType } from './types';
import type { ILicenseState } from './lib';
import { ActionExecutionSourceType, ActionExecutor, TaskRunnerFactory } from './lib';
import { actionsConfigMock } from './actions_config.mock';
import { licenseStateMock } from './lib/license_state.mock';
import type { ActionsConfigurationUtilities } from './actions_config';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { inMemoryMetricsMock } from './monitoring/in_memory_metrics.mock';
import { ConnectorRateLimiter } from './lib/connector_rate_limiter';
import { getConnectorType } from './fixtures';
import { createMockInMemoryConnector } from './application/connector/mocks';
import { SpecVersionUnavailableError } from './lib/errors';

const mockTaskManager = taskManagerMock.createSetup();
const inMemoryMetrics = inMemoryMetricsMock.create();
let mockedLicenseState: jest.Mocked<ILicenseState>;
let mockedActionsConfig: jest.Mocked<ActionsConfigurationUtilities>;
let actionTypeRegistryParams: ActionTypeRegistryOpts;

const fooActionType: ActionType = getConnectorType({
  id: 'foo',
  name: 'Foo',
  executor: async (options: { actionId: string }) => {
    return { status: 'ok', actionId: options.actionId };
  },
});

describe('actionTypeRegistry', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockedLicenseState = licenseStateMock.create();
    mockedActionsConfig = actionsConfigMock.create();
    actionTypeRegistryParams = {
      licensing: licensingMock.createSetup(),
      taskManager: mockTaskManager,
      taskRunnerFactory: new TaskRunnerFactory(
        new ActionExecutor({
          isESOCanEncrypt: true,
          connectorRateLimiter: new ConnectorRateLimiter({
            config: { email: { limit: 100, lookbackWindow: '1m' } },
          }),
        }),
        inMemoryMetrics
      ),
      actionsConfigUtils: mockedActionsConfig,
      licenseState: mockedLicenseState,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          actionTypeId: 'foo',
          id: 'my-slack1',
          name: 'Slack #xyz',
          isPreconfigured: true,
        }),
        createMockInMemoryConnector({
          actionTypeId: 'test.system-action',
          id: 'system-connector-test.system-action',
          name: 'System action: test.system-action',
          isSystemAction: true,
        }),
      ],
    };
  });

  describe('register()', () => {
    test('able to register connector types', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.register<{}, {}, {}, void>(
        getConnectorType({
          minimumLicenseRequired: 'gold',
        })
      );
      expect(actionTypeRegistry.has('my-connector-type')).toEqual(true);
      expect(mockTaskManager.registerTaskDefinitions).toHaveBeenCalledTimes(1);
      expect(mockTaskManager.registerTaskDefinitions.mock.calls[0]).toEqual(
        expect.objectContaining([
          {
            'actions:my-connector-type': {
              createTaskRunner: expect.any(Function),
              maxAttempts: 3,
              cost: TaskCost.Tiny,
              taskTypeGroup: 'actions',
              title: 'My connector type',
            },
          },
        ])
      );
      expect(actionTypeRegistryParams.licensing.featureUsage.register).toHaveBeenCalledWith(
        'Connector: My connector type',
        'gold'
      );
    });

    test('shallow clones the given connector type', () => {
      const myType = getConnectorType();
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.register(myType);
      myType.name = 'Changed';
      expect(actionTypeRegistry.get('my-connector-type').name).toEqual('My connector type');
    });

    test('throws error if connector type already registered', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.register(getConnectorType());
      expect(() =>
        actionTypeRegistry.register(getConnectorType())
      ).toThrowErrorMatchingInlineSnapshot(
        `"Action type \\"my-connector-type\\" is already registered."`
      );
    });

    test('throws if empty supported feature ids provided', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      expect(() =>
        actionTypeRegistry.register(
          getConnectorType({
            supportedFeatureIds: [],
          })
        )
      ).toThrowErrorMatchingInlineSnapshot(
        `"At least one \\"supportedFeatureId\\" value must be supplied for connector type \\"my-connector-type\\"."`
      );
    });

    test('throws if invalid feature ids provided', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      expect(() =>
        actionTypeRegistry.register(
          getConnectorType({
            supportedFeatureIds: ['foo'],
          })
        )
      ).toThrowErrorMatchingInlineSnapshot(
        `"Invalid feature ids \\"foo\\" for connector type \\"my-connector-type\\"."`
      );
    });

    test('throws if a supported feature id exceeds the max length', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      expect(() =>
        actionTypeRegistry.register(
          getConnectorType({
            supportedFeatureIds: ['a'.repeat(101)],
          })
        )
      ).toThrowErrorMatchingInlineSnapshot(
        `"Feature IDs for connector type \\"my-connector-type\\" must not exceed 100 characters."`
      );
    });

    test('registers gold+ connector types to the licensing feature usage API', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.register(
        getConnectorType({
          minimumLicenseRequired: 'gold',
        })
      );
      expect(actionTypeRegistryParams.licensing.featureUsage.register).toHaveBeenCalledWith(
        'Connector: My connector type',
        'gold'
      );
    });

    test('registers nothing when the licensing feature usage API throws', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      jest
        .mocked(actionTypeRegistryParams.licensing.featureUsage.register)
        .mockImplementationOnce(() => {
          throw new Error('already registered with another license type');
        });
      expect(() =>
        actionTypeRegistry.register(getConnectorType({ minimumLicenseRequired: 'gold' }))
      ).toThrow('already registered with another license type');
      expect(actionTypeRegistry.has('my-connector-type')).toEqual(false);
      expect(mockTaskManager.registerTaskDefinitions).not.toHaveBeenCalled();
    });

    test(`doesn't register basic connector types to the licensing feature usage API`, () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.register(getConnectorType());
      expect(actionTypeRegistryParams.licensing.featureUsage.register).not.toHaveBeenCalled();
    });

    test('allows registering system connector', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);

      expect(() =>
        actionTypeRegistry.register(
          getConnectorType({
            isSystemActionType: true,
          })
        )
      ).not.toThrow();
    });

    test('throws if the kibana privileges are defined but the connector type is not a system connector type or sub-feature type', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);

      expect(() =>
        actionTypeRegistry.register(
          getConnectorType({
            isSystemActionType: false,
            getKibanaPrivileges: jest.fn(),
          })
        )
      ).toThrowErrorMatchingInlineSnapshot(
        `"Kibana privilege authorization is only supported for system actions and action types that are registered under a sub-feature"`
      );
    });
  });

  describe('register() - versioned specs', () => {
    test('stores a copy of the given specs', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.register(
        getConnectorType({
          id: 'catalog-type',
          spec: { legacySpec: 'v0' },
          specs: new Map([
            ['1.0', { spec: 'v1' }],
            ['2.0', { spec: 'v2' }],
          ]),
        })
      );

      expect(actionTypeRegistry.getSpec('catalog-type', '1.0')).toEqual({ spec: 'v1' });
      expect(actionTypeRegistry.getSpec('catalog-type', '2.0')).toEqual({ spec: 'v2' });
      expect(actionTypeRegistry.getSpec('catalog-type')).toEqual({ legacySpec: 'v0' });
    });

    test('throws if a spec version is already registered', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.register(
        getConnectorType({
          id: 'catalog-type',
          specs: new Map([['1.0', { spec: 'v1' }]]),
        })
      );

      expect(() =>
        actionTypeRegistry.register(
          getConnectorType({
            id: 'catalog-type',
            specs: new Map([['1.0', { spec: 'v1' }]]),
          })
        )
      ).toThrowErrorMatchingInlineSnapshot(
        `"Skipping catalog connector \\"catalog-type\\" version \\"1.0\\": type is already registered."`
      );
    });

    test('allows adding a new version to an already registered action type and does not re-register task definitions', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.register(
        getConnectorType({
          id: 'catalog-type',
          specs: new Map([['1.0', { spec: 'v1' }]]),
        })
      );
      expect(actionTypeRegistry.getSpec('catalog-type', '1.0')).toEqual({ spec: 'v1' });
      expect(actionTypeRegistry.getSpec('catalog-type', '2.0')).toBeUndefined();
      expect(mockTaskManager.registerTaskDefinitions).toHaveBeenCalledWith({
        'actions:catalog-type': {
          createTaskRunner: expect.any(Function),
          maxAttempts: 3,
          cost: TaskCost.Tiny,
          taskTypeGroup: 'actions',
          title: 'My connector type',
        },
      });

      actionTypeRegistry.register(
        getConnectorType({
          id: 'catalog-type',
          specs: new Map([['2.0', { spec: 'v2' }]]),
        })
      );
      expect(actionTypeRegistry.getSpec('catalog-type', '1.0')).toEqual({ spec: 'v1' });
      expect(actionTypeRegistry.getSpec('catalog-type', '2.0')).toEqual({ spec: 'v2' });
      expect(mockTaskManager.registerTaskDefinitions).toHaveBeenCalledTimes(1);
    });

    test('validates the given type before adding spec versions', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);

      expect(() =>
        actionTypeRegistry.register(
          getConnectorType({
            id: 'catalog-type',
            specs: new Map([['2.0', { spec: 'v2' }]]),
            supportedFeatureIds: ['foo'],
          })
        )
      ).toThrowErrorMatchingInlineSnapshot(
        `"Invalid feature ids \\"foo\\" for connector type \\"catalog-type\\"."`
      );
      expect(actionTypeRegistry.getSpec('catalog-type', '2.0')).toBeUndefined();
    });
  });

  describe('registerNewVersion() and versioned get()', () => {
    beforeEach(() => {
      mockedActionsConfig.isActionTypeEnabled.mockReturnValue(true);
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
    });

    const buildSpec = (id: string, version: string) =>
      ({
        metadata: {
          id,
          displayName: `v${version}`,
          description: `Spec ${version}`,
          minimumLicense: 'basic',
          supportedFeatureIds: [],
        },
        auth: null,
        schema: null,
        actions: {},
        test: { handler: async () => ({}), enabled: false },
      }) as unknown as ConnectorSpec;

    const buildSpecType = (
      id: string,
      version: string,
      overrides: Partial<ActionType> = {}
    ): ActionType =>
      getConnectorType({
        id,
        name: `Type ${version}`,
        spec: buildSpec(id, version),
        ...overrides,
      });

    test('returns exact version when requested and newest 1.y when omitted', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      const v10 = buildSpecType('catalog-type', '1.0', {
        globalAuthHeaders: { 'x-version': '1.0' },
      });
      const v12 = buildSpecType('catalog-type', '1.2', {
        globalAuthHeaders: { 'x-version': '1.2' },
      });
      const v20 = buildSpecType('catalog-type', '2.0', {
        globalAuthHeaders: { 'x-version': '2.0' },
      });

      actionTypeRegistry.registerNewVersion(v10, '1.0.0');
      actionTypeRegistry.registerNewVersion(v20, '2.0.0');
      actionTypeRegistry.registerNewVersion(v12, '1.2.0');

      expect(actionTypeRegistry.get('catalog-type', '1.0').globalAuthHeaders).toEqual({
        'x-version': '1.0',
      });
      expect(actionTypeRegistry.get('catalog-type', '1.2').globalAuthHeaders).toEqual({
        'x-version': '1.2',
      });
      expect(actionTypeRegistry.get('catalog-type', '2.0').globalAuthHeaders).toEqual({
        'x-version': '2.0',
      });
      // Omitting version resolves to newest loaded 1.y (not 2.0)
      expect(actionTypeRegistry.get('catalog-type').globalAuthHeaders).toEqual({
        'x-version': '1.2',
      });
      expect(mockTaskManager.registerTaskDefinitions).toHaveBeenCalledTimes(1);
    });

    test('stamps spec.metadata.specVersion on pinned and default lookups', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.0'), '1.0.0');
      actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.2'), '1.2.0');
      actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '2.0'), '2.0.0');

      expect(actionTypeRegistry.get('catalog-type', '1.0').spec?.metadata.specVersion).toBe(
        '1.0.0'
      );
      expect(actionTypeRegistry.get('catalog-type', '1.2').spec?.metadata.specVersion).toBe(
        '1.2.0'
      );
      expect(actionTypeRegistry.get('catalog-type', '2.0').spec?.metadata.specVersion).toBe(
        '2.0.0'
      );
      expect(actionTypeRegistry.get('catalog-type').spec?.metadata.specVersion).toBe('1.2.0');
      expect(
        actionTypeRegistry.get('catalog-type', undefined, { requireMajorOne: true }).spec?.metadata
          .specVersion
      ).toBe('1.2.0');
      expect(actionTypeRegistry.getSpec('catalog-type', '1.0')?.metadata.specVersion).toBe('1.0.0');
      expect(actionTypeRegistry.getSpec('catalog-type', '2.0')?.metadata.specVersion).toBe('2.0.0');
    });

    test('does not mutate the spec object passed to registerNewVersion', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      const actionType = buildSpecType('catalog-type', '1.0');
      actionTypeRegistry.registerNewVersion(actionType, '1.0.0');

      expect(actionType.spec?.metadata.specVersion).toBeUndefined();
    });

    test('a version added later is visible via get(), specs, and getSpec()', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.0'), '1.0.0');
      expect(actionTypeRegistry.getSpec('catalog-type', '1.1')).toBeUndefined();
      expect(actionTypeRegistry.getSpec('catalog-type')?.metadata.displayName).toBe('v1.0');

      actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.1'), '1.1.0');

      expect([...(actionTypeRegistry.get('catalog-type').specs?.keys() ?? [])]).toEqual([
        '1.0',
        '1.1',
      ]);
      expect(actionTypeRegistry.getSpec('catalog-type', '1.1')?.metadata.displayName).toBe('v1.1');
      expect(actionTypeRegistry.getSpec('catalog-type')?.metadata.displayName).toBe('v1.1');
      expect(mockTaskManager.registerTaskDefinitions).toHaveBeenCalledTimes(1);
    });

    test('throws not_loaded when requested version is missing or no 1.y is loaded', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '2.0'), '2.0.0');

      expect(() => actionTypeRegistry.get('catalog-type', '1.4')).toThrow(
        SpecVersionUnavailableError
      );
      try {
        actionTypeRegistry.get('catalog-type', '1.4');
      } catch (err) {
        expect(err).toMatchObject({
          reason: 'not_loaded',
          actionTypeId: 'catalog-type',
          specVersion: '1.4',
        });
      }

      // No 1.y loaded -> summary get() still returns the 2.0 entry (for create/update/spec routes)
      expect(actionTypeRegistry.get('catalog-type').specs?.has('2.0')).toBe(true);

      // With requireMajorOne (execution path), no 1.y fails closed rather than jumping to 2.0
      expect(() =>
        actionTypeRegistry.get('catalog-type', undefined, { requireMajorOne: true })
      ).toThrow(SpecVersionUnavailableError);
      try {
        actionTypeRegistry.get('catalog-type', undefined, { requireMajorOne: true });
      } catch (err) {
        expect(err).toMatchObject({
          reason: 'not_loaded',
          actionTypeId: 'catalog-type',
          specVersion: '1',
        });
      }

      // Summary-level checks (enabled, list, getSpec) still work for 2.0-only types
      expect(actionTypeRegistry.isActionTypeEnabled('catalog-type')).toBe(true);
      expect(actionTypeRegistry.getSpec('catalog-type', '2.0')?.metadata.displayName).toBe('v2.0');
    });

    test.each(['1', 'abc', '', '1.01'])(
      'throws invalid_version when requested pin %j is not exact major.minor',
      (badPin) => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
        actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.0'), '1.0.0');

        expect(() => actionTypeRegistry.get('catalog-type', badPin)).toThrow(
          SpecVersionUnavailableError
        );
        try {
          actionTypeRegistry.get('catalog-type', badPin);
        } catch (err) {
          expect(err).toMatchObject({
            reason: 'invalid_version',
            actionTypeId: 'catalog-type',
            specVersion: badPin,
          });
        }
      }
    );

    test('markUnbuildableVersion throws cannot_build and a built version wins over a mark', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.0'), '1.0.0');
      actionTypeRegistry.markUnbuildableVersion('catalog-type', '1.4.0');

      expect(() => actionTypeRegistry.get('catalog-type', '1.4')).toThrow(
        SpecVersionUnavailableError
      );
      try {
        actionTypeRegistry.get('catalog-type', '1.4');
      } catch (err) {
        expect(err).toMatchObject({
          reason: 'cannot_build',
          actionTypeId: 'catalog-type',
          specVersion: '1.4.0',
        });
      }

      // Registering the version later wins over the earlier mark
      actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.4'), '1.4.0');
      expect(actionTypeRegistry.get('catalog-type', '1.4').spec?.metadata.displayName).toBe('v1.4');
    });

    test('markUnbuildableVersion throws cannot_build even when no version of the type was built', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.markUnbuildableVersion('all-unbuildable', '1.4.0');

      expect(() => actionTypeRegistry.get('all-unbuildable', '1.4')).toThrow(
        SpecVersionUnavailableError
      );
      try {
        actionTypeRegistry.get('all-unbuildable', '1.4');
      } catch (err) {
        expect(err).toMatchObject({
          reason: 'cannot_build',
          actionTypeId: 'all-unbuildable',
          specVersion: '1.4.0',
        });
      }
    });

    describe('fail closed on the highest patch of a pin', () => {
      const unavailableReason = (fn: () => unknown) => {
        try {
          fn();
        } catch (err) {
          return err;
        }
        throw new Error('Expected the call to throw');
      };

      test('throws cannot_build naming the patch when the highest known patch is unbuildable', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
        actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.5'), '1.5.0');
        actionTypeRegistry.markUnbuildableVersion('catalog-type', '1.5.1');

        const error = unavailableReason(() => actionTypeRegistry.get('catalog-type', '1.5'));

        expect(error).toBeInstanceOf(SpecVersionUnavailableError);
        expect(error).toMatchObject({
          reason: 'cannot_build',
          actionTypeId: 'catalog-type',
          specVersion: '1.5.1',
        });
      });

      test('returns the built patch when it is higher than the unbuildable one', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
        actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.5'), '1.5.1');
        actionTypeRegistry.markUnbuildableVersion('catalog-type', '1.5.0');

        expect(actionTypeRegistry.get('catalog-type', '1.5').spec?.metadata.specVersion).toBe(
          '1.5.1'
        );
      });

      test('a built patch wins over a mark of the same patch', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
        actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.4'), '1.4.0');
        actionTypeRegistry.markUnbuildableVersion('catalog-type', '1.5.1');
        actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.5'), '1.5.1');

        expect(actionTypeRegistry.get('catalog-type', '1.5').spec?.metadata.specVersion).toBe(
          '1.5.1'
        );
      });

      test('a later higher built patch recovers the pin', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
        actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.5'), '1.5.0');
        actionTypeRegistry.markUnbuildableVersion('catalog-type', '1.5.1');
        expect(() => actionTypeRegistry.get('catalog-type', '1.5')).toThrow(
          SpecVersionUnavailableError
        );

        actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.5'), '1.5.2');

        expect(actionTypeRegistry.get('catalog-type', '1.5').spec?.metadata.specVersion).toBe(
          '1.5.2'
        );
      });

      test('uses the highest of several unbuildable patches in the error', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
        actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.5'), '1.5.0');
        actionTypeRegistry.markUnbuildableVersion('catalog-type', '1.5.9');
        actionTypeRegistry.markUnbuildableVersion('catalog-type', '1.5.10');
        actionTypeRegistry.markUnbuildableVersion('catalog-type', '1.5.2');

        expect(
          unavailableReason(() => actionTypeRegistry.get('catalog-type', '1.5'))
        ).toMatchObject({ reason: 'cannot_build', specVersion: '1.5.10' });
      });

      test('an unbuildable patch of another minor does not affect the pin', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
        actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.5'), '1.5.0');
        actionTypeRegistry.markUnbuildableVersion('catalog-type', '1.6.0');

        expect(actionTypeRegistry.get('catalog-type', '1.5').spec?.metadata.specVersion).toBe(
          '1.5.0'
        );
        expect(
          unavailableReason(() => actionTypeRegistry.get('catalog-type', '1.6'))
        ).toMatchObject({ reason: 'cannot_build', specVersion: '1.6.0' });
      });

      test('throws cannot_build when no patch of the pin is built and the type has no other version', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
        actionTypeRegistry.markUnbuildableVersion('all-unbuildable', '1.5.0');

        expect(
          unavailableReason(() => actionTypeRegistry.get('all-unbuildable', '1.5'))
        ).toMatchObject({
          reason: 'cannot_build',
          actionTypeId: 'all-unbuildable',
          specVersion: '1.5.0',
        });
      });

      test('throws not_loaded with the pin when nothing is known for it', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
        actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.6'), '1.6.0');

        expect(
          unavailableReason(() => actionTypeRegistry.get('catalog-type', '1.5'))
        ).toMatchObject({ reason: 'not_loaded', actionTypeId: 'catalog-type', specVersion: '1.5' });
      });

      test('treats a 3-part pin as invalid_version', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
        actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.5'), '1.5.0');

        expect(
          unavailableReason(() => actionTypeRegistry.get('catalog-type', '1.5.0'))
        ).toMatchObject({
          reason: 'invalid_version',
          actionTypeId: 'catalog-type',
          specVersion: '1.5.0',
        });
      });

      test('the unpinned execution path applies the same rule to the newest loaded 1.y', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
        actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.5'), '1.5.0');
        actionTypeRegistry.markUnbuildableVersion('catalog-type', '1.5.1');

        expect(
          unavailableReason(() =>
            actionTypeRegistry.get('catalog-type', undefined, { requireMajorOne: true })
          )
        ).toMatchObject({ reason: 'cannot_build', specVersion: '1.5.1' });
      });
    });

    test('picks the highest version for the summary entry regardless of registration order when no 1.y exists', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.registerNewVersion(
        buildSpecType('catalog-v2', '2.1', { globalAuthHeaders: { 'x-version': '2.1' } }),
        '2.1.0'
      );
      actionTypeRegistry.registerNewVersion(
        buildSpecType('catalog-v2', '2.0', { globalAuthHeaders: { 'x-version': '2.0' } }),
        '2.0.0'
      );

      expect(actionTypeRegistry.get('catalog-v2').globalAuthHeaders).toEqual({
        'x-version': '2.1',
      });
    });

    test('ignores duplicate version and keeps initial metadata fixed', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.registerNewVersion(
        buildSpecType('catalog-type', '1.0', { name: 'Initial Name' }),
        '1.0.0'
      );
      actionTypeRegistry.registerNewVersion(
        buildSpecType('catalog-type', '1.0', { name: 'Duplicate Name' }),
        '1.0.0'
      );
      actionTypeRegistry.registerNewVersion(
        buildSpecType('catalog-type', '1.1', { name: 'Newer Name' }),
        '1.1.0'
      );

      expect(actionTypeRegistry.list().find((t) => t.id === 'catalog-type')?.name).toBe(
        'Initial Name'
      );
      expect(actionTypeRegistry.get('catalog-type', '1.0').name).toBe('Initial Name');
    });

    test('rejects invalid version format, missing spec, or mixed executability', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);

      expect(() =>
        actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.0'), '1.1')
      ).toThrow(/major\.minor\.patch/);
      expect(() =>
        actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.0'), '0.3.0')
      ).toThrow(/major\.minor\.patch/);
      expect(() =>
        actionTypeRegistry.registerNewVersion(
          buildSpecType('catalog-type', '1.0', { spec: undefined }),
          '1.0.0'
        )
      ).toThrow(/no spec/);

      actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.0'), '1.0.0');
      const eventsOnly = buildSpecType('catalog-type', '1.1', {
        executor: undefined,
        validate: {
          config: { schema: z.object({}) },
          secrets: { schema: z.object({}) },
        },
      });
      expect(() => actionTypeRegistry.registerNewVersion(eventsOnly, '1.1.0')).toThrow(
        /must match the other versions/
      );
      expect(actionTypeRegistry.getSpec('catalog-type', '1.1')).toBeUndefined();

      const differentLicense = buildSpecType('catalog-type', '1.2', {
        minimumLicenseRequired: 'enterprise',
      });
      expect(() => actionTypeRegistry.registerNewVersion(differentLicense, '1.2.0')).toThrow(
        /requires "enterprise" license, which does not match the registered "basic" license/
      );
      expect(actionTypeRegistry.getSpec('catalog-type', '1.2')).toBeUndefined();
    });

    test('prevents mixing plain register() and registerNewVersion() on the same id', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.registerNewVersion(buildSpecType('versioned-id', '1.0'), '1.0.0');

      expect(() =>
        actionTypeRegistry.register(
          getConnectorType({
            id: 'versioned-id',
            specs: new Map([['2.0', { spec: 'v2' }]]),
          })
        )
      ).toThrowErrorMatchingInlineSnapshot(
        `"Action type \\"versioned-id\\" is already registered."`
      );

      actionTypeRegistry.register(
        getConnectorType({
          id: 'plain-id',
          specs: new Map([['1.0', { spec: 'v1' }]]),
        })
      );

      expect(() =>
        actionTypeRegistry.registerNewVersion(buildSpecType('plain-id', '2.0'), '2.0.0')
      ).toThrowErrorMatchingInlineSnapshot(`"Action type \\"plain-id\\" is already registered."`);
      expect(actionTypeRegistry.getSpec('plain-id', '1.0')).toEqual({ spec: 'v1' });
    });

    test('keys entries by pin, stamps the definition version, and keeps the highest patch', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.registerNewVersion(
        buildSpecType('catalog-type', '1.5', { name: 'Patch 0' }),
        '1.5.0'
      );
      actionTypeRegistry.registerNewVersion(
        buildSpecType('catalog-type', '1.5', { name: 'Patch 2' }),
        '1.5.2'
      );
      // A lower and an equal patch are no-ops.
      actionTypeRegistry.registerNewVersion(
        buildSpecType('catalog-type', '1.5', { name: 'Patch 1' }),
        '1.5.1'
      );
      actionTypeRegistry.registerNewVersion(
        buildSpecType('catalog-type', '1.5', { name: 'Patch 2 again' }),
        '1.5.2'
      );

      expect([...(actionTypeRegistry.get('catalog-type').specs?.keys() ?? [])]).toEqual(['1.5']);
      expect(actionTypeRegistry.get('catalog-type', '1.5').name).toBe('Patch 2');
      expect(actionTypeRegistry.get('catalog-type', '1.5').spec?.metadata.specVersion).toBe(
        '1.5.2'
      );
      expect(actionTypeRegistry.getSpec('catalog-type', '1.5')?.metadata.specVersion).toBe('1.5.2');
      expect(actionTypeRegistry.get('catalog-type').spec?.metadata.specVersion).toBe('1.5.2');
      expect(mockTaskManager.registerTaskDefinitions).toHaveBeenCalledTimes(1);
    });

    test('a higher patch replaces the pin entry without touching other pins', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.5'), '1.5.0');
      actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.6'), '1.6.0');
      actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.5'), '1.5.1');

      expect(actionTypeRegistry.get('catalog-type', '1.5').spec?.metadata.specVersion).toBe(
        '1.5.1'
      );
      expect(actionTypeRegistry.get('catalog-type', '1.6').spec?.metadata.specVersion).toBe(
        '1.6.0'
      );
      expect(actionTypeRegistry.get('catalog-type').spec?.metadata.specVersion).toBe('1.6.0');
    });

    test('executor and license rules apply across patches of the same pin', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.5'), '1.5.0');

      expect(() =>
        actionTypeRegistry.registerNewVersion(
          buildSpecType('catalog-type', '1.5', { executor: undefined }),
          '1.5.1'
        )
      ).toThrow(/must match the other versions/);
      expect(() =>
        actionTypeRegistry.registerNewVersion(
          buildSpecType('catalog-type', '1.5', { minimumLicenseRequired: 'enterprise' }),
          '1.5.1'
        )
      ).toThrow(/does not match the registered "basic" license/);
      expect(actionTypeRegistry.get('catalog-type', '1.5').spec?.metadata.specVersion).toBe(
        '1.5.0'
      );
    });

    describe('isVersioned() and hasVersion()', () => {
      test('both return false for an unregistered id', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);

        expect(actionTypeRegistry.isVersioned('missing')).toBe(false);
        expect(actionTypeRegistry.hasVersion('missing', '1.0.0')).toBe(false);
      });

      test('both return false for a plain register() type, with or without specs', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
        actionTypeRegistry.register(getConnectorType({ id: 'plain-id' }));
        actionTypeRegistry.register(
          getConnectorType({
            id: 'plain-with-specs',
            specs: new Map([['1.0', { spec: 'v1' } as unknown as ConnectorSpec]]),
          })
        );

        expect(actionTypeRegistry.has('plain-id')).toBe(true);
        expect(actionTypeRegistry.isVersioned('plain-id')).toBe(false);
        expect(actionTypeRegistry.hasVersion('plain-id', '1.0.0')).toBe(false);
        expect(actionTypeRegistry.isVersioned('plain-with-specs')).toBe(false);
        expect(actionTypeRegistry.hasVersion('plain-with-specs', '1.0.0')).toBe(false);
      });

      test('reports each loaded version of a versioned type', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
        actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.0'), '1.0.0');
        actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '2.0'), '2.0.0');

        expect(actionTypeRegistry.isVersioned('catalog-type')).toBe(true);
        expect(actionTypeRegistry.hasVersion('catalog-type', '1.0.0')).toBe(true);
        expect(actionTypeRegistry.hasVersion('catalog-type', '2.0.0')).toBe(true);
        expect(actionTypeRegistry.hasVersion('catalog-type', '1.1.0')).toBe(false);
      });

      test('hasVersion is true for the loaded patch and any lower patch of its pin only', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
        actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.5'), '1.5.1');

        expect(actionTypeRegistry.hasVersion('catalog-type', '1.5.0')).toBe(true);
        expect(actionTypeRegistry.hasVersion('catalog-type', '1.5.1')).toBe(true);
        expect(actionTypeRegistry.hasVersion('catalog-type', '1.5.2')).toBe(false);
        expect(actionTypeRegistry.hasVersion('catalog-type', '1.6.0')).toBe(false);
        expect(actionTypeRegistry.hasVersion('catalog-type', '1.5')).toBe(false);
      });

      test('an unbuildable mark does not count as versioned or loaded', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
        actionTypeRegistry.markUnbuildableVersion('marked-only', '1.0.0');

        expect(actionTypeRegistry.isVersioned('marked-only')).toBe(false);
        expect(actionTypeRegistry.hasVersion('marked-only', '1.0.0')).toBe(false);

        actionTypeRegistry.registerNewVersion(buildSpecType('catalog-type', '1.0'), '1.0.0');
        actionTypeRegistry.markUnbuildableVersion('catalog-type', '1.1.0');

        expect(actionTypeRegistry.isVersioned('catalog-type')).toBe(true);
        expect(actionTypeRegistry.hasVersion('catalog-type', '1.0.0')).toBe(true);
        expect(actionTypeRegistry.hasVersion('catalog-type', '1.1.0')).toBe(false);
      });
    });
  });

  describe('get()', () => {
    test('returns connector type', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.register(getConnectorType());
      const { validate, ...rest } = actionTypeRegistry.get('my-connector-type');
      expect(validate).toBeDefined();
      expect(rest).toMatchInlineSnapshot(`
        Object {
          "executor": [Function],
          "id": "my-connector-type",
          "minimumLicenseRequired": "basic",
          "name": "My connector type",
          "supportedFeatureIds": Array [
            "alerting",
          ],
        }
      `);
    });

    test(`throws an error when connector type doesn't exist`, () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      expect(() => actionTypeRegistry.get('my-connector-type')).toThrowErrorMatchingInlineSnapshot(
        `"Action type \\"my-connector-type\\" is not registered."`
      );
    });
  });

  describe('list()', () => {
    test('returns list of connector types', () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.register(getConnectorType());
      const actionTypes = actionTypeRegistry.list();
      expect(actionTypes).toEqual([
        {
          id: 'my-connector-type',
          name: 'My connector type',
          enabled: true,
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'basic',
          supportedFeatureIds: ['alerting'],
          isSystemActionType: false,
          isDeprecated: false,
          source: 'stack',
          isTestable: false,
        },
      ]);
      expect(mockedActionsConfig.isActionTypeEnabled).toHaveBeenCalled();
      expect(mockedLicenseState.isLicenseValidForActionType).toHaveBeenCalled();
    });

    test('returns list of connector types with parameter schema', () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
      const connectorTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      connectorTypeRegistry.register(
        getConnectorType({
          validate: {
            config: { schema: z.object({}) },
            secrets: { schema: z.object({}) },
            params: {
              schema: z.object({
                text: z.string().min(1),
              }),
            },
          },
        })
      );
      connectorTypeRegistry.register(
        getConnectorType({
          id: 'my-connector-type-with-subaction',
          name: 'My connector type with subaction',
          validate: {
            config: { schema: z.object({}) },
            secrets: { schema: z.object({}) },
            params: {
              schema: z.union([
                z.object({
                  subAction: z.literal('subaction1'),
                  subActionParams: z.object({ value: z.number().min(5) }),
                }),
                z.object({
                  subAction: z.literal('subaction2'),
                  subActionParams: z.object({ message: z.string().min(5) }),
                }),
              ]),
            },
          },
        })
      );
      const connectorTypes = connectorTypeRegistry.list({ exposeValidation: true });
      expect(connectorTypes).toEqual([
        {
          id: 'my-connector-type',
          name: 'My connector type',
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
        {
          id: 'my-connector-type-with-subaction',
          name: 'My connector type with subaction',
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
        connectorTypes[0].validate?.params.schema.parse({ text: '' });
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
      try {
        connectorTypes[0].validate?.params.schema.parse({ another_field: 'test_message' });
      } catch (err) {
        expect(err.message).toMatchInlineSnapshot(`
          "[
            {
              \\"expected\\": \\"string\\",
              \\"code\\": \\"invalid_type\\",
              \\"path\\": [
                \\"text\\"
              ],
              \\"message\\": \\"Invalid input: expected string, received undefined\\"
            }
          ]"
        `);
      }
      try {
        connectorTypes[1].validate?.params.schema.parse({
          subAction: 'subaction1',
          subActionParams: { value: 3 },
        });
      } catch (err) {
        expect(err.message).toMatchInlineSnapshot(`
          "[
            {
              \\"origin\\": \\"number\\",
              \\"code\\": \\"too_small\\",
              \\"minimum\\": 5,
              \\"inclusive\\": true,
              \\"path\\": [
                \\"subActionParams\\",
                \\"value\\"
              ],
              \\"message\\": \\"Too small: expected number to be >=5\\"
            }
          ]"
        `);
      }
      try {
        connectorTypes[1].validate?.params.schema.parse({
          subAction: 'subaction4',
          subActionParams: { value: 10 },
        });
      } catch (err) {
        expect(err.message).toMatchInlineSnapshot(`
          "[
            {
              \\"code\\": \\"invalid_union\\",
              \\"errors\\": [
                [
                  {
                    \\"code\\": \\"invalid_value\\",
                    \\"values\\": [
                      \\"subaction1\\"
                    ],
                    \\"path\\": [
                      \\"subAction\\"
                    ],
                    \\"message\\": \\"Invalid input: expected \\\\\\"subaction1\\\\\\"\\"
                  }
                ],
                [
                  {
                    \\"code\\": \\"invalid_value\\",
                    \\"values\\": [
                      \\"subaction2\\"
                    ],
                    \\"path\\": [
                      \\"subAction\\"
                    ],
                    \\"message\\": \\"Invalid input: expected \\\\\\"subaction2\\\\\\"\\"
                  },
                  {
                    \\"expected\\": \\"string\\",
                    \\"code\\": \\"invalid_type\\",
                    \\"path\\": [
                      \\"subActionParams\\",
                      \\"message\\"
                    ],
                    \\"message\\": \\"Invalid input: expected string, received undefined\\"
                  }
                ]
              ],
              \\"path\\": [],
              \\"message\\": \\"Invalid input\\"
            }
          ]"
        `);
      }
      expect(mockedActionsConfig.isActionTypeEnabled).toHaveBeenCalled();
      expect(mockedLicenseState.isLicenseValidForActionType).toHaveBeenCalled();
    });

    test('returns only sandbox-capable connector types when asked', () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.register(getConnectorType());
      actionTypeRegistry.register(
        getConnectorType({ id: 'spec-type', sandboxSupportedAuthTypes: ['bearer'] })
      );
      actionTypeRegistry.register(
        getConnectorType({ id: 'hook-type', isSandboxCapable: () => true })
      );

      expect(actionTypeRegistry.list({ sandboxCapableOnly: true }).map(({ id }) => id)).toEqual([
        'spec-type',
        'hook-type',
      ]);
      expect(actionTypeRegistry.list().map(({ id }) => id)).toEqual([
        'my-connector-type',
        'spec-type',
        'hook-type',
      ]);
    });

    test('returns list of connector types filtered by feature id if provided', () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.register(getConnectorType());
      actionTypeRegistry.register(
        getConnectorType({
          id: 'another-connector-type',
          supportedFeatureIds: ['cases'],
        })
      );
      const connectorTypes = actionTypeRegistry.list({ featureId: 'alerting' });
      expect(connectorTypes).toEqual([
        {
          id: 'my-connector-type',
          name: 'My connector type',
          enabled: true,
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'basic',
          supportedFeatureIds: ['alerting'],
          isSystemActionType: false,
          isDeprecated: false,
          source: 'stack',
          isTestable: false,
        },
      ]);
      expect(mockedActionsConfig.isActionTypeEnabled).toHaveBeenCalled();
      expect(mockedLicenseState.isLicenseValidForActionType).toHaveBeenCalled();
    });

    test('sets the isSystemActionType correctly for system connector', () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);

      actionTypeRegistry.register(
        getConnectorType({
          id: 'test.system-action',
          name: 'Cases',
          minimumLicenseRequired: 'platinum',
          isSystemActionType: true,
        })
      );

      const connectorTypes = actionTypeRegistry.list();

      expect(connectorTypes).toEqual([
        {
          id: 'test.system-action',
          name: 'Cases',
          enabled: true,
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'platinum',
          supportedFeatureIds: ['alerting'],
          isSystemActionType: true,
          isDeprecated: false,
          source: 'stack',
          isTestable: false,
        },
      ]);
    });

    test('sets the subFeature correctly for sub-feature type connectors', () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);

      actionTypeRegistry.register(
        getConnectorType({
          id: 'test.sub-feature-connector',
          name: 'Test',
          minimumLicenseRequired: 'platinum',
          supportedFeatureIds: ['siem'],
          getKibanaPrivileges: () => ['test/create-sub-feature'],
          subFeature: 'endpointSecurity',
        })
      );

      const connectorTypes = actionTypeRegistry.list();

      expect(connectorTypes).toEqual([
        {
          enabled: true,
          enabledInConfig: true,
          enabledInLicense: true,
          id: 'test.sub-feature-connector',
          isSystemActionType: false,
          minimumLicenseRequired: 'platinum',
          name: 'Test',
          subFeature: 'endpointSecurity',
          supportedFeatureIds: ['siem'],
          isDeprecated: false,
          source: 'stack',
          isTestable: false,
        },
      ]);
    });
  });

  describe('has()', () => {
    test('returns false for unregistered connector types', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      expect(actionTypeRegistry.has('my-connector-type')).toEqual(false);
    });

    test('returns true after registering an connector type', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.register(getConnectorType());
      expect(actionTypeRegistry.has('my-connector-type'));
    });
  });

  describe('isActionTypeEnabled', () => {
    let actionTypeRegistry: ActionTypeRegistry;

    const systemActionType: ActionType = {
      ...fooActionType,
      id: 'system-connector-type',
      name: 'System connector type',
      isSystemActionType: true,
    };

    beforeEach(() => {
      actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.register(fooActionType);
      actionTypeRegistry.register(systemActionType);
    });

    test('should call isActionTypeEnabled of the actions config', async () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
      actionTypeRegistry.isActionTypeEnabled('foo');
      expect(mockedActionsConfig.isActionTypeEnabled).toHaveBeenCalledWith('foo');
    });

    test('should call isActionExecutable of the actions config', async () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
      actionTypeRegistry.isActionExecutable('my-slack1', 'foo');
      expect(mockedActionsConfig.isActionTypeEnabled).toHaveBeenCalledWith('foo');
    });

    test('should return true when isActionTypeEnabled is false and isLicenseValidForActionType is true and it has preconfigured connectors', async () => {
      mockedActionsConfig.isActionTypeEnabled.mockReturnValue(false);
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });

      expect(actionTypeRegistry.isActionExecutable('my-slack1', 'foo')).toEqual(true);
    });

    test('should return true when isActionTypeEnabled is false and isLicenseValidForActionType is true and it has system connectors', async () => {
      mockedActionsConfig.isActionTypeEnabled.mockReturnValue(false);
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });

      expect(
        actionTypeRegistry.isActionExecutable(
          'system-connector-test.system-action',
          'system-connector-type'
        )
      ).toEqual(true);
    });

    test('should call isLicenseValidForActionType of the license state with notifyUsage false by default', async () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
      actionTypeRegistry.isActionTypeEnabled('foo');
      expect(mockedLicenseState.isLicenseValidForActionType).toHaveBeenCalledWith(fooActionType, {
        notifyUsage: false,
      });
    });

    test('should call isLicenseValidForActionType of the license state with notifyUsage true when specified', async () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
      actionTypeRegistry.isActionTypeEnabled('foo', { notifyUsage: true });
      expect(mockedLicenseState.isLicenseValidForActionType).toHaveBeenCalledWith(fooActionType, {
        notifyUsage: true,
      });
    });

    test('should return false when isActionTypeEnabled is false and isLicenseValidForActionType is true', async () => {
      mockedActionsConfig.isActionTypeEnabled.mockReturnValue(false);
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
      expect(actionTypeRegistry.isActionTypeEnabled('foo')).toEqual(false);
    });

    test('should return false when isActionTypeEnabled is true and isLicenseValidForActionType is false', async () => {
      mockedActionsConfig.isActionTypeEnabled.mockReturnValue(true);
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({
        isValid: false,
        reason: 'invalid',
      });
      expect(actionTypeRegistry.isActionTypeEnabled('foo')).toEqual(false);
    });
  });

  describe('ensureActionTypeEnabled', () => {
    let actionTypeRegistry: ActionTypeRegistry;

    beforeEach(() => {
      actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.register(fooActionType);
    });

    test('should call ensureActionTypeEnabled of the action config', async () => {
      actionTypeRegistry.ensureActionTypeEnabled('foo');
      expect(mockedActionsConfig.ensureActionTypeEnabled).toHaveBeenCalledWith('foo');
    });

    test('should call ensureLicenseForActionType on the license state', async () => {
      actionTypeRegistry.ensureActionTypeEnabled('foo');
      expect(mockedLicenseState.ensureLicenseForActionType).toHaveBeenCalledWith(fooActionType);
    });

    test('should throw when ensureActionTypeEnabled throws', async () => {
      mockedActionsConfig.ensureActionTypeEnabled.mockImplementation(() => {
        throw new Error('Fail');
      });
      expect(() =>
        actionTypeRegistry.ensureActionTypeEnabled('foo')
      ).toThrowErrorMatchingInlineSnapshot(`"Fail"`);
    });

    test('should throw when ensureLicenseForActionType throws', async () => {
      mockedLicenseState.ensureLicenseForActionType.mockImplementation(() => {
        throw new Error('Fail');
      });
      expect(() =>
        actionTypeRegistry.ensureActionTypeEnabled('foo')
      ).toThrowErrorMatchingInlineSnapshot(`"Fail"`);
    });
  });

  describe('isActionExecutable()', () => {
    let actionTypeRegistry: ActionTypeRegistry;

    beforeEach(() => {
      actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.register(fooActionType);
      // @ts-expect-error accessing private property for testing
      actionTypeRegistry.inMemoryConnectors.push({
        ...fooActionType,
        id: 'foo-preconfig',
        name: 'Foo-preconfig',
        actionTypeId: 'foo',
        isPreconfigured: true,
        config: {},
        secrets: {},
      });
      // @ts-expect-error accessing private property for testing
      actionTypeRegistry.inMemoryConnectors.push({
        ...fooActionType,
        id: 'foo-system',
        name: 'Foo-system',
        actionTypeId: 'foo',
        isSystemAction: true,
        config: {},
        secrets: {},
      });
    });

    test('should call isLicenseValidForActionType of the license state with notifyUsage false by default', async () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
      actionTypeRegistry.isActionExecutable('123', 'foo');
      expect(mockedLicenseState.isLicenseValidForActionType).toHaveBeenCalledWith(fooActionType, {
        notifyUsage: false,
      });
    });

    test('should call isLicenseValidForActionType of the license state with notifyUsage true when specified', async () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
      actionTypeRegistry.isActionExecutable('123', 'foo', { notifyUsage: true });
      expect(mockedLicenseState.isLicenseValidForActionType).toHaveBeenCalledWith(fooActionType, {
        notifyUsage: true,
      });
    });

    test('should return true for enabled type', async () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
      const result = actionTypeRegistry.isActionExecutable('123', 'foo');
      expect(result).toEqual(true);
    });

    test('should return false when license invalid', async () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({
        isValid: false,
        reason: 'invalid',
      });
      const result = actionTypeRegistry.isActionExecutable('123', 'foo');
      expect(result).toEqual(false);
    });

    test('should return true for disabled type, but preconfigured connector', async () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
      mockedActionsConfig.isActionTypeEnabled.mockReturnValue(false);
      const result = actionTypeRegistry.isActionExecutable('foo-preconfig', 'foo');
      expect(result).toEqual(true);
    });

    test('should return true for disabled type, but system connector', async () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
      mockedActionsConfig.isActionTypeEnabled.mockReturnValue(false);
      const result = actionTypeRegistry.isActionExecutable('foo-system', 'foo');
      expect(result).toEqual(true);
    });
  });

  describe('getAllTypes()', () => {
    test('should return empty when nothing is registered', () => {
      const registry = new ActionTypeRegistry(actionTypeRegistryParams);
      const result = registry.getAllTypes();
      expect(result).toEqual([]);
    });

    test('should return list of registered type ids', () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
      const registry = new ActionTypeRegistry(actionTypeRegistryParams);
      registry.register(fooActionType);
      const result = registry.getAllTypes();
      expect(result).toEqual(['foo']);
    });
  });

  describe('isSystemActionType()', () => {
    it('should return true if the action type is a system action type', () => {
      const registry = new ActionTypeRegistry(actionTypeRegistryParams);

      registry.register(
        getConnectorType({
          id: 'test.system-action',
          name: 'Cases',
          minimumLicenseRequired: 'platinum',
          isSystemActionType: true,
        })
      );

      const result = registry.isSystemActionType('test.system-action');
      expect(result).toBe(true);
    });

    it('should return false if the action type is not a system action type', () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });

      const registry = new ActionTypeRegistry(actionTypeRegistryParams);

      registry.register(getConnectorType({ id: 'foo', name: 'Foo' }));

      const allTypes = registry.getAllTypes();
      expect(allTypes.length).toBe(1);

      const result = registry.isSystemActionType('foo');
      expect(result).toBe(false);
    });

    it('should return false if the action type does not exists', () => {
      const registry = new ActionTypeRegistry(actionTypeRegistryParams);

      const allTypes = registry.getAllTypes();
      expect(allTypes.length).toBe(0);

      const result = registry.isSystemActionType('not-exist');
      expect(result).toBe(false);
    });
  });

  describe('hasSubFeature()', () => {
    it('should return true if the action type has a sub-feature type', () => {
      const registry = new ActionTypeRegistry(actionTypeRegistryParams);

      registry.register(
        getConnectorType({
          id: 'test.sub-feature-action',
          name: 'Test',
          minimumLicenseRequired: 'platinum',
          supportedFeatureIds: ['siem'],
          getKibanaPrivileges: () => ['test/create-sub-feature'],
          subFeature: 'endpointSecurity',
        })
      );

      const result = registry.hasSubFeature('test.sub-feature-action');
      expect(result).toBe(true);
    });

    it('should return false if the action type does not have a sub-feature type', () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });

      const registry = new ActionTypeRegistry(actionTypeRegistryParams);

      registry.register(fooActionType);

      const allTypes = registry.getAllTypes();
      expect(allTypes.length).toBe(1);

      const result = registry.hasSubFeature('foo');
      expect(result).toBe(false);
    });

    it('should return false if the action type does not exists', () => {
      const registry = new ActionTypeRegistry(actionTypeRegistryParams);

      const allTypes = registry.getAllTypes();
      expect(allTypes.length).toBe(0);

      const result = registry.hasSubFeature('not-exist');
      expect(result).toBe(false);
    });
  });

  describe('getActionKibanaPrivileges()', () => {
    it('should get the kibana privileges correctly', () => {
      const registry = new ActionTypeRegistry(actionTypeRegistryParams);

      registry.register(
        getConnectorType({
          id: 'test.system-action',
          name: 'Cases',
          minimumLicenseRequired: 'platinum',
          getKibanaPrivileges: () => ['test/create'],
          isSystemActionType: true,
        })
      );
      registry.register(
        getConnectorType({
          id: 'test.sub-feature-action',
          name: 'Test',
          minimumLicenseRequired: 'platinum',
          supportedFeatureIds: ['siem'],
          getKibanaPrivileges: () => ['test/create-sub-feature'],
          subFeature: 'endpointSecurity',
        })
      );

      let result = registry.getActionKibanaPrivileges('test.system-action');
      expect(result).toEqual(['test/create']);
      result = registry.getActionKibanaPrivileges('test.sub-feature-action');
      expect(result).toEqual(['test/create-sub-feature']);
    });

    it('should return an empty array if the action type does not define any kibana privileges', () => {
      const registry = new ActionTypeRegistry(actionTypeRegistryParams);

      registry.register(
        getConnectorType({
          id: 'test.system-action',
          name: 'Cases',
          minimumLicenseRequired: 'platinum',
          isSystemActionType: true,
        })
      );
      registry.register(
        getConnectorType({
          id: 'test.sub-feature-action',
          name: 'Test',
          minimumLicenseRequired: 'platinum',
          supportedFeatureIds: ['siem'],
          subFeature: 'endpointSecurity',
        })
      );

      let result = registry.getActionKibanaPrivileges('test.system-action');
      expect(result).toEqual([]);
      result = registry.getActionKibanaPrivileges('test.sub-feature-action');
      expect(result).toEqual([]);
    });

    it('should return an empty array if the action type is not a system action or a sub-feature type action', () => {
      const registry = new ActionTypeRegistry(actionTypeRegistryParams);

      registry.register(fooActionType);

      const result = registry.getActionKibanaPrivileges('foo');
      expect(result).toEqual([]);
    });

    it('should pass the params and source correctly', () => {
      const registry = new ActionTypeRegistry(actionTypeRegistryParams);
      const getKibanaPrivileges = jest.fn().mockReturnValue(['test/create']);

      registry.register(
        getConnectorType({
          id: 'test.system-action',
          name: 'Cases',
          minimumLicenseRequired: 'platinum',
          getKibanaPrivileges,
          isSystemActionType: true,
        })
      );

      registry.getActionKibanaPrivileges(
        'test.system-action',
        { foo: 'bar' },
        ActionExecutionSourceType.HTTP_REQUEST
      );
      expect(getKibanaPrivileges).toHaveBeenCalledWith({
        params: { foo: 'bar' },
        source: ActionExecutionSourceType.HTTP_REQUEST,
      });
    });
  });

  describe('isDeprecated', () => {
    it('should return true if the action type is deprecated', () => {
      const registry = new ActionTypeRegistry(actionTypeRegistryParams);

      registry.register(
        getConnectorType({
          id: 'test.action',
          name: 'Cases',
          minimumLicenseRequired: 'platinum',
          isSystemActionType: false,
          isDeprecated: true,
        })
      );

      const result = registry.isDeprecated('test.action');
      expect(result).toBe(true);
    });
  });

  describe('isSpecActionType()', () => {
    it('returns true for a spec-sourced type', () => {
      const registry = new ActionTypeRegistry(actionTypeRegistryParams);
      registry.register(getConnectorType({ id: 'spec-backed', source: ACTION_TYPE_SOURCES.spec }));

      expect(registry.isSpecActionType('spec-backed')).toBe(true);
    });

    it('returns false for a classic type', () => {
      const registry = new ActionTypeRegistry(actionTypeRegistryParams);
      registry.register(getConnectorType());

      expect(registry.isSpecActionType('my-connector-type')).toBe(false);
    });

    it('returns false for an unknown id without throwing', () => {
      const registry = new ActionTypeRegistry(actionTypeRegistryParams);

      expect(registry.isSpecActionType('unknown')).toBe(false);
    });
  });

  describe('getSpec()', () => {
    it('returns the source spec for a spec-backed type', () => {
      const spec = { metadata: { id: 'spec-backed' } };
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.register(
        getConnectorType({
          id: 'spec-backed',
          spec,
        })
      );

      expect(actionTypeRegistry.getSpec('spec-backed')).toBe(spec);
    });

    it('returns undefined for a classic type without a spec', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      actionTypeRegistry.register(getConnectorType());

      expect(actionTypeRegistry.getSpec('my-connector-type')).toBeUndefined();
    });

    it('returns undefined for an unknown id without throwing', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);

      expect(actionTypeRegistry.getSpec('unknown')).toBeUndefined();
    });

    describe('with a version', () => {
      it('returns the spec for the requested version', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
        actionTypeRegistry.register(
          getConnectorType({
            id: 'catalog-type',
            specs: new Map([
              ['1.0', { spec: 'v1' }],
              ['2.0', { spec: 'v2' }],
            ]),
          })
        );

        expect(actionTypeRegistry.getSpec('catalog-type', '1.0')).toEqual({ spec: 'v1' });
        expect(actionTypeRegistry.getSpec('catalog-type', '2.0')).toEqual({ spec: 'v2' });
      });

      it('returns undefined for an unregistered version', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
        actionTypeRegistry.register(
          getConnectorType({
            id: 'catalog-type',
            specs: new Map([['1.0', { spec: 'v1' }]]),
          })
        );

        expect(actionTypeRegistry.getSpec('catalog-type', '2.0')).toBeUndefined();
      });

      it('returns undefined for an unknown id without throwing', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);

        expect(actionTypeRegistry.getSpec('unknown', '1.0')).toBeUndefined();
      });

      it('returns the legacy spec when no version is requested for a type with both', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
        actionTypeRegistry.register(
          getConnectorType({
            id: 'catalog-type',
            spec: { legacySpec: 'v0' },
            specs: new Map([['1.0', { spec: 'v1' }]]),
          })
        );

        expect(actionTypeRegistry.getSpec('catalog-type')).toEqual({ legacySpec: 'v0' });
      });

      it('returns undefined when no version is requested for a type with only versioned specs', () => {
        const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
        actionTypeRegistry.register(
          getConnectorType({
            id: 'catalog-type',
            spec: undefined,
            specs: new Map([
              ['1.0', { spec: 'v1' }],
              ['2.0', { spec: 'v2' }],
            ]),
          })
        );

        expect(actionTypeRegistry.getSpec('catalog-type')).toBeUndefined();
      });
    });
  });

  describe('list() with spec-backed types', () => {
    const spec = {
      metadata: {
        id: 'spec-backed',
        displayName: 'Spec backed',
        description: 'A spec type',
        minimumLicense: 'basic',
        supportedFeatureIds: [],
      },
      auth: null,
      schema: null,
      actions: { listThings: { isTool: true, input: z.object({}), handler: async () => ({}) } },
      test: { handler: async () => ({}), enabled: false },
    } as unknown as ConnectorSpec;

    const setup = () => {
      mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
      const registry = new ActionTypeRegistry(actionTypeRegistryParams);
      registry.register(getConnectorType({ id: 'spec-backed', spec }));
      registry.register(getConnectorType({ id: 'stack-type' }));
      return registry;
    };

    it('attaches a summary to spec-backed types only', () => {
      const types = setup().list();

      expect(types.find(({ id }) => id === 'spec-backed')?.specSummary).toEqual(
        expect.objectContaining({
          id: 'spec-backed',
          displayName: 'Spec backed',
          actions: [{ name: 'listThings', isTool: true, scope: 'read' }],
        })
      );
      expect(types.find(({ id }) => id === 'stack-type')?.specSummary).toBeUndefined();
    });

    describe('with versioned specs', () => {
      const versionedSpec = (id: string, displayName: string) =>
        ({ ...spec, metadata: { ...spec.metadata, id, displayName } }) as unknown as ConnectorSpec;

      const setupVersioned = (catalogEnabled: boolean) => {
        (actionTypeRegistryParams.actionsConfigUtils.isCatalogEnabled as jest.Mock).mockReturnValue(
          catalogEnabled
        );
        mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
        const registry = new ActionTypeRegistry(actionTypeRegistryParams);
        registry.register(
          getConnectorType({
            id: 'versioned',
            specs: new Map([
              ['1.0', versionedSpec('versioned', 'v1.0')],
              ['1.2', versionedSpec('versioned', 'v1.2')],
              ['2.0', versionedSpec('versioned', 'v2.0')],
            ]),
          })
        );
        return registry;
      };

      it('summarizes a type with only versioned specs using the latest minor of the default major', () => {
        const [type] = setupVersioned(true).list();

        expect(type.specSummary?.displayName).toBe('v1.2');
      });

      it('has no summary for a versioned-only type when the catalog is disabled', () => {
        const [type] = setupVersioned(false).list();

        expect(type.specSummary).toBeUndefined();
      });
    });
  });

  describe('register() - optional executor and params', () => {
    const defaultValidateNoParams = {
      config: { schema: z.object({}) },
      secrets: { schema: z.object({}) },
    };

    it('allows workflows-only connectors to be registered without executor and params', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      const workflowsConnector = getConnectorType({
        id: 'workflows-connector',
        name: 'Workflows Connector',
        supportedFeatureIds: ['workflows'],
        executor: undefined,
        validate: defaultValidateNoParams,
      });

      expect(() => actionTypeRegistry.register(workflowsConnector)).not.toThrow();
      expect(actionTypeRegistry.has('workflows-connector')).toBe(true);
      expect(mockTaskManager.registerTaskDefinitions).not.toHaveBeenCalled();
    });

    it('skips task registration for workflows connectors without executor and params', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      mockTaskManager.registerTaskDefinitions.mockClear();

      const workflowsConnector = getConnectorType({
        id: 'workflows-connector-no-executor-params',
        name: 'Workflows Connector No Executor Params',
        supportedFeatureIds: ['workflows'],
        executor: undefined,
        validate: defaultValidateNoParams,
      });

      actionTypeRegistry.register(workflowsConnector);

      expect(mockTaskManager.registerTaskDefinitions).not.toHaveBeenCalled();
    });

    it('requires both executor and params for connectors with multiple feature IDs including workflows', () => {
      const actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
      const workflowsConnector = getConnectorType({
        id: 'workflows-connector-multi-feature',
        name: 'Workflows Connector Multi Feature',
        supportedFeatureIds: ['workflows', 'alerting'],
      });
      // Keep both executor and params for multi-feature connectors
      expect(() => actionTypeRegistry.register(workflowsConnector)).not.toThrow();
      expect(actionTypeRegistry.has('workflows-connector-multi-feature')).toBe(true);
      expect(mockTaskManager.registerTaskDefinitions).toHaveBeenCalled();
    });
  });
});
