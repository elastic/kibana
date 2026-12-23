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
  it('returns nothing when no ID is new', () => {
    const before = withUnitSources(base, [otlp('a')]);
    const after = withUnitSources(base, []);

    expect(getCreatedComponents(before, after)).toEqual({ sources: [], destinations: [] });
    expect(getCreatedComponents(before, before)).toEqual({ sources: [], destinations: [] });
  });

  it('returns one source per new source ID with the count of its type in the saved unit', () => {
    const before = withUnitSources(base, [otlp('a')]);
    const after = withUnitSources(base, [otlp('a'), otlp('b'), bulk('c')]);

    expect(getCreatedComponents(before, after).sources).toEqual([
      { source_type: 'otlp', instances_of_type: 2 },
      { source_type: 'bulk', instances_of_type: 1 },
    ]);
  });

  it('returns one destination per new destination ID with storage type, writing mode and count', () => {
    const before = withUnitDestinations(base, [local('a')]);
    const after = withUnitDestinations(base, [
      local('a'),
      local('b'),
      local('c', { logs: 'logs-x.otel-default' }),
    ]);

    expect(getCreatedComponents(before, after).destinations).toEqual([
      { storage_type: 'local_elasticsearch', writing_mode: 'automatic', destinations_of_type: 3 },
      { storage_type: 'local_elasticsearch', writing_mode: 'fixed', destinations_of_type: 3 },
    ]);
  });

  it('leaves writing_mode out for an s3 destination', () => {
    const before = withUnitDestinations(base, []);
    const after = withUnitDestinations(base, [s3('archive')]);

    const [created] = getCreatedComponents(before, after).destinations;

    expect(created).toEqual({ storage_type: 'external', destinations_of_type: 1 });
    expect(created).not.toHaveProperty('writing_mode');
  });

  it('ignores components of a type the UI does not manage', () => {
    const before = withUnitSources(withUnitDestinations(base, []), []);
    const unknownSource = { ...otlp('x'), type: 'kafka' };
    const unknownDestination = { ...s3('y'), type: 'gcs' };
    const after = withUnitSources(withUnitDestinations(base, [unknownDestination]), [
      unknownSource,
    ]);

    expect(getCreatedComponents(before, after)).toEqual({ sources: [], destinations: [] });
  });

  it('never carries a name or an ID', () => {
    const after = withUnitSources(base, [otlp('a')]);

    expect(JSON.stringify(getCreatedComponents(withUnitSources(base, []), after))).not.toMatch(
      /Secret|"a"/
    );
  });
});
