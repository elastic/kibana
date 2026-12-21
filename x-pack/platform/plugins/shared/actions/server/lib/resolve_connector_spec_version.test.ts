/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ACTION_TYPE_SOURCES } from '@kbn/actions-types';
import type { ConnectorSpec } from '@kbn/connector-specs';
import { z } from '@kbn/zod/v4';
import { CONNECTOR_SPEC_VERSION_MAX_LENGTH } from '../../common';
import { actionTypeRegistryMock } from '../action_type_registry.mock';
import { actionsConfigMock } from '../actions_config.mock';
import { getConnectorType } from '../fixtures';
import type { ActionType } from '../types';
import { parseDeclarativeConnectorSpec } from './declarative_connectors';
import { loadFixture } from './declarative_connectors/__fixtures__/load_fixture';
import {
  isExactSpecVersion,
  parseSpecVersion,
  resolveConnectorSpecVersion,
} from './resolve_connector_spec_version';
import { generateConfigSchema } from './single_file_connectors/generate_config_schema';
import { generateSecretsSchema } from './single_file_connectors/generate_secrets_schema';
import { validateConfig, validateSecrets } from './validate_with_schema';

describe('parseSpecVersion', () => {
  test.each([
    ['1', { major: 1 }],
    ['12', { major: 12 }],
    [String(Number.MAX_SAFE_INTEGER), { major: Number.MAX_SAFE_INTEGER }],
    ['1.0', { major: 1, minor: 0 }],
    ['1.3', { major: 1, minor: 3 }],
    ['2.10', { major: 2, minor: 10 }],
    [
      `1.${'9'.repeat(CONNECTOR_SPEC_VERSION_MAX_LENGTH - 2)}`,
      { major: 1, minor: Number('9'.repeat(CONNECTOR_SPEC_VERSION_MAX_LENGTH - 2)) },
    ],
  ])('parses %j as %j', (value, expected) => {
    expect(parseSpecVersion(value)).toEqual(expected);
  });

  test.each([
    '',
    'latest',
    '*',
    '0',
    '0.1',
    '^1',
    '1.x',
    '1.3.0',
    '1..3',
    '.1',
    '1.3-beta',
    '1.3+build',
    '01',
    '1.03',
    '-1',
    '1.-1',
    '+1',
    '1.',
    '1e3',
    '1.1e1',
    '0x1',
    'Infinity',
    ' 1',
    '1 ',
    '1\n',
    '1\r\n',
    String(Number.MAX_SAFE_INTEGER + 1),
    `1.${'9'.repeat(CONNECTOR_SPEC_VERSION_MAX_LENGTH - 1)}`,
  ])('rejects %j', (value) => {
    expect(parseSpecVersion(value)).toBeUndefined();
  });
});

describe('isExactSpecVersion', () => {
  test.each(['1.0', '1.1', '2.10'])('accepts %j', (value) => {
    expect(isExactSpecVersion(value)).toBe(true);
  });

  test.each(['1', '1.1.0', '0.1', '01.1', '1.01', '1.x', ''])('rejects %j', (value) => {
    expect(isExactSpecVersion(value)).toBe(false);
  });
});

describe('resolveConnectorSpecVersion', () => {
  const firstSpec: ConnectorSpec = {
    metadata: {
      id: 'my-connector-type',
      displayName: 'Versioned connector',
      description: 'A connector with versioned schemas',
      minimumLicense: 'basic',
      supportedFeatureIds: ['alerting'],
    },
    schema: z.object({
      endpoint: z.string().meta({ validate: { allowedHosts: true } }),
      retries: z.number().default(3),
    }),
    auth: { types: ['api_key_header'] },
    actions: {},
    test: { enabled: false, handler: jest.fn() },
  };
  const secondSpec: ConnectorSpec = {
    ...firstSpec,
    schema: z.object({ region: z.string() }),
    auth: { types: ['basic'] },
  };

  let actionType: ActionType;
  let versionedTypes: Map<string, ActionType>;
  let actionTypeRegistry: ReturnType<typeof actionTypeRegistryMock.create>;
  let configurationUtilities: ReturnType<typeof actionsConfigMock.create>;

  const buildVersionedActionType = (spec: ConnectorSpec): ActionType =>
    getConnectorType({
      source: ACTION_TYPE_SOURCES.spec,
      spec,
      validate: {
        config: generateConfigSchema(spec.schema, Object.keys(spec.actions ?? {})),
        secrets: generateSecretsSchema(spec.auth, configurationUtilities),
        params: { schema: z.object({}) },
        connector: jest.fn().mockReturnValue(null),
      },
    });

  const wireRegistry = (
    versions: Map<string, ActionType>,
    defaultType: ActionType = actionType
  ) => {
    actionTypeRegistry.getVersions.mockImplementation(() => Array.from(versions.keys()));
    actionTypeRegistry.get.mockImplementation((_id, version) =>
      version !== undefined ? versions.get(version)! : defaultType
    );
  };

  beforeEach(() => {
    configurationUtilities = actionsConfigMock.create();
    actionTypeRegistry = actionTypeRegistryMock.create();
    const firstType = buildVersionedActionType(firstSpec);
    const secondType = buildVersionedActionType(secondSpec);
    versionedTypes = new Map([
      ['2.1', secondType],
      ['1.10', firstType],
      ['1.9', firstType],
      ['1.3', firstType],
      ['2.0', secondType],
    ]);
    actionType = secondType;
    wireRegistry(versionedTypes);
  });

  test.each([
    [undefined, '1.10'],
    ['1', '1.10'],
    ['1.3', '1.3'],
    ['2', '2.1'],
    ['2.0', '2.0'],
  ])('resolves selector %s to exact version %s', (specVersion, expectedVersion) => {
    const { resolvedSpecVersion } = resolveConnectorSpecVersion({
      actionTypeRegistry,
      actionTypeId: actionType.id,
      specVersion,
    });

    expect(resolvedSpecVersion).toBe(expectedVersion);
  });

  test.each(['1.1', '1'])(
    'matches pin %s to the version a parsed catalog spec declares, without mapping',
    (specVersion) => {
      const { version } = parseDeclarativeConnectorSpec(loadFixture('abuseipdb-1.1.yaml'));
      wireRegistry(new Map([[version, buildVersionedActionType(firstSpec)]]));

      const { resolvedSpecVersion, selectedSpec } = resolveConnectorSpecVersion({
        actionTypeRegistry,
        actionTypeId: actionType.id,
        specVersion,
      });

      expect(version).toBe('1.1');
      expect(resolvedSpecVersion).toBe(version);
      expect(selectedSpec).toBe(firstSpec);
    }
  );

  test('compares minors beyond the safe integer range without losing precision', () => {
    wireRegistry(
      new Map([
        ['1.999254740992', buildVersionedActionType(firstSpec)],
        ['1.999254740993', buildVersionedActionType(firstSpec)],
      ])
    );

    const { resolvedSpecVersion } = resolveConnectorSpecVersion({
      actionTypeRegistry,
      actionTypeId: actionType.id,
      specVersion: '1',
    });

    expect(resolvedSpecVersion).toBe('1.999254740993');
  });

  test('ignores malformed and oversized registry keys when selecting the latest minor', () => {
    const firstType = buildVersionedActionType(firstSpec);
    versionedTypes.set('1.99.0', firstType);
    versionedTypes.set('1.100\n', firstType);
    versionedTypes.set(`1.${'9'.repeat(CONNECTOR_SPEC_VERSION_MAX_LENGTH - 1)}`, firstType);

    const { resolvedSpecVersion } = resolveConnectorSpecVersion({
      actionTypeRegistry,
      actionTypeId: actionType.id,
      specVersion: '1',
    });

    expect(resolvedSpecVersion).toBe('1.10');
  });

  test('rejects an invalid selector with a bad request naming it', () => {
    expect(() =>
      resolveConnectorSpecVersion({
        actionTypeRegistry,
        actionTypeId: actionType.id,
        specVersion: '1.x',
      })
    ).toThrow(
      expect.objectContaining({
        message:
          'Invalid spec_version "1.x". Use a major version such as "1" or an exact version such as "1.3".',
        output: expect.objectContaining({ statusCode: 400 }),
      })
    );
  });

  test.each(['3', '1.8'])('names unknown version %s in the bad request', (specVersion) => {
    expect(() =>
      resolveConnectorSpecVersion({
        actionTypeRegistry,
        actionTypeId: actionType.id,
        specVersion,
      })
    ).toThrow(
      expect.objectContaining({
        message: `Unknown spec_version "${specVersion}" for connector type "${actionType.id}".`,
        output: expect.objectContaining({ statusCode: 400 }),
      })
    );
  });

  test('rejects the default major when the registry has only major 2', () => {
    wireRegistry(new Map([['2.1', buildVersionedActionType(secondSpec)]]));

    expect(() =>
      resolveConnectorSpecVersion({
        actionTypeRegistry,
        actionTypeId: actionType.id,
      })
    ).toThrow(
      expect.objectContaining({
        message: `Unknown spec_version "1" for connector type "${actionType.id}".`,
        output: expect.objectContaining({ statusCode: 400 }),
      })
    );
  });

  test.each([
    { name: 'classic', spec: undefined },
    { name: 'single-spec', spec: firstSpec },
  ])('preserves an unversioned $name action type', ({ spec }) => {
    const unversionedActionType = {
      ...actionType,
      source: spec ? ACTION_TYPE_SOURCES.spec : ACTION_TYPE_SOURCES.stack,
      spec,
    };
    wireRegistry(new Map(), unversionedActionType);
    configurationUtilities.getWebhookSettings.mockClear();

    const { resolvedSpecVersion, actionTypeForValidation } = resolveConnectorSpecVersion({
      actionTypeRegistry,
      actionTypeId: unversionedActionType.id,
    });

    expect(resolvedSpecVersion).toBeUndefined();
    expect(actionTypeForValidation).toBe(unversionedActionType);
    expect(configurationUtilities.getWebhookSettings).not.toHaveBeenCalled();
  });

  test.each([
    { name: 'classic', spec: undefined },
    { name: 'single-spec', spec: firstSpec },
  ])('rejects an explicit version for an unversioned $name action type', ({ spec }) => {
    const unversionedActionType = {
      ...actionType,
      source: spec ? ACTION_TYPE_SOURCES.spec : ACTION_TYPE_SOURCES.stack,
      spec,
    };
    wireRegistry(new Map(), unversionedActionType);

    expect(() =>
      resolveConnectorSpecVersion({
        actionTypeRegistry,
        actionTypeId: unversionedActionType.id,
        specVersion: '1',
      })
    ).toThrow(
      expect.objectContaining({
        message: `Unknown spec_version "1" for connector type "${actionType.id}".`,
        output: expect.objectContaining({ statusCode: 400 }),
      })
    );
  });

  test('returns the versioned action type with config and secrets validators for the requested spec', () => {
    const { actionTypeForValidation } = resolveConnectorSpecVersion({
      actionTypeRegistry,
      actionTypeId: actionType.id,
      specVersion: '1.3',
    });

    expect(
      validateConfig(
        actionTypeForValidation,
        { endpoint: 'https://example.com' },
        { configurationUtilities }
      )
    ).toEqual({ endpoint: 'https://example.com', retries: 3 });
    expect(
      validateSecrets(
        actionTypeForValidation,
        { authType: 'api_key_header', apiKey: 'secret' },
        { configurationUtilities }
      )
    ).toEqual({ authType: 'api_key_header', apiKey: 'secret', headerField: 'Api-Key' });
    expect(configurationUtilities.ensureUriAllowed).toHaveBeenCalledWith('https://example.com');
    expect(() =>
      validateConfig(actionTypeForValidation, { region: 'west' }, { configurationUtilities })
    ).toThrow('error validating connector type config');
    expect(() =>
      validateSecrets(
        actionTypeForValidation,
        { authType: 'basic', username: 'user', password: 'secret' },
        { configurationUtilities }
      )
    ).toThrow('error validating connector type secrets');
  });

  test('preserves custom validation from the selected spec', () => {
    configurationUtilities.ensureUriAllowed.mockImplementation(() => {
      throw new Error('Host is not allowed');
    });
    const { actionTypeForValidation } = resolveConnectorSpecVersion({
      actionTypeRegistry,
      actionTypeId: actionType.id,
      specVersion: '1.3',
    });

    expect(() =>
      validateConfig(
        actionTypeForValidation,
        { endpoint: 'https://example.com' },
        { configurationUtilities }
      )
    ).toThrow('Host is not allowed');
  });

  test('returns each resolved version independently without mutating the registry entries', () => {
    const firstEntry = versionedTypes.get('1.10')!;
    const secondEntry = versionedTypes.get('2.1')!;
    Object.freeze(firstEntry);
    Object.freeze(secondEntry);

    const { actionTypeForValidation: firstType } = resolveConnectorSpecVersion({
      actionTypeRegistry,
      actionTypeId: actionType.id,
      specVersion: '1',
    });
    const { actionTypeForValidation: secondType } = resolveConnectorSpecVersion({
      actionTypeRegistry,
      actionTypeId: actionType.id,
      specVersion: '2',
    });

    expect(firstType).toBe(firstEntry);
    expect(secondType).toBe(secondEntry);
    expect(secondType).not.toBe(firstType);
    expect(
      validateConfig(firstType, { endpoint: 'https://example.com' }, { configurationUtilities })
    ).toEqual({ endpoint: 'https://example.com', retries: 3 });
    expect(validateConfig(secondType, { region: 'west' }, { configurationUtilities })).toEqual({
      region: 'west',
    });
    expect(
      validateSecrets(
        secondType,
        { authType: 'basic', username: 'user', password: 'secret' },
        { configurationUtilities }
      )
    ).toEqual({ authType: 'basic', username: 'user', password: 'secret' });
  });
});
