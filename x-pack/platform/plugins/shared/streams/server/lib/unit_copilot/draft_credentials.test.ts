/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import { findCredentialsNeedingSecret, placeholderSecretsFor } from './draft_credentials';

type UnitConfiguration = StreamsUnit.Configuration;
type UnitDestination = UnitConfiguration['destinations'][number];

const emptyUnit: UnitConfiguration = { sources: [], destinations: [], pipelines: [] };

const localDestination = (id: string, credential = `${id}-api-key`): UnitDestination => ({
  id,
  type: 'elasticsearch',
  supported_telemetry: ['logs'],
  config: [
    { name: 'index', telemetry: ['logs'], value: 'logs-app.otel-default' },
    { name: 'api_key', value: { credential } },
  ],
});

const remoteDestination = (
  id: string,
  endpoint = 'https://archive.es.example.cloud'
): UnitDestination => ({
  id,
  type: 'remote_elasticsearch',
  supported_telemetry: ['logs'],
  config: [
    { name: 'endpoint', value: endpoint },
    { name: 'api_key', value: { credential: `${id}-api-key` } },
  ],
});

const unitWith = (...destinations: UnitDestination[]): UnitConfiguration => ({
  ...emptyUnit,
  destinations,
});

const remoteItem = (id: string) => ({
  component_id: id,
  component_type: 'remote_elasticsearch',
  field: 'api_key',
  credential: `${id}-api-key`,
});

describe('findCredentialsNeedingSecret', () => {
  it('asks for the key of a remote destination the baseline does not have', () => {
    expect(
      findCredentialsNeedingSecret({
        unit: unitWith(remoteDestination('archive')),
        baseline: emptyUnit,
      })
    ).toEqual([remoteItem('archive')]);
  });

  it('does not ask for the key of a new local Elasticsearch destination, which Kibana creates', () => {
    expect(
      findCredentialsNeedingSecret({
        unit: unitWith(localDestination('es-app')),
        baseline: emptyUnit,
      })
    ).toEqual([]);
  });

  it('asks for a local key that another component shares, as Kibana cannot create it', () => {
    const unit = unitWith(
      localDestination('es-one', 'shared-key'),
      localDestination('es-two', 'shared-key')
    );

    expect(
      findCredentialsNeedingSecret({ unit, baseline: emptyUnit }).map(({ component_id: id }) => id)
    ).toEqual(['es-one', 'es-two']);
  });

  it('keeps the key of a remote destination that only changed its label', () => {
    const baseline = unitWith(remoteDestination('archive'));
    const unit = unitWith({ ...remoteDestination('archive'), name: 'Archive cluster' });

    expect(findCredentialsNeedingSecret({ unit, baseline })).toEqual([]);
  });

  it('asks again when a remote destination points at another cluster', () => {
    const baseline = unitWith(remoteDestination('archive'));
    const unit = unitWith(remoteDestination('archive', 'https://other.es.example.cloud'));

    expect(findCredentialsNeedingSecret({ unit, baseline })).toEqual([remoteItem('archive')]);
  });

  it('asks again when the reference is renamed or the id is reused by another type', () => {
    const baseline = unitWith(remoteDestination('archive'));
    const renamed: UnitDestination = {
      ...remoteDestination('archive'),
      config: [
        { name: 'endpoint', value: 'https://archive.es.example.cloud' },
        { name: 'api_key', value: { credential: 'new-name' } },
      ],
    };
    const retyped: UnitDestination = { ...remoteDestination('archive'), type: 's3' };

    expect(findCredentialsNeedingSecret({ unit: unitWith(renamed), baseline })).toEqual([
      { ...remoteItem('archive'), credential: 'new-name' },
    ]);
    expect(findCredentialsNeedingSecret({ unit: unitWith(retyped), baseline })).toEqual([
      { ...remoteItem('archive'), component_type: 's3' },
    ]);
  });

  it('reads references of sources and processors too', () => {
    const unit: UnitConfiguration = {
      ...emptyUnit,
      processors: [
        {
          id: 'enrich',
          type: 'lookup',
          supported_telemetry: ['logs'],
          config: [{ name: 'token', value: { credential: 'enrich-token' } }],
        },
      ],
    };

    expect(findCredentialsNeedingSecret({ unit, baseline: emptyUnit })).toEqual([
      {
        component_id: 'enrich',
        component_type: 'lookup',
        field: 'token',
        credential: 'enrich-token',
      },
    ]);
  });
});

describe('placeholderSecretsFor', () => {
  it('gives every credential a placeholder', () => {
    const secrets = placeholderSecretsFor([remoteItem('archive'), remoteItem('backup')]);

    expect(Object.keys(secrets)).toEqual(['archive-api-key', 'backup-api-key']);
    expect(new Set(Object.values(secrets)).size).toBe(1);
  });
});
