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
import { actionsConfigMock } from '../actions_config.mock';
import { getConnectorType } from '../fixtures';
import type { ActionType } from '../types';
import { parseDeclarativeConnectorSpec } from './declarative_connectors';
import { loadFixture } from './declarative_connectors/__fixtures__/load_fixture';
import {
  compareDefinitionVersions,
  isDefinitionVersion,
  isExactSpecVersion,
  parseDefinitionVersion,
  parseSpecVersion,
  resolveConnectorSpecVersion,
  toSpecVersionPin,
} from './resolve_connector_spec_version';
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

describe('parseDefinitionVersion', () => {
  test.each([
    ['1.5.0', { major: 1, minor: 5, patch: 0 }],
    ['1.10.3', { major: 1, minor: 10, patch: 3 }],
    ['2.0.12', { major: 2, minor: 0, patch: 12 }],
  ])('parses %j as %j', (value, expected) => {
    expect(parseDefinitionVersion(value)).toEqual(expected);
  });

  test.each([
    '1.5',
    '1',
    '',
    '1.5.0-beta',
    '1.5.0+build',
    '01.5.0',
    '1.05.0',
    '1.5.00',
    '0.1.0',
    '1.5.0.1',
    '1.x.0',
    '1.5.',
    ' 1.5.0',
    '1.5.0\n',
    `1.5.${'9'.repeat(CONNECTOR_SPEC_VERSION_MAX_LENGTH)}`,
  ])('rejects %j', (value) => {
    expect(parseDefinitionVersion(value)).toBeUndefined();
    expect(isDefinitionVersion(value)).toBe(false);
  });

  test('accepts a valid definition version', () => {
    expect(isDefinitionVersion('1.5.0')).toBe(true);
  });
});

describe('toSpecVersionPin', () => {
  test.each([
    ['1.5.1', '1.5'],
    ['1.10.0', '1.10'],
    ['2.0.7', '2.0'],
  ])('maps %j to pin %j', (definitionVersion, expected) => {
    expect(toSpecVersionPin(definitionVersion)).toBe(expected);
  });

  test.each(['1.5', '1', 'x', ''])('returns undefined for %j', (value) => {
    expect(toSpecVersionPin(value)).toBeUndefined();
  });
});

describe('compareDefinitionVersions', () => {
  test.each([
    ['1.0.0', '1.0.1', -1],
    ['1.0.1', '1.0.0', 1],
    ['1.5.0', '1.5.0', 0],
    ['1.10.0', '1.9.9', 1],
    ['1.5.10', '1.5.9', 1],
    ['2.0.0', '1.99.99', 1],
    ['1.1.9', '1.2.0', -1],
  ])('compares %j with %j as %j', (left, right, expected) => {
    expect(Math.sign(compareDefinitionVersions(left, right))).toBe(expected);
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
  let specs: Map<string, ConnectorSpec>;
  let configurationUtilities: ReturnType<typeof actionsConfigMock.create>;

  beforeEach(() => {
    configurationUtilities = actionsConfigMock.create();
    specs = new Map([
      ['2.1', secondSpec],
      ['1.10', firstSpec],
      ['1.9', firstSpec],
      ['1.3', firstSpec],
      ['2.0', secondSpec],
    ]);
    actionType = getConnectorType({
      source: ACTION_TYPE_SOURCES.spec,
      spec: secondSpec,
      specs,
      validate: {
        config: { schema: z.object({ unrelated: z.string() }) },
        secrets: { schema: z.object({ unrelated: z.string() }) },
        params: { schema: z.object({}) },
        connector: jest.fn().mockReturnValue(null),
      },
    });
  });

  test.each([
    [undefined, '1.10'],
    ['1', '1.10'],
    ['1.3', '1.3'],
    ['2', '2.1'],
    ['2.0', '2.0'],
  ])('resolves selector %s to exact version %s', (specVersion, expectedVersion) => {
    const { resolvedSpecVersion } = resolveConnectorSpecVersion({
      actionType,
      specVersion,
      configurationUtilities,
    });

    expect(resolvedSpecVersion).toBe(expectedVersion);
  });

  test.each(['1.1', '1'])(
    'matches pin %s to the pin of the definition version a parsed catalog spec declares',
    (specVersion) => {
      const { version } = parseDeclarativeConnectorSpec(loadFixture('abuseipdb-1.1.0.yaml'));
      const pin = toSpecVersionPin(version) as string;
      actionType.specs = new Map([[pin, firstSpec]]);

      const { resolvedSpecVersion, selectedSpec } = resolveConnectorSpecVersion({
        actionType,
        specVersion,
        configurationUtilities,
      });

      expect(version).toBe('1.1.0');
      expect(resolvedSpecVersion).toBe('1.1');
      expect(selectedSpec).toBe(firstSpec);
    }
  );

  describe('with a pin that runs the highest loaded patch', () => {
    const stamp = (spec: ConnectorSpec, specVersion: string): ConnectorSpec => ({
      ...spec,
      metadata: { ...spec.metadata, specVersion },
    });
    const patchedSpec = stamp(firstSpec, '1.5.1');
    const newerSpec = stamp(secondSpec, '1.6.0');

    beforeEach(() => {
      actionType.specs = new Map([
        ['1.5', patchedSpec],
        ['1.6', newerSpec],
      ]);
    });

    test.each([
      ['1', '1.6', newerSpec],
      [undefined, '1.6', newerSpec],
      ['1.5', '1.5', patchedSpec],
      ['1.6', '1.6', newerSpec],
    ])(
      'resolves %s to pin %s and the spec stamped with its highest patch',
      (specVersion, expectedPin, expectedSpec) => {
        const { resolvedSpecVersion, selectedSpec } = resolveConnectorSpecVersion({
          actionType,
          specVersion,
          configurationUtilities,
        });

        expect(resolvedSpecVersion).toBe(expectedPin);
        expect(selectedSpec).toBe(expectedSpec);
      }
    );

    test('never returns the patch version as the resolved version', () => {
      const { resolvedSpecVersion, selectedSpec } = resolveConnectorSpecVersion({
        actionType,
        specVersion: '1.5',
        configurationUtilities,
      });

      expect(selectedSpec?.metadata.specVersion).toBe('1.5.1');
      expect(resolvedSpecVersion).toBe('1.5');
    });

    test('rejects a 3-part spec_version as an invalid selector', () => {
      expect(() =>
        resolveConnectorSpecVersion({ actionType, specVersion: '1.5.1', configurationUtilities })
      ).toThrow(
        expect.objectContaining({
          message: expect.stringContaining('Invalid spec_version "1.5.1"'),
          output: expect.objectContaining({ statusCode: 400 }),
        })
      );
    });

    test('validates with the schema of the selected patch', () => {
      const { actionTypeForValidation } = resolveConnectorSpecVersion({
        actionType,
        specVersion: '1.5',
        configurationUtilities,
      });

      expect(
        validateConfig(
          actionTypeForValidation,
          { endpoint: 'https://example.com' },
          { configurationUtilities }
        )
      ).toEqual({ endpoint: 'https://example.com', retries: 3 });
    });
  });

  test('compares minors beyond the safe integer range without losing precision', () => {
    actionType.specs = new Map([
      ['1.999254740992', firstSpec],
      ['1.999254740993', firstSpec],
    ]);

    const { resolvedSpecVersion } = resolveConnectorSpecVersion({
      actionType,
      specVersion: '1',
      configurationUtilities,
    });

    expect(resolvedSpecVersion).toBe('1.999254740993');
  });

  test('ignores malformed and oversized registry keys when selecting the latest minor', () => {
    specs.set('1.99.0', firstSpec);
    specs.set('1.100\n', firstSpec);
    specs.set(`1.${'9'.repeat(CONNECTOR_SPEC_VERSION_MAX_LENGTH - 1)}`, firstSpec);

    const { resolvedSpecVersion } = resolveConnectorSpecVersion({
      actionType,
      specVersion: '1',
      configurationUtilities,
    });

    expect(resolvedSpecVersion).toBe('1.10');
  });

  test('rejects an invalid selector with a bad request naming it', () => {
    expect(() =>
      resolveConnectorSpecVersion({ actionType, specVersion: '1.x', configurationUtilities })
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
      resolveConnectorSpecVersion({ actionType, specVersion, configurationUtilities })
    ).toThrow(
      expect.objectContaining({
        message: `Unknown spec_version "${specVersion}" for connector type "${actionType.id}".`,
        output: expect.objectContaining({ statusCode: 400 }),
      })
    );
  });

  test.each([
    { name: 'empty map', registeredSpecs: new Map<string, ConnectorSpec>() },
    { name: 'only major 2', registeredSpecs: new Map([['2.1', secondSpec]]) },
  ])('rejects the default major when the registry has $name', ({ registeredSpecs }) => {
    actionType.specs = registeredSpecs;

    expect(() => resolveConnectorSpecVersion({ actionType, configurationUtilities })).toThrow(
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
      specs: undefined,
    };

    const { resolvedSpecVersion, actionTypeForValidation } = resolveConnectorSpecVersion({
      actionType: unversionedActionType,
      configurationUtilities,
    });

    expect(resolvedSpecVersion).toBeUndefined();
    expect(actionTypeForValidation).toBe(unversionedActionType);
    expect(configurationUtilities.getWebhookSettings).not.toHaveBeenCalled();
  });

  test.each([
    { name: 'classic', spec: undefined },
    { name: 'single-spec', spec: firstSpec },
  ])('rejects an explicit version for an unversioned $name action type', ({ spec }) => {
    expect(() =>
      resolveConnectorSpecVersion({
        actionType: {
          ...actionType,
          source: spec ? ACTION_TYPE_SOURCES.spec : ACTION_TYPE_SOURCES.stack,
          spec,
          specs: undefined,
        },
        specVersion: '1',
        configurationUtilities,
      })
    ).toThrow(
      expect.objectContaining({
        message: `Unknown spec_version "1" for connector type "${actionType.id}".`,
        output: expect.objectContaining({ statusCode: 400 }),
      })
    );
  });

  test('builds config and secrets validators from the requested spec', () => {
    const { actionTypeForValidation } = resolveConnectorSpecVersion({
      actionType,
      specVersion: '1.3',
      configurationUtilities,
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
      actionType,
      specVersion: '1.3',
      configurationUtilities,
    });

    expect(() =>
      validateConfig(
        actionTypeForValidation,
        { endpoint: 'https://example.com' },
        { configurationUtilities }
      )
    ).toThrow('Host is not allowed');
  });

  test('keeps each resolution independent and leaves the registered type unchanged', () => {
    const { validate, executor } = actionType;
    const registeredSpecs = new Map(specs);
    Object.freeze(actionType);
    Object.freeze(validate);

    const { actionTypeForValidation: firstType } = resolveConnectorSpecVersion({
      actionType,
      specVersion: '1',
      configurationUtilities,
    });
    const { actionTypeForValidation: secondType } = resolveConnectorSpecVersion({
      actionType,
      specVersion: '2',
      configurationUtilities,
    });

    expect(firstType).not.toBe(actionType);
    expect(secondType).not.toBe(firstType);
    expect(actionType.validate).toBe(validate);
    expect(actionType.specs).toBe(specs);
    expect(specs).toEqual(registeredSpecs);
    expect(actionType.spec).toBe(secondSpec);
    expect(firstType.validate.params).toBe(validate.params);
    expect(firstType.validate.connector).toBe(validate.connector);
    expect(firstType.executor).toBe(executor);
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
    expect(() => validate.config.schema.parse({ endpoint: 'https://example.com' })).toThrow();
  });
});
