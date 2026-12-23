/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createDefaultUnit } from '../services/unit_repository';
import {
  createUnitDestination,
  withUnitDestinations,
} from '../components/streams_layout/destinations/destination_models';
import {
  createUnitSource,
  withUnitSources,
} from '../components/streams_layout/sources/source_models';
import { getCreatedComponents } from './created_components';

const base = createDefaultUnit();
const otlp = (id: string) => createUnitSource({ id, name: `Secret ${id}`, type: 'otlp' });
const bulk = (id: string) => createUnitSource({ id, name: `Secret ${id}`, type: 'bulk' });
const local = (id: string, indexBySignal: Record<string, string> = {}) =>
  createUnitDestination({
    id,
    name: `Secret ${id}`,
    signals: ['logs'],
    indexBySignal,
    writePatternsBySignal: {},
  });
const s3 = (id: string) => ({
  id,
  name: `Secret ${id}`,
  type: 's3',
  supported_telemetry: ['logs' as const],
  config: [],
});

describe('getCreatedComponents', () => {
  it('counts saved sources by type and reports only new managed sources', () => {
    const before = withUnitSources(base, [otlp('a')]);
    const after = withUnitSources(base, [
      otlp('a'),
      otlp('b'),
      bulk('c'),
      { ...otlp('x'), type: 'kafka' },
    ]);

    expect(getCreatedComponents(before, after).sources).toEqual([
      { source_type: 'otlp', instances_of_type: 2 },
      { source_type: 'bulk', instances_of_type: 1 },
    ]);
  });

  it('reports writing modes only for new Elasticsearch destinations', () => {
    const before = withUnitDestinations(base, [local('a')]);
    const after = withUnitDestinations(base, [
      local('a'),
      local('b'),
      local('c', { logs: 'logs-x.otel-default' }),
      s3('archive'),
      { ...s3('y'), type: 'gcs' },
    ]);

    expect(getCreatedComponents(before, after).destinations).toStrictEqual([
      { storage_type: 'local_elasticsearch', writing_mode: 'automatic', destinations_of_type: 3 },
      { storage_type: 'local_elasticsearch', writing_mode: 'fixed', destinations_of_type: 3 },
      { storage_type: 'external', destinations_of_type: 1 },
    ]);
  });
});
