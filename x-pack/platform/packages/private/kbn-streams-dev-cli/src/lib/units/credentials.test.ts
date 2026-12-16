/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import {
  findCredentialReferences,
  getGenericCredentialEnvName,
  resolveCredentials,
} from './credentials';

const UNIT: StreamsUnit.Configuration = {
  sources: [{ id: 'in', type: 'otlp', supported_telemetry: ['logs'] }],
  destinations: [
    {
      id: 'local',
      type: 'elasticsearch',
      supported_telemetry: ['logs'],
      config: [
        { name: 'index', value: 'logs-shop.otel-default' },
        { name: 'api_key', value: { credential: 'local-api-key' } },
      ],
    },
    {
      id: 'archive',
      type: 's3',
      supported_telemetry: ['logs'],
      config: [
        { name: 'bucket', value: 'archive' },
        { name: 'access_key_id', value: { credential: 'archive-access-key-id' } },
        { name: 'secret_access_key', value: { credential: 'archive-secret' } },
      ],
    },
  ],
  pipelines: [],
};

const AWS_ENV = { AWS_ACCESS_KEY_ID: 'AKIA', AWS_SECRET_ACCESS_KEY: 'shh' };

describe('findCredentialReferences', () => {
  it('finds each reference with the component and field it sits in', () => {
    expect(
      findCredentialReferences(UNIT).map(({ name, kind, component, field }) => [
        name,
        kind,
        component.id,
        field,
      ])
    ).toEqual([
      ['local-api-key', 'destination', 'local', 'api_key'],
      ['archive-access-key-id', 'destination', 'archive', 'access_key_id'],
      ['archive-secret', 'destination', 'archive', 'secret_access_key'],
    ]);
  });
});

describe('getGenericCredentialEnvName', () => {
  it('derives an environment variable name from the credential name', () => {
    expect(getGenericCredentialEnvName('archive-secret.key')).toBe(
      'STREAMS_CREDENTIAL_ARCHIVE_SECRET_KEY'
    );
  });
});

describe('resolveCredentials', () => {
  it('leaves local Elasticsearch keys for Kibana to mint and reads the rest from the environment', () => {
    expect(resolveCredentials(UNIT, AWS_ENV)).toEqual({
      'archive-access-key-id': 'AKIA',
      'archive-secret': 'shh',
    });
  });

  it('prefers the well-known variable, and falls back to the generic one', () => {
    const secrets = resolveCredentials(UNIT, {
      AWS_ACCESS_KEY_ID: 'AKIA',
      STREAMS_CREDENTIAL_ARCHIVE_SECRET: 'generic',
    });

    expect(secrets['archive-secret']).toBe('generic');
  });

  it('lists every variable that is missing, by component', () => {
    expect(() => resolveCredentials(UNIT, {})).toThrow(
      /archive\.access_key_id: set AWS_ACCESS_KEY_ID or STREAMS_CREDENTIAL_ARCHIVE_ACCESS_KEY_ID\n.*archive\.secret_access_key/
    );
  });
});
