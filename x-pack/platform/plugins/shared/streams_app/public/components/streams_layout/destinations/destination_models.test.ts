/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getSignalTargetsWritePatterns, type StreamsUnit } from '@kbn/streams-schema';
import { getDestinationNameValidationError } from './destination_helpers';
import { EMPTY_ELASTICSEARCH_DESTINATION_FORM } from './types';
import {
  composeOtelIndex,
  createUnitDestination,
  getConfiguredDestinations,
  getDestinationCreateSpec,
  getDestinationIndices,
  toS3DestinationViewModel,
  validateAutoWritePattern,
  validateDocsWritePattern,
  validateFreeFormIndexName,
  validateOtelName,
  withUnitDestinations,
} from './destination_models';
import { createS3UnitDestination } from './s3_destination_models';

const storedUnit: StreamsUnit.GetResponse = {
  unit: {
    sources: [{ id: 'otlp-input', type: 'otlp', supported_telemetry: ['logs'] }],
    destinations: [
      {
        id: 'logs-prod',
        name: 'Logs prod',
        type: 'elasticsearch',
        supported_telemetry: ['logs'],
        config: [{ name: 'index', value: 'logs-prod-default' }],
      },
      { id: 'debug-out', type: 'debug', supported_telemetry: ['logs'] },
    ],
    pipelines: [],
  },
  ui_metadata: {},
};

describe('destination models', () => {
  it('maps local Elasticsearch destinations and ignores other destination types', () => {
    expect(getConfiguredDestinations(storedUnit)).toEqual([
      {
        id: 'logs-prod',
        name: 'Logs prod',
        type: 'elasticsearch',
        signals: ['logs'],
        mode: 'static',
        indexBySignal: { logs: 'logs-prod-default' },
        writePatternsBySignal: {},
      },
    ]);
  });

  it('adds an Elasticsearch destination without dropping other unit components', () => {
    const next = withUnitDestinations(storedUnit, [
      ...storedUnit.unit.destinations,
      createUnitDestination({
        id: 'logs-nginx-default',
        name: 'logs-nginx-default',
        signals: ['logs'],
        indexBySignal: { logs: 'logs-nginx-default' },
        writePatternsBySignal: {},
      }),
    ]);

    expect(next.unit.sources).toEqual(storedUnit.unit.sources);
    expect(next.unit.destinations).toEqual([
      storedUnit.unit.destinations[0],
      storedUnit.unit.destinations[1],
      {
        id: 'logs-nginx-default',
        name: 'logs-nginx-default',
        type: 'elasticsearch',
        supported_telemetry: ['logs'],
        config: [{ name: 'index', telemetry: ['logs'], value: 'logs-nginx-default' }],
      },
    ]);
  });

  it('rejects a destination name that already exists for the same signal', () => {
    expect(
      getDestinationNameValidationError({
        destinationName: ' logs prod ',
        unitDefinition: storedUnit,
        signals: ['logs'],
      })
    ).toBe('duplicate');
    expect(
      getDestinationNameValidationError({
        destinationName: 'Logs prod',
        unitDefinition: storedUnit,
        signals: ['metrics'],
      })
    ).toBeUndefined();
    expect(
      getDestinationNameValidationError({
        destinationName: 'logs-nginx-default',
        unitDefinition: storedUnit,
        signals: ['logs'],
      })
    ).toBeUndefined();
  });

  it('stores a telemetry-scoped index per signal, a description, and an API key reference', () => {
    expect(
      createUnitDestination({
        id: 'es-app',
        name: 'App',
        description: ' Application data ',
        signals: ['logs', 'traces'],
        indexBySignal: { logs: 'logs-app-default', traces: 'traces-app-default' },
        writePatternsBySignal: {},
        apiKeyCredential: 'es-app-api-key',
      })
    ).toEqual({
      id: 'es-app',
      name: 'App',
      description: 'Application data',
      type: 'elasticsearch',
      supported_telemetry: ['logs', 'traces'],
      config: [
        { name: 'index', telemetry: ['logs'], value: 'logs-app-default' },
        { name: 'index', telemetry: ['traces'], value: 'traces-app-default' },
        { name: 'api_key', value: { credential: 'es-app-api-key' } },
      ],
    });
  });

  it('omits index and write_patterns on a full-auto destination', () => {
    expect(
      createUnitDestination({
        id: 'es-auto',
        name: 'Auto',
        description: '',
        signals: ['logs', 'metrics', 'traces'],
        indexBySignal: {},
        writePatternsBySignal: {},
        apiKeyCredential: 'es-auto-api-key',
      })
    ).toEqual({
      id: 'es-auto',
      name: 'Auto',
      type: 'elasticsearch',
      supported_telemetry: ['logs', 'metrics', 'traces'],
      config: [{ name: 'api_key', value: { credential: 'es-auto-api-key' } }],
    });
  });

  it('stores custom auto write patterns as telemetry-scoped write_patterns', () => {
    expect(
      createUnitDestination({
        id: 'es-billing',
        name: 'Billing',
        signals: ['logs', 'metrics'],
        indexBySignal: {},
        writePatternsBySignal: { logs: ['logs-billing-*'], metrics: ['metrics-billing-*'] },
        apiKeyCredential: 'es-billing-api-key',
      })
    ).toEqual({
      id: 'es-billing',
      name: 'Billing',
      type: 'elasticsearch',
      supported_telemetry: ['logs', 'metrics'],
      config: [
        { name: 'write_patterns', telemetry: ['logs'], value: ['logs-billing-*'] },
        { name: 'write_patterns', telemetry: ['metrics'], value: ['metrics-billing-*'] },
        { name: 'api_key', value: { credential: 'es-billing-api-key' } },
      ],
    });
  });

  it('builds one destination spec from the form', () => {
    expect(getDestinationCreateSpec(EMPTY_ELASTICSEARCH_DESTINATION_FORM)).toEqual({
      signals: ['logs', 'metrics', 'traces', 'docs'],
      indexBySignal: {},
      writePatternsBySignal: {},
    });
    expect(
      getDestinationCreateSpec({
        ...EMPTY_ELASTICSEARCH_DESTINATION_FORM,
        useCustomWritePatterns: true,
        customSignals: ['metrics', 'logs'],
        logsIndex: 'logs-billing-*',
        metricsIndex: 'metrics-billing-*',
        tracesIndex: 'traces-ignored-*',
      })
    ).toEqual({
      signals: ['logs', 'metrics'],
      indexBySignal: {},
      writePatternsBySignal: { logs: ['logs-billing-*'], metrics: ['metrics-billing-*'] },
    });
    expect(
      getDestinationCreateSpec({
        ...EMPTY_ELASTICSEARCH_DESTINATION_FORM,
        auto: false,
        logsIndex: 'logs-app-default',
        tracesIndex: 'traces-app-default',
      })
    ).toEqual({
      signals: ['logs', 'traces'],
      indexBySignal: { logs: 'logs-app-default', traces: 'traces-app-default' },
      writePatternsBySignal: {},
    });
  });

  it('builds docs targets from the form', () => {
    expect(
      getDestinationCreateSpec({
        ...EMPTY_ELASTICSEARCH_DESTINATION_FORM,
        useCustomWritePatterns: true,
        customSignals: ['logs', 'docs'],
        logsIndex: 'logs-billing-*',
        docsWritePatterns: ['logs-orders-*', 'metrics-orders-*'],
      })
    ).toEqual({
      signals: ['logs', 'docs'],
      indexBySignal: {},
      writePatternsBySignal: {
        logs: ['logs-billing-*'],
        docs: ['logs-orders-*', 'metrics-orders-*'],
      },
    });
    expect(
      getDestinationCreateSpec({
        ...EMPTY_ELASTICSEARCH_DESTINATION_FORM,
        auto: false,
        logsIndex: 'logs-billing.otel-default',
        metricsIndex: 'metrics-billing.otel-default',
        tracesIndex: 'traces-billing.otel-default',
        docsIndex: 'accounting-2026',
      })
    ).toEqual({
      signals: ['logs', 'metrics', 'traces', 'docs'],
      indexBySignal: {
        logs: 'logs-billing.otel-default',
        metrics: 'metrics-billing.otel-default',
        traces: 'traces-billing.otel-default',
        docs: 'accounting-2026',
      },
      writePatternsBySignal: {},
    });
    expect(
      getDestinationCreateSpec({
        ...EMPTY_ELASTICSEARCH_DESTINATION_FORM,
        auto: false,
        docsIndex: 'accounting-2026',
      })
    ).toEqual({
      signals: ['docs'],
      indexBySignal: { docs: 'accounting-2026' },
      writePatternsBySignal: {},
    });
  });

  it('reads telemetry-scoped config, preferring a scoped entry over an unscoped one', () => {
    const [destination] = getConfiguredDestinations({
      ...storedUnit,
      unit: {
        ...storedUnit.unit,
        destinations: [
          {
            id: 'es-mixed',
            name: 'Mixed',
            description: 'Mixed routing',
            type: 'elasticsearch',
            supported_telemetry: ['logs', 'metrics', 'traces'],
            config: [
              { name: 'index', value: 'logs-shared-default' },
              { name: 'index', telemetry: ['metrics'], value: 'metrics-app-default' },
              { name: 'write_patterns', telemetry: ['traces'], value: ['traces-billing-*'] },
            ],
          },
        ],
      },
    });

    expect(destination).toEqual({
      id: 'es-mixed',
      name: 'Mixed',
      description: 'Mixed routing',
      type: 'elasticsearch',
      signals: ['logs', 'metrics', 'traces'],
      mode: 'static',
      indexBySignal: {
        logs: 'logs-shared-default',
        metrics: 'metrics-app-default',
        traces: 'logs-shared-default',
      },
      writePatternsBySignal: { traces: ['traces-billing-*'] },
    });
    if (destination.type !== 'elasticsearch') {
      throw new Error('Expected an Elasticsearch destination');
    }
    expect(getDestinationIndices(destination)).toEqual([
      'logs-shared-default',
      'metrics-app-default',
    ]);
    // A static index is where documents go, so it wins over write_patterns of the same signal.
    expect(getSignalTargetsWritePatterns(destination)).toEqual([
      'logs-shared-default',
      'metrics-app-default',
      'metrics-app.prometheus-default',
    ]);
  });

  it('resolves each signal of an API-written mix of index and write_patterns', () => {
    const [destination] = getConfiguredDestinations({
      ...storedUnit,
      unit: {
        ...storedUnit.unit,
        destinations: [
          {
            id: 'es-api',
            name: 'API',
            type: 'elasticsearch',
            supported_telemetry: ['logs', 'metrics', 'traces'],
            config: [
              { name: 'index', telemetry: ['logs'], value: 'logs-app.otel-default' },
              { name: 'write_patterns', telemetry: ['logs'], value: ['logs-app.otel-*'] },
              { name: 'write_patterns', telemetry: ['metrics'], value: ['metrics-app-*'] },
            ],
          },
        ],
      },
    });
    if (destination.type !== 'elasticsearch') {
      throw new Error('Expected an Elasticsearch destination');
    }
    expect(destination.mode).toBe('static');
    expect(getSignalTargetsWritePatterns(destination)).toEqual([
      'logs-app.otel-default',
      'metrics-app-*',
      'traces-*-*',
    ]);
  });

  it('treats a missing index as auto and expands that signal write pattern', () => {
    const destinations = getConfiguredDestinations({
      ...storedUnit,
      unit: {
        ...storedUnit.unit,
        destinations: [
          {
            id: 'es-auto',
            name: 'Auto logs',
            type: 'elasticsearch',
            supported_telemetry: ['logs'],
          },
        ],
      },
    });

    expect(destinations).toEqual([
      {
        id: 'es-auto',
        name: 'Auto logs',
        description: undefined,
        type: 'elasticsearch',
        signals: ['logs'],
        mode: 'auto',
        indexBySignal: {},
        writePatternsBySignal: {},
      },
    ]);
    const [destination] = destinations;
    if (destination.type !== 'elasticsearch') {
      throw new Error('Expected an Elasticsearch destination');
    }
    expect(getSignalTargetsWritePatterns(destination)).toEqual(['logs-*-*']);
  });

  it('resolves write patterns per signal from write_patterns, then index, then auto', () => {
    expect(
      getSignalTargetsWritePatterns({
        signals: ['logs', 'metrics', 'traces'],
        indexBySignal: { metrics: 'metrics-app-default' },
        writePatternsBySignal: { logs: ['logs-billing-*'] },
      })
    ).toEqual([
      'logs-billing-*',
      'metrics-app-default',
      'metrics-app.prometheus-default',
      'traces-*-*',
    ]);
  });

  it('requires auto write patterns to be lowercase signal-dataset-namespace globs', () => {
    expect(validateAutoWritePattern('logs', 'logs-*-*')).toBeUndefined();
    expect(validateAutoWritePattern('logs', 'logs-billing-*')).toBeUndefined();
    expect(validateAutoWritePattern('logs', 'logs-bill*-prod*')).toBeUndefined();
    expect(validateAutoWritePattern('metrics', 'metrics-billing-*')).toBeUndefined();
    expect(validateAutoWritePattern('logs', 'metrics-billing-*')).toBe('signalPattern');
    expect(validateAutoWritePattern('logs', 'foo-billing-*')).toBe('signalPattern');
    expect(validateAutoWritePattern('logs', 'logs-')).toBe('signalPattern');
    expect(validateAutoWritePattern('logs', 'logs-*')).toBe('signalPattern');
    expect(validateAutoWritePattern('logs', 'logs-billing*')).toBe('signalPattern');
    expect(validateAutoWritePattern('logs', 'logs--*')).toBe('signalPattern');
    expect(validateAutoWritePattern('logs', 'logs-billing-')).toBe('signalPattern');
    expect(validateAutoWritePattern('logs', 'logs-*-*-*')).toBe('signalPattern');
    expect(validateAutoWritePattern('logs', 'logs-*-*-*-*-*')).toBe('signalPattern');
    expect(validateAutoWritePattern('logs', 'logs-billing-prod-*')).toBe('signalPattern');
    expect(validateAutoWritePattern('logs', 'Logs-billing-*')).toBe('uppercase');
    expect(validateAutoWritePattern('logs', 'logs-billing,prod-*')).toBe('invalidCharacter');
  });

  it('rejects an auto write pattern over 255 UTF-8 bytes', () => {
    expect(validateAutoWritePattern('logs', `logs-${'a'.repeat(248)}-*`)).toBeUndefined();
    expect(validateAutoWritePattern('logs', `logs-${'a'.repeat(249)}-*`)).toBe('tooLong');
    expect(validateAutoWritePattern('logs', `logs-${'é'.repeat(124)}-*`)).toBeUndefined();
    expect(validateAutoWritePattern('logs', `logs-${'é'.repeat(124)}a-*`)).toBe('tooLong');
  });
});

describe('docs targets', () => {
  it('accepts any valid static name as a docs index', () => {
    expect(validateFreeFormIndexName('accounting-2026')).toBeUndefined();
    expect(validateFreeFormIndexName('logs-orders')).toBeUndefined();
    expect(validateFreeFormIndexName('  ')).toBeUndefined();
  });

  it('rejects docs index names the transpiler rejects', () => {
    expect(validateFreeFormIndexName('acc-{{x}}')).toBe('template');
    expect(validateFreeFormIndexName('acc-${x}')).toBe('template');
    expect(validateFreeFormIndexName('acc*')).toBe('invalidCharacter');
    expect(validateFreeFormIndexName('acc\tx')).toBe('invalidCharacter');
    expect(validateFreeFormIndexName('acc\u0007x')).toBe('invalidCharacter');
    expect(validateFreeFormIndexName('Accounting')).toBe('uppercase');
    expect(validateFreeFormIndexName('_acc')).toBe('invalidName');
    expect(validateFreeFormIndexName('..')).toBe('invalidName');
    expect(validateFreeFormIndexName('a'.repeat(256))).toBe('invalidName');
  });

  it('rejects a docs index that starts with a dot', () => {
    expect(validateFreeFormIndexName('.accounting')).toBe('invalidName');
  });

  it('accepts docs write patterns under the three prefixes', () => {
    expect(validateDocsWritePattern('logs-orders-*')).toBeUndefined();
    expect(validateDocsWritePattern('metrics-*')).toBeUndefined();
    expect(validateDocsWritePattern(' traces-x ')).toBeUndefined();
  });

  it('rejects docs write patterns outside the prefixes or with invalid input', () => {
    expect(validateDocsWritePattern('accounting-*')).toBe('docsPrefix');
    expect(validateDocsWritePattern('logs*')).toBe('docsPrefix');
    expect(validateDocsWritePattern('Logs-orders-*')).toBe('uppercase');
    expect(validateDocsWritePattern('logs-a b')).toBe('invalidCharacter');
    expect(validateDocsWritePattern('logs-a\u0007')).toBe('invalidCharacter');
    expect(validateDocsWritePattern('logs-{{x}}')).toBe('template');
  });

  it('rejects a docs write pattern over 255 UTF-8 bytes', () => {
    expect(validateDocsWritePattern(`logs-${'a'.repeat(250)}`)).toBeUndefined();
    expect(validateDocsWritePattern(`logs-${'a'.repeat(251)}`)).toBe('tooLong');
    expect(validateDocsWritePattern(`logs-${'é'.repeat(124)}a*`)).toBeUndefined();
    expect(validateDocsWritePattern(`logs-${'é'.repeat(125)}*`)).toBe('tooLong');
  });
});

describe('S3', () => {
  const s3Input = {
    id: 's3-archive',
    name: 'S3 archive',
    region: 'eu-west-1',
    bucket: 'demo-bucket',
    prefix: '',
  };

  it('builds an S3 node with credential references and no prefix entry when empty', () => {
    expect(createS3UnitDestination(s3Input)).toEqual({
      id: 's3-archive',
      name: 'S3 archive',
      type: 's3',
      supported_telemetry: ['logs', 'metrics', 'traces', 'docs'],
      config: [
        { name: 'bucket', value: 'demo-bucket' },
        { name: 'region', value: 'eu-west-1' },
        { name: 'access_key_id', value: { credential: 's3-archive-access-key-id' } },
        { name: 'secret_access_key', value: { credential: 's3-archive-secret-access-key' } },
      ],
    });
  });

  it.each([
    [
      'credential references',
      { credential: 's3-archive-access-key-id' },
      { credential: 's3-archive-secret-access-key' },
    ],
    ['plain strings', 'AKIAEXAMPLE', 'wJalrXUtnFEMI'],
  ])('maps a stored S3 node with %s without exposing keys', (_, accessKeyId, secretAccessKey) => {
    const unit = withUnitDestinations(storedUnit, [
      {
        id: 's3-archive',
        name: 'S3 archive',
        type: 's3',
        supported_telemetry: ['logs', 'metrics', 'traces'],
        config: [
          { name: 'bucket', value: 'demo-bucket' },
          { name: 'region', value: 'eu-west-1' },
          { name: 'access_key_id', value: accessKeyId },
          { name: 'secret_access_key', value: secretAccessKey },
        ],
      },
    ]);
    const [viewModel] = getConfiguredDestinations(unit);
    expect(viewModel).toEqual({
      id: 's3-archive',
      name: 'S3 archive',
      type: 's3',
      signals: ['logs', 'metrics', 'traces'],
      bucket: 'demo-bucket',
      region: 'eu-west-1',
      prefix: undefined,
    });
    const serialized = JSON.stringify(viewModel);
    expect(serialized).not.toContain('access-key');
    expect(serialized).not.toContain('AKIAEXAMPLE');
    expect(serialized).not.toContain('wJalrXUtnFEMI');
  });

  it('round-trips a prefix through the S3 node', () => {
    const node = createS3UnitDestination({ ...s3Input, prefix: 'archive/' });
    expect(toS3DestinationViewModel(node).prefix).toBe('archive/');
  });

  it('builds a role ARN node with no key entries and no credential reference', () => {
    const roleArn = 'arn:aws:iam::627286350134:role/streams-onweek-s3-writer';
    const node = createS3UnitDestination({ ...s3Input, prefix: 'role-arn-onweek', roleArn });
    expect(node.config).toEqual([
      { name: 'bucket', value: 'demo-bucket' },
      { name: 'region', value: 'eu-west-1' },
      { name: 'prefix', value: 'role-arn-onweek' },
      { name: 'role_arn', value: roleArn },
    ]);
    expect(JSON.stringify(node)).not.toContain('credential');
  });

  it('reads the role ARN into the view model, and none for a keys node', () => {
    const roleArn = 'arn:aws:iam::123456789012:role/name';
    expect(toS3DestinationViewModel(createS3UnitDestination({ ...s3Input, roleArn })).roleArn).toBe(
      roleArn
    );
    expect(toS3DestinationViewModel(createS3UnitDestination(s3Input))).not.toHaveProperty(
      'roleArn'
    );
  });
});

describe('composeOtelIndex', () => {
  it('builds the otel data stream name from trimmed parts', () => {
    expect(composeOtelIndex('metrics', { dataset: ' billing ', namespace: ' default ' })).toBe(
      'metrics-billing.otel-default'
    );
  });

  it('is empty without a dataset, so the signal is not sent', () => {
    expect(composeOtelIndex('logs', { dataset: ' ', namespace: 'prod' })).toBe('');
  });
});

describe('validateOtelName', () => {
  it.each([
    [{ dataset: '', namespace: '' }, undefined],
    [{ dataset: '  ', namespace: 'a b' }, undefined],
    [{ dataset: 'billing', namespace: 'default' }, undefined],
    [{ dataset: ' billing ', namespace: ' prod ' }, undefined],
    [{ dataset: 'billing.otel', namespace: 'default' }, 'typeSuffix'],
    [{ dataset: 'billing', namespace: ' ' }, 'namespaceRequired'],
    [{ dataset: 'my-app', namespace: 'default' }, 'hyphen'],
    [{ dataset: 'billing', namespace: 'a b' }, 'invalidCharacter'],
  ])('%j -> %s', (name, expected) => {
    expect(validateOtelName(name)).toBe(expected);
  });
});
