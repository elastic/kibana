/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import {
  canSubmitDestinationForm,
  getDestinationCreationFormErrors,
  getVisibleDestinationFormErrors,
  validateRemoteEndpoint,
} from './destination_form';
import { composeOtelIndex, validateFreeFormIndexName } from './destination_models';
import {
  EMPTY_ELASTICSEARCH_DESTINATION_FORM,
  EMPTY_REMOTE_ELASTICSEARCH_DESTINATION_FORM,
  EMPTY_S3_DESTINATION_FORM,
  EMPTY_STATIC_NAMES,
  REMOTE_ELASTICSEARCH_TYPE,
  type DestinationCreationFormData,
  type RemoteElasticsearchDestinationFormData,
  type StaticNames,
} from './types';

const unitDefinition: StreamsUnit.GetResponse = {
  unit: {
    sources: [],
    destinations: [],
    pipelines: [],
  },
  ui_metadata: {},
};

/** Fixed name parts and the indices the form composes from them. */
const fixedNames = (names: Partial<StaticNames>) => {
  const staticNames = { ...EMPTY_STATIC_NAMES, ...names };
  return {
    staticNames,
    logsIndex: composeOtelIndex('logs', staticNames.logs),
    metricsIndex: composeOtelIndex('metrics', staticNames.metrics),
    tracesIndex: composeOtelIndex('traces', staticNames.traces),
  };
};

const app = { dataset: 'app', namespace: 'default' };

const elasticsearchForm = (
  elasticsearch: Partial<typeof EMPTY_ELASTICSEARCH_DESTINATION_FORM>
): DestinationCreationFormData => ({
  storageKind: 'local_elasticsearch',
  s3: { ...EMPTY_S3_DESTINATION_FORM },
  remoteElasticsearch: { ...EMPTY_REMOTE_ELASTICSEARCH_DESTINATION_FORM },
  destinationName: 'Orders',
  description: '',
  elasticsearch: { ...EMPTY_ELASTICSEARCH_DESTINATION_FORM, ...elasticsearch },
});

describe('destination form', () => {
  it('allows auto mode without an index', () => {
    const formData = {
      storageKind: 'local_elasticsearch' as const,
      s3: { ...EMPTY_S3_DESTINATION_FORM },
      remoteElasticsearch: { ...EMPTY_REMOTE_ELASTICSEARCH_DESTINATION_FORM },
      destinationName: 'Application logs',
      description: '',
      elasticsearch: { ...EMPTY_ELASTICSEARCH_DESTINATION_FORM },
    };

    expect(getDestinationCreationFormErrors({ formData, unitDefinition })).toEqual({
      destinationName: undefined,
    });
    expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(true);
  });

  it('requires at least one static index when auto is off', () => {
    const formData = {
      storageKind: 'local_elasticsearch' as const,
      s3: { ...EMPTY_S3_DESTINATION_FORM },
      remoteElasticsearch: { ...EMPTY_REMOTE_ELASTICSEARCH_DESTINATION_FORM },
      destinationName: 'Application logs',
      description: '',
      elasticsearch: { ...EMPTY_ELASTICSEARCH_DESTINATION_FORM, auto: false },
    };

    expect(getDestinationCreationFormErrors({ formData, unitDefinition }).staticIndexes).toBe(
      'required'
    );
    expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(false);
  });

  it('rejects templated static indexes', () => {
    const formData = {
      storageKind: 'local_elasticsearch' as const,
      s3: { ...EMPTY_S3_DESTINATION_FORM },
      remoteElasticsearch: { ...EMPTY_REMOTE_ELASTICSEARCH_DESTINATION_FORM },
      destinationName: 'Templated logs',
      description: '',
      elasticsearch: {
        ...EMPTY_ELASTICSEARCH_DESTINATION_FORM,
        auto: false,
        ...fixedNames({ logs: { dataset: '{{data_stream.dataset}}', namespace: 'default' } }),
      },
    };

    expect(getDestinationCreationFormErrors({ formData, unitDefinition }).logsIndex).toBe(
      'template'
    );
    expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(false);
  });

  it('rejects a dataset with a hyphen', () => {
    const formData = {
      storageKind: 'local_elasticsearch' as const,
      s3: { ...EMPTY_S3_DESTINATION_FORM },
      remoteElasticsearch: { ...EMPTY_REMOTE_ELASTICSEARCH_DESTINATION_FORM },
      destinationName: 'My app',
      description: '',
      elasticsearch: {
        ...EMPTY_ELASTICSEARCH_DESTINATION_FORM,
        auto: false,
        ...fixedNames({ logs: { dataset: 'my-app', namespace: 'default' } }),
      },
    };

    expect(getDestinationCreationFormErrors({ formData, unitDefinition }).logsIndex).toBe('hyphen');
    expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(false);
  });

  it('requires at least one dataset when only namespaces are filled', () => {
    const formData = elasticsearchForm({
      auto: false,
      ...fixedNames({ logs: { dataset: ' ', namespace: 'prod' } }),
    });

    expect(getDestinationCreationFormErrors({ formData, unitDefinition })).toEqual({
      destinationName: undefined,
      staticIndexes: 'required',
    });
  });

  it('allows All-composed static indexes', () => {
    const formData = {
      storageKind: 'local_elasticsearch' as const,
      s3: { ...EMPTY_S3_DESTINATION_FORM },
      remoteElasticsearch: { ...EMPTY_REMOTE_ELASTICSEARCH_DESTINATION_FORM },
      destinationName: 'Application',
      description: '',
      elasticsearch: {
        ...EMPTY_ELASTICSEARCH_DESTINATION_FORM,
        auto: false,
        ...fixedNames({ logs: app, metrics: app, traces: app }),
      },
    };

    expect(getDestinationCreationFormErrors({ formData, unitDefinition })).toEqual({
      destinationName: undefined,
    });
    expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(true);
  });

  it('allows a single valid static logs index', () => {
    const formData = {
      storageKind: 'local_elasticsearch' as const,
      s3: { ...EMPTY_S3_DESTINATION_FORM },
      remoteElasticsearch: { ...EMPTY_REMOTE_ELASTICSEARCH_DESTINATION_FORM },
      destinationName: 'Application logs',
      description: '',
      elasticsearch: {
        ...EMPTY_ELASTICSEARCH_DESTINATION_FORM,
        auto: false,
        ...fixedNames({ logs: app }),
      },
    };

    expect(getDestinationCreationFormErrors({ formData, unitDefinition })).toEqual({
      destinationName: undefined,
    });
    expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(true);
  });

  it('rejects a name that already exists for a signal being created', () => {
    const existingUnit: StreamsUnit.GetResponse = {
      unit: {
        sources: [],
        destinations: [
          {
            id: 'app-logs',
            name: 'Application',
            type: 'elasticsearch',
            supported_telemetry: ['logs'],
            config: [{ name: 'index', value: 'logs-app-default' }],
          },
        ],
        pipelines: [],
      },
      ui_metadata: {},
    };
    const formData = {
      storageKind: 'local_elasticsearch' as const,
      s3: { ...EMPTY_S3_DESTINATION_FORM },
      remoteElasticsearch: { ...EMPTY_REMOTE_ELASTICSEARCH_DESTINATION_FORM },
      destinationName: 'Application',
      description: '',
      elasticsearch: {
        ...EMPTY_ELASTICSEARCH_DESTINATION_FORM,
        auto: false,
        ...fixedNames({ logs: app, metrics: app }),
      },
    };

    expect(
      getDestinationCreationFormErrors({ formData, unitDefinition: existingUnit }).destinationName
    ).toBe('duplicate');
    expect(
      getDestinationCreationFormErrors({
        formData: {
          ...formData,
          elasticsearch: { ...formData.elasticsearch, ...fixedNames({ metrics: app }) },
        },
        unitDefinition: existingUnit,
      }).destinationName
    ).toBeUndefined();
  });

  it('rejects a name whose local API key credential is already referenced', () => {
    const existingUnit: StreamsUnit.GetResponse = {
      ...unitDefinition,
      unit: {
        ...unitDefinition.unit,
        destinations: [
          {
            id: 'es-prod',
            type: 'elasticsearch',
            supported_telemetry: ['logs'],
            config: [
              {
                name: 'api_key',
                value: { credential: 'streams-full-dev-api-key' },
              },
            ],
          },
          {
            id: 'es-dev',
            type: 'elasticsearch',
            supported_telemetry: ['logs'],
            config: [
              {
                name: 'api_key',
                value: { credential: 'streams-full-dev-api-key' },
              },
            ],
          },
        ],
      },
    };
    const formData = {
      ...elasticsearchForm({}),
      destinationName: 'Streams full dev',
    };

    expect(
      getDestinationCreationFormErrors({ formData, unitDefinition: existingUnit }).destinationName
    ).toBe('credentialConflict');
    expect(canSubmitDestinationForm({ formData, unitDefinition: existingUnit })).toBe(false);
  });

  it('rejects a name whose local API key credential exceeds 256 characters', () => {
    const formData = {
      ...elasticsearchForm({}),
      destinationName: 'a'.repeat(249),
    };

    expect(getDestinationCreationFormErrors({ formData, unitDefinition }).destinationName).toBe(
      'tooLong'
    );
    expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(false);
  });

  it('allows custom auto write patterns for the selected signals', () => {
    const formData = {
      storageKind: 'local_elasticsearch' as const,
      s3: { ...EMPTY_S3_DESTINATION_FORM },
      remoteElasticsearch: { ...EMPTY_REMOTE_ELASTICSEARCH_DESTINATION_FORM },
      destinationName: 'Billing',
      description: '',
      elasticsearch: {
        ...EMPTY_ELASTICSEARCH_DESTINATION_FORM,
        useCustomWritePatterns: true,
        customSignals: ['logs' as const, 'metrics' as const],
        logsIndex: 'logs-billing-*',
        metricsIndex: 'metrics-billing-*',
      },
    };

    expect(getDestinationCreationFormErrors({ formData, unitDefinition })).toEqual({
      destinationName: undefined,
    });
    expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(true);
  });

  it('requires a signal and a pattern for every selected signal in custom auto mode', () => {
    const formData = {
      storageKind: 'local_elasticsearch' as const,
      s3: { ...EMPTY_S3_DESTINATION_FORM },
      remoteElasticsearch: { ...EMPTY_REMOTE_ELASTICSEARCH_DESTINATION_FORM },
      destinationName: 'Billing',
      description: '',
      elasticsearch: { ...EMPTY_ELASTICSEARCH_DESTINATION_FORM, useCustomWritePatterns: true },
    };

    expect(getDestinationCreationFormErrors({ formData, unitDefinition }).customSignals).toBe(
      'required'
    );
    expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(false);

    const withSignal = {
      ...formData,
      elasticsearch: { ...formData.elasticsearch, customSignals: ['traces' as const] },
    };
    expect(getDestinationCreationFormErrors({ formData: withSignal, unitDefinition })).toEqual({
      destinationName: undefined,
      tracesIndex: 'required',
    });
    expect(canSubmitDestinationForm({ formData: withSignal, unitDefinition })).toBe(false);
  });

  it('ignores patterns of unselected signals in custom auto mode', () => {
    const formData = {
      storageKind: 'local_elasticsearch' as const,
      s3: { ...EMPTY_S3_DESTINATION_FORM },
      remoteElasticsearch: { ...EMPTY_REMOTE_ELASTICSEARCH_DESTINATION_FORM },
      destinationName: 'Billing',
      description: '',
      elasticsearch: {
        ...EMPTY_ELASTICSEARCH_DESTINATION_FORM,
        useCustomWritePatterns: true,
        customSignals: ['logs' as const],
        logsIndex: 'logs-billing-*',
        metricsIndex: 'not-a-pattern',
      },
    };

    expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(true);
  });

  it.each(['billing-*', 'logs-billing*', 'metrics-billing-*'])(
    'rejects auto logs write target %s that does not match logs-*-*',
    (logsIndex) => {
      const formData = {
        storageKind: 'local_elasticsearch' as const,
        s3: { ...EMPTY_S3_DESTINATION_FORM },
        remoteElasticsearch: { ...EMPTY_REMOTE_ELASTICSEARCH_DESTINATION_FORM },
        destinationName: 'Billing',
        description: '',
        elasticsearch: {
          ...EMPTY_ELASTICSEARCH_DESTINATION_FORM,
          useCustomWritePatterns: true,
          customSignals: ['logs' as const],
          logsIndex,
        },
      };

      expect(getDestinationCreationFormErrors({ formData, unitDefinition }).logsIndex).toBe(
        'signalPattern'
      );
      expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(false);
    }
  );
  describe('docs targets', () => {
    it('requires a docs write pattern once docs is selected', () => {
      const formData = elasticsearchForm({ useCustomWritePatterns: true, customSignals: ['docs'] });

      expect(getDestinationCreationFormErrors({ formData, unitDefinition }).docsWritePatterns).toBe(
        'required'
      );
      expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(false);
    });

    it('marks each invalid docs write pattern on its own', () => {
      const formData = elasticsearchForm({
        useCustomWritePatterns: true,
        customSignals: ['docs'],
        docsWritePatterns: ['logs-orders-*', 'accounting-*', 'Logs-x-*'],
      });

      expect(
        getDestinationCreationFormErrors({ formData, unitDefinition }).docsWritePatterns
      ).toEqual([
        { pattern: 'accounting-*', error: 'docsPrefix' },
        { pattern: 'Logs-x-*', error: 'uppercase' },
      ]);
    });

    const docsPatterns = (count: number) =>
      Array.from({ length: count }, (_, index) => `logs-orders${index}-*`);

    it('accepts 32 write patterns across OTel and docs', () => {
      const formData = elasticsearchForm({
        useCustomWritePatterns: true,
        customSignals: ['logs', 'docs'],
        logsIndex: 'logs-billing-*',
        docsWritePatterns: docsPatterns(31),
      });

      expect(
        getDestinationCreationFormErrors({ formData, unitDefinition }).docsWritePatterns
      ).toBeUndefined();
      expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(true);
    });

    it('rejects 33 write patterns across OTel and docs', () => {
      const formData = elasticsearchForm({
        useCustomWritePatterns: true,
        customSignals: ['logs', 'docs'],
        logsIndex: 'logs-billing-*',
        docsWritePatterns: docsPatterns(32),
      });

      expect(getDestinationCreationFormErrors({ formData, unitDefinition }).docsWritePatterns).toBe(
        'tooMany'
      );
      expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(false);
    });

    it('marks a docs write pattern over 255 UTF-8 bytes', () => {
      const longPattern = `logs-${'a'.repeat(251)}`;
      const formData = elasticsearchForm({
        useCustomWritePatterns: true,
        customSignals: ['docs'],
        docsWritePatterns: [`logs-${'a'.repeat(250)}`, longPattern],
      });

      expect(
        getDestinationCreationFormErrors({ formData, unitDefinition }).docsWritePatterns
      ).toEqual([{ pattern: longPattern, error: 'tooLong' }]);
    });

    it('accepts a fixed destination with only a docs index', () => {
      const formData = elasticsearchForm({ auto: false, docsIndex: 'accounting-2026' });
      const errors = getDestinationCreationFormErrors({ formData, unitDefinition });

      expect(errors.staticIndexes).toBeUndefined();
      expect(errors.docsIndex).toBeUndefined();
      expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(true);
    });

    it('rejects an invalid docs index', () => {
      const formData = elasticsearchForm({ auto: false, docsIndex: 'Acc' });

      expect(getDestinationCreationFormErrors({ formData, unitDefinition }).docsIndex).toBe(
        'uppercase'
      );
    });
  });
});

describe('S3', () => {
  const s3Form = (overrides: Partial<typeof EMPTY_S3_DESTINATION_FORM>) => ({
    storageKind: 'external_storage' as const,
    destinationName: 'S3 archive',
    description: '',
    elasticsearch: { ...EMPTY_ELASTICSEARCH_DESTINATION_FORM },
    remoteElasticsearch: { ...EMPTY_REMOTE_ELASTICSEARCH_DESTINATION_FORM },
    s3: {
      ...EMPTY_S3_DESTINATION_FORM,
      region: 'eu-west-1',
      bucket: 'demo-bucket',
      accessKeyId: 'AKIA',
      secretAccessKey: 'shh',
      ...overrides,
    },
  });

  it('requires region, bucket, access key id and secret access key after trim', () => {
    const formData = s3Form({ region: '  ', bucket: '', accessKeyId: ' ', secretAccessKey: '' });
    const errors = getDestinationCreationFormErrors({ formData, unitDefinition });
    expect(errors).toMatchObject({
      region: 'required',
      bucket: 'required',
      accessKeyId: 'required',
      secretAccessKey: 'required',
    });
    expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(false);
  });

  it('rejects a bucket outside 3 to 63 characters', () => {
    expect(
      getDestinationCreationFormErrors({ formData: s3Form({ bucket: 'ab' }), unitDefinition })
        .bucket
    ).toBe('invalid');
    expect(
      getDestinationCreationFormErrors({
        formData: s3Form({ bucket: 'a'.repeat(64) }),
        unitDefinition,
      }).bucket
    ).toBe('invalid');
  });

  it('leaves prefix optional and can submit', () => {
    const formData = s3Form({ prefix: '' });
    expect(getDestinationCreationFormErrors({ formData, unitDefinition })).toEqual({
      destinationName: undefined,
    });
    expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(true);
  });

  it('rejects a name whose credential name would exceed 256 characters', () => {
    const formData = { ...s3Form({}), destinationName: 'a'.repeat(240) };
    expect(getDestinationCreationFormErrors({ formData, unitDefinition }).destinationName).toBe(
      'tooLong'
    );
  });

  it('checks the credential name length against the id a re-create gets after Undo', () => {
    const name = 'a'.repeat(238);
    const formData = { ...s3Form({}), destinationName: name };
    expect(getDestinationCreationFormErrors({ formData, unitDefinition }).destinationName).toBe(
      undefined
    );
    expect(
      getDestinationCreationFormErrors({ formData, unitDefinition, reservedIds: [name] })
        .destinationName
    ).toBe('tooLong');
    expect(canSubmitDestinationForm({ formData, unitDefinition, reservedIds: [name] })).toBe(false);
  });

  it('rejects a name whose credential name is already referenced in the unit', () => {
    const unit: StreamsUnit.GetResponse = {
      ...unitDefinition,
      unit: {
        ...unitDefinition.unit,
        sources: [
          {
            id: 'src',
            type: 'otlp',
            supported_telemetry: ['logs'],
            config: [{ name: 'token', value: { credential: 's3-archive-access-key-id' } }],
          },
        ],
      },
    };
    expect(
      getDestinationCreationFormErrors({ formData: s3Form({}), unitDefinition: unit })
        .destinationName
    ).toBe('credentialConflict');
  });

  it('reports a duplicate S3 name against any signal', () => {
    const unit: StreamsUnit.GetResponse = {
      ...unitDefinition,
      unit: {
        ...unitDefinition.unit,
        destinations: [
          {
            id: 's3-archive',
            name: 'S3 archive',
            type: 'elasticsearch',
            supported_telemetry: ['traces'],
          },
        ],
      },
    };
    expect(
      getDestinationCreationFormErrors({ formData: s3Form({}), unitDefinition: unit })
        .destinationName
    ).toBe('duplicate');
  });

  it('frees the name of a destination removed on the Map, but not its credential names', () => {
    const merged: StreamsUnit.GetResponse = {
      ...unitDefinition,
      unit: {
        ...unitDefinition.unit,
        destinations: [
          {
            id: 's3-archive',
            name: 'S3 archive',
            type: 'elasticsearch',
            supported_telemetry: ['traces'],
          },
        ],
      },
    };
    const withRemovedSource: StreamsUnit.GetResponse = {
      ...unitDefinition,
      unit: {
        ...unitDefinition.unit,
        sources: [
          {
            id: 'src',
            type: 'otlp',
            supported_telemetry: ['logs'],
            config: [{ name: 'token', value: { credential: 's3-archive-access-key-id' } }],
          },
        ],
      },
    };
    const formData = s3Form({});

    expect(
      getDestinationCreationFormErrors({
        formData,
        unitDefinition: merged,
        mapUnitDefinition: unitDefinition,
      }).destinationName
    ).toBeUndefined();
    expect(
      canSubmitDestinationForm({
        formData,
        unitDefinition: merged,
        mapUnitDefinition: unitDefinition,
      })
    ).toBe(true);
    expect(
      getDestinationCreationFormErrors({
        formData,
        unitDefinition: withRemovedSource,
        mapUnitDefinition: unitDefinition,
      }).destinationName
    ).toBe('credentialConflict');
  });

  describe('role ARN', () => {
    const roleForm = (roleArn: string) =>
      s3Form({ authMethod: 'role_arn', roleArn, accessKeyId: '', secretAccessKey: '' });

    it('needs a role ARN after trim and does not need the keys', () => {
      const formData = roleForm('  ');
      const errors = getDestinationCreationFormErrors({ formData, unitDefinition });
      expect(errors.roleArn).toBe('required');
      expect(errors.accessKeyId).toBeUndefined();
      expect(errors.secretAccessKey).toBeUndefined();
      expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(false);
    });

    it.each([
      'arn:aws:iam::12345:role/x',
      'arn:aws:s3:::bucket',
      'arn:aws:iam::123456789012:user/x',
    ])('rejects %s', (roleArn) => {
      expect(
        getDestinationCreationFormErrors({ formData: roleForm(roleArn), unitDefinition }).roleArn
      ).toBe('invalid');
    });

    it.each([
      'arn:aws:iam::627286350134:role/streams-onweek-s3-writer',
      'arn:aws-cn:iam::123456789012:role/path/name',
    ])('accepts %s with empty keys and can submit', (roleArn) => {
      const formData = roleForm(` ${roleArn} `);
      expect(getDestinationCreationFormErrors({ formData, unitDefinition })).toEqual({
        destinationName: undefined,
      });
      expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(true);
    });

    it('checks no credential names, so a name the keys path rejects is fine', () => {
      const unit: StreamsUnit.GetResponse = {
        ...unitDefinition,
        unit: {
          ...unitDefinition.unit,
          sources: [
            {
              id: 'src',
              type: 'otlp',
              supported_telemetry: ['logs'],
              config: [{ name: 'token', value: { credential: 's3-archive-access-key-id' } }],
            },
          ],
        },
      };
      const roleArn = 'arn:aws:iam::123456789012:role/name';
      expect(
        getDestinationCreationFormErrors({ formData: roleForm(roleArn), unitDefinition: unit })
          .destinationName
      ).toBeUndefined();
      expect(
        getDestinationCreationFormErrors({
          formData: { ...roleForm(roleArn), destinationName: 'a'.repeat(240) },
          unitDefinition,
        }).destinationName
      ).toBeUndefined();
    });

    it('validates the keys when access keys is selected, whatever role ARN was typed', () => {
      const errors = getDestinationCreationFormErrors({
        formData: s3Form({
          authMethod: 'access_keys',
          roleArn: 'not an arn',
          accessKeyId: '',
          secretAccessKey: '',
        }),
        unitDefinition,
      });
      expect(errors).toMatchObject({ accessKeyId: 'required', secretAccessKey: 'required' });
      expect(errors.roleArn).toBeUndefined();
    });

    it('reveals the role ARN error once its field is touched', () => {
      expect(
        getVisibleDestinationFormErrors({
          errors: { roleArn: 'invalid', accessKeyId: 'required' },
          touchedFields: { s3: { roleArn: true } },
          isSubmitted: false,
        })
      ).toEqual({ roleArn: 'invalid' });
    });
  });
});

describe('getVisibleDestinationFormErrors', () => {
  const errors = {
    destinationName: 'required',
    staticIndexes: 'required',
    logsIndex: 'uppercase',
    region: 'required',
  } as const;

  it('only shows the errors of touched fields', () => {
    expect(
      getVisibleDestinationFormErrors({
        errors,
        touchedFields: { elasticsearch: { logsIndex: true } },
        isSubmitted: false,
      })
    ).toEqual({ staticIndexes: 'required', logsIndex: 'uppercase' });
  });

  it('shows every error once the form was submitted', () => {
    expect(
      getVisibleDestinationFormErrors({ errors, touchedFields: {}, isSubmitted: true })
    ).toEqual(errors);
  });

  it('keeps the other errors hidden while their fields are still being typed', () => {
    expect(
      getVisibleDestinationFormErrors({
        errors,
        touchedFields: {},
        dirtyFields: { elasticsearch: { logsIndex: true }, s3: { region: true } },
        isSubmitted: false,
      })
    ).toEqual({});
  });
});

describe('validateRemoteEndpoint', () => {
  it.each([
    'https://es.example.com',
    'https://es.example.com:9243',
    'https://proxy.example.com/es/',
    'https://10.0.0.1:443',
    'https://proxy.example.com/es%20prod/',
  ])('accepts %s', (endpoint) => {
    expect(validateRemoteEndpoint(endpoint)).toBeUndefined();
  });

  it.each([
    'http://es.example.com',
    'https:example.com',
    'https:/example.com',
    'https://user:pw@es.example.com',
    'https://es.example.com?x=1',
    'https://es.example.com#a',
    'https://es.exa\nmple.com',
    'es.example.com',
    '\thttps://es.example.com',
    'https://es.example.com\\proxy',
    'https://es.example.com/a b',
    '\u00a0https://es.example.com',
    'https://es.exa\u200bmple.com',
    'https://ex\u034fample.com',
    'https://es.example.com:99999',
    'https://es.example.com/%',
    'https://es.example.com/%GG',
    'https://es%41.example.com',
  ])('rejects %j', (endpoint) => {
    expect(validateRemoteEndpoint(endpoint)).toBe('invalid');
  });

  it.each(['', '  '])('is required when blank (%j)', (endpoint) => {
    expect(validateRemoteEndpoint(endpoint)).toBe('required');
  });

  it('trims plain surrounding spaces', () => {
    expect(validateRemoteEndpoint('  https://es.example.com  ')).toBeUndefined();
  });

  it('accepts up to 2048 characters', () => {
    const endpoint = `https://${'a'.repeat(2048 - 'https://'.length - '.com'.length)}.com`;
    expect(endpoint).toHaveLength(2048);
    expect(validateRemoteEndpoint(endpoint)).toBeUndefined();
    expect(validateRemoteEndpoint(`${endpoint}/`)).toBe('invalid');
    expect(validateRemoteEndpoint(`https://${'a'.repeat(2048)}.com`)).toBe('invalid');
  });
});

describe('free-form index validation', () => {
  it('accepts a full name without a signal prefix', () => {
    expect(validateFreeFormIndexName('my-index')).toBeUndefined();
  });

  it('ignores blank and trims plain surrounding spaces', () => {
    expect(validateFreeFormIndexName('')).toBeUndefined();
    expect(validateFreeFormIndexName('  my-index  ')).toBeUndefined();
  });

  it('accepts up to 255 UTF-8 bytes', () => {
    expect(validateFreeFormIndexName('a'.repeat(255))).toBeUndefined();
    expect(validateFreeFormIndexName('a'.repeat(256))).toBe('invalidName');
    expect(validateFreeFormIndexName('\u00e9'.repeat(128))).toBe('invalidName');
  });

  it.each([
    ['{{x}}', 'template'],
    ['logs-${foo}-default', 'template'],
    ['a b', 'invalidCharacter'],
    ['a\u0001b', 'invalidCharacter'],
    ['a\u00a0b', 'invalidCharacter'],
    ['a*b', 'invalidCharacter'],
    ['MyIndex', 'uppercase'],
    ['.ds-my-index', 'invalidName'],
    ['.my-index', 'invalidName'],
  ])('rejects %j as %s', (index, error) => {
    expect(validateFreeFormIndexName(index)).toBe(error);
  });
});

describe('remote Elasticsearch', () => {
  const remoteForm = (
    overrides: Partial<RemoteElasticsearchDestinationFormData> = {},
    destinationName = 'Central'
  ) => ({
    storageKind: 'remote_elasticsearch' as const,
    destinationName,
    description: '',
    elasticsearch: { ...EMPTY_ELASTICSEARCH_DESTINATION_FORM },
    s3: { ...EMPTY_S3_DESTINATION_FORM },
    remoteElasticsearch: {
      ...EMPTY_REMOTE_ELASTICSEARCH_DESTINATION_FORM,
      endpoint: 'https://es.example.com:443',
      apiKey: 'k1',
      ...overrides,
    },
  });

  it('accepts auto with an endpoint and an API key', () => {
    const formData = remoteForm();
    expect(getDestinationCreationFormErrors({ formData, unitDefinition })).toEqual({
      destinationName: undefined,
    });
    expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(true);
  });

  it('requires the endpoint and the API key after trim', () => {
    const formData = remoteForm({ endpoint: '  ', apiKey: ' ' });
    expect(getDestinationCreationFormErrors({ formData, unitDefinition })).toMatchObject({
      endpoint: 'required',
      apiKey: 'required',
    });
    expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(false);
  });

  it('does not validate the local or S3 slices', () => {
    const formData = {
      ...remoteForm(),
      elasticsearch: { ...EMPTY_ELASTICSEARCH_DESTINATION_FORM, auto: false },
    };
    expect(getDestinationCreationFormErrors({ formData, unitDefinition })).toEqual({
      destinationName: undefined,
    });
  });

  it('requires at least one index in fixed', () => {
    const formData = remoteForm({ auto: false });
    expect(getDestinationCreationFormErrors({ formData, unitDefinition }).staticIndexes).toBe(
      'required'
    );
    expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(false);
  });

  it('accepts only a docs index in fixed', () => {
    const formData = remoteForm({ auto: false, docsIndex: 'accounting-2026' });
    expect(getDestinationCreationFormErrors({ formData, unitDefinition })).toEqual({
      destinationName: undefined,
    });
    expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(true);
  });

  it('validates the docs index as a full index name', () => {
    const formData = remoteForm({
      auto: false,
      ...fixedNames({ logs: app }),
      docsIndex: 'My-Docs',
    });
    expect(getDestinationCreationFormErrors({ formData, unitDefinition }).docsIndex).toBe(
      'uppercase'
    );
    expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(false);
  });

  it('accepts otel names in fixed', () => {
    const formData = remoteForm({ auto: false, ...fixedNames({ logs: app, traces: app }) });
    expect(getDestinationCreationFormErrors({ formData, unitDefinition })).toEqual({
      destinationName: undefined,
    });
    expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(true);
  });

  it('validates each fixed dataset and namespace', () => {
    const formData = remoteForm({
      auto: false,
      ...fixedNames({
        logs: { dataset: '${foo}', namespace: 'default' },
        metrics: { dataset: 'app', namespace: 'a\tb' },
        traces: { dataset: 'MyIndex', namespace: 'default' },
      }),
    });
    expect(getDestinationCreationFormErrors({ formData, unitDefinition })).toMatchObject({
      logsIndex: 'template',
      metricsIndex: 'invalidCharacter',
      tracesIndex: 'uppercase',
    });
    expect(canSubmitDestinationForm({ formData, unitDefinition })).toBe(false);
  });

  it('ignores index values left over in auto, which are not saved', () => {
    const formData = remoteForm({ auto: true, logsIndex: 'MyIndex', docsIndex: 'My-Docs' });
    expect(getDestinationCreationFormErrors({ formData, unitDefinition })).toEqual({
      destinationName: undefined,
    });
  });

  it('rejects a name whose API key credential name would exceed 256 characters', () => {
    expect(
      getDestinationCreationFormErrors({
        formData: remoteForm({}, 'a'.repeat(249)),
        unitDefinition,
      }).destinationName
    ).toBe('tooLong');
    expect(
      getDestinationCreationFormErrors({
        formData: remoteForm({}, 'a'.repeat(248)),
        unitDefinition,
      }).destinationName
    ).toBeUndefined();
  });

  it('rejects a name whose API key credential name is already referenced in the unit', () => {
    const unit: StreamsUnit.GetResponse = {
      ...unitDefinition,
      unit: {
        ...unitDefinition.unit,
        sources: [
          {
            id: 'src',
            type: 'otlp',
            supported_telemetry: ['logs'],
            config: [{ name: 'token', value: { credential: 'central-api-key' } }],
          },
        ],
      },
    };
    expect(
      getDestinationCreationFormErrors({ formData: remoteForm(), unitDefinition: unit })
        .destinationName
    ).toBe('credentialConflict');
  });

  describe('duplicate name', () => {
    const unit: StreamsUnit.GetResponse = {
      ...unitDefinition,
      unit: {
        ...unitDefinition.unit,
        destinations: [
          {
            id: 'central',
            name: 'Central',
            type: REMOTE_ELASTICSEARCH_TYPE,
            supported_telemetry: ['traces'],
          },
          {
            id: 'archive',
            name: 'Archive',
            type: REMOTE_ELASTICSEARCH_TYPE,
            supported_telemetry: ['docs'],
          },
        ],
      },
    };

    it('checks every signal in auto, even with index values left over', () => {
      expect(
        getDestinationCreationFormErrors({ formData: remoteForm(), unitDefinition: unit })
          .destinationName
      ).toBe('duplicate');
      expect(
        getDestinationCreationFormErrors({
          formData: remoteForm({ logsIndex: 'my-index' }),
          unitDefinition: unit,
        }).destinationName
      ).toBe('duplicate');
    });

    it('checks only the filled signals in fixed', () => {
      expect(
        getDestinationCreationFormErrors({
          formData: remoteForm({ auto: false, ...fixedNames({ logs: app }) }),
          unitDefinition: unit,
        }).destinationName
      ).toBeUndefined();
      expect(
        getDestinationCreationFormErrors({
          formData: remoteForm({ auto: false, ...fixedNames({ traces: app }) }),
          unitDefinition: unit,
        }).destinationName
      ).toBe('duplicate');
    });

    it('checks docs, declared in auto and when its index is filled in fixed', () => {
      expect(
        getDestinationCreationFormErrors({
          formData: remoteForm({}, 'Archive'),
          unitDefinition: unit,
        }).destinationName
      ).toBe('duplicate');
      expect(
        getDestinationCreationFormErrors({
          formData: remoteForm({ auto: false, ...fixedNames({ logs: app }) }, 'Archive'),
          unitDefinition: unit,
        }).destinationName
      ).toBeUndefined();
      expect(
        getDestinationCreationFormErrors({
          formData: remoteForm({ auto: false, docsIndex: 'my-docs' }, 'Archive'),
          unitDefinition: unit,
        }).destinationName
      ).toBe('duplicate');
    });
  });

  it('reveals remote errors from the remote inputs', () => {
    const errors = getDestinationCreationFormErrors({
      formData: remoteForm({
        endpoint: '',
        apiKey: '',
        auto: false,
        ...fixedNames({ logs: { dataset: 'MyApp', namespace: 'default' } }),
        docsIndex: 'My-Docs',
      }),
      unitDefinition,
    });
    expect(
      getVisibleDestinationFormErrors({
        errors,
        touchedFields: {
          remoteElasticsearch: { endpoint: true, logsIndex: true, docsIndex: true },
          elasticsearch: { metricsIndex: true },
        },
        isSubmitted: false,
      })
    ).toEqual({ endpoint: 'required', logsIndex: 'uppercase', docsIndex: 'uppercase' });
  });
});
