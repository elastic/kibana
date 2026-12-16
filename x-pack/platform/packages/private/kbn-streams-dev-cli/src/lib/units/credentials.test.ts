/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import type { KibanaDevClient } from '../clients/kibana_client';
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

const createDeps = (published?: StreamsUnit.Configuration) => {
  const createDestinationApiKey = jest.fn(async (destinationId: string) => ({
    id: 'id',
    name: destinationId,
    createdAt: 'now',
    encodedApiKey: `minted-for-${destinationId}`,
  }));
  const getUnit = jest.fn(async () => (published ? { unit: published } : undefined));
  const kibana = { createDestinationApiKey, getUnit } as unknown as KibanaDevClient;
  return { kibana, createDestinationApiKey };
};

const [LOCAL, ARCHIVE] = UNIT.destinations;
const MOVED: StreamsUnit.Configuration = {
  ...UNIT,
  destinations: [
    {
      ...LOCAL,
      config: [
        { name: 'index', value: 'logs-other.otel-default' },
        { name: 'api_key', value: { credential: 'local-api-key' } },
      ],
    },
    ARCHIVE,
  ],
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
  it('has Kibana mint local Elasticsearch keys scoped to what the destination writes', async () => {
    const { kibana, createDestinationApiKey } = createDeps();

    const secrets = await resolveCredentials(UNIT, { kibana, env: AWS_ENV });

    expect(createDestinationApiKey).toHaveBeenCalledWith('local', ['logs-shop.otel-default']);
    expect(secrets).toEqual({
      'local-api-key': 'minted-for-local',
      'archive-access-key-id': 'AKIA',
      'archive-secret': 'shh',
    });
  });

  it('sends no key for a destination that is already published with the same targets', async () => {
    const { kibana, createDestinationApiKey } = createDeps(UNIT);

    const secrets = await resolveCredentials(UNIT, { kibana, env: AWS_ENV });

    expect(createDestinationApiKey).not.toHaveBeenCalled();
    expect(secrets).toEqual({ 'archive-access-key-id': 'AKIA', 'archive-secret': 'shh' });
  });

  it('mints a new key when the published destination writes elsewhere', async () => {
    const { kibana, createDestinationApiKey } = createDeps(UNIT);

    const secrets = await resolveCredentials(MOVED, { kibana, env: AWS_ENV });

    expect(createDestinationApiKey).toHaveBeenCalledWith('local', ['logs-other.otel-default']);
    expect(secrets['local-api-key']).toBe('minted-for-local');
  });

  it('mints a new key for a destination the published unit does not have', async () => {
    const { kibana, createDestinationApiKey } = createDeps({ ...UNIT, destinations: [ARCHIVE] });

    await resolveCredentials(UNIT, { kibana, env: AWS_ENV });

    expect(createDestinationApiKey).toHaveBeenCalledTimes(1);
  });

  it('prefers the well-known variable, and falls back to the generic one', async () => {
    const { kibana } = createDeps();

    const secrets = await resolveCredentials(UNIT, {
      kibana,
      env: { AWS_ACCESS_KEY_ID: 'AKIA', STREAMS_CREDENTIAL_ARCHIVE_SECRET: 'generic' },
    });

    expect(secrets['archive-secret']).toBe('generic');
  });

  it('lists every variable that is missing, by component', async () => {
    const { kibana } = createDeps();

    await expect(resolveCredentials(UNIT, { kibana, env: {} })).rejects.toThrow(
      /archive\.access_key_id: set AWS_ACCESS_KEY_ID or STREAMS_CREDENTIAL_ARCHIVE_ACCESS_KEY_ID\n.*archive\.secret_access_key/
    );
  });
});
