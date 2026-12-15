/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod';
import { LAYER_TYPE, SOURCE_TYPES } from '../constants';
import type { SourceRegistryEntry } from './source_registry';
import { clearSourceRegistry, getSourceByType, registerSource } from './source_registry';
import { transformSourceOut } from './transform_source_out';
import { transformMapAttributesIn } from './transform_map_attributes_in';
import type { MapAttributes } from '../../server';

const schema = z.object({ type: z.literal('MY_SOURCE'), my_key: z.string() }).strict();
type MySource = z.infer<typeof schema>;

const entry: SourceRegistryEntry<MySource> = {
  type: 'MY_SOURCE',
  layerTypes: [LAYER_TYPE.GEOJSON_VECTOR],
  schema,
  transformOut: (stored): MySource => ({
    type: 'MY_SOURCE',
    my_key: (stored.my_key ?? stored.myKey)!,
  }),
};

beforeEach(() => {
  clearSourceRegistry();
});

describe('registerSource', () => {
  test('should register and find source by type', () => {
    registerSource<MySource>(entry);
    expect(getSourceByType('MY_SOURCE')).toBe(entry);
    expect(getSourceByType('OTHER')).toBeUndefined();
  });

  test('should throw when source type is already registered', () => {
    registerSource<MySource>(entry);
    expect(() => registerSource<MySource>(entry)).toThrow('has already been registered');
  });

  test('should throw when source type is owned by maps', () => {
    expect(() => registerSource({ ...entry, type: SOURCE_TYPES.ES_SEARCH })).toThrow(
      'owned by the maps plugin'
    );
  });

  test('should throw when layerTypes is empty', () => {
    expect(() => registerSource({ ...entry, layerTypes: [] })).toThrow('at least one layer type');
  });

  test('should throw when layer type does not support sources', () => {
    expect(() => registerSource({ ...entry, layerTypes: [LAYER_TYPE.LAYER_GROUP as any] })).toThrow(
      'does not support sources'
    );
  });
});

describe('transformSourceOut', () => {
  test('should use registered transformOut with snake_case and legacy camelCase', () => {
    registerSource<MySource>(entry);
    expect(transformSourceOut({ type: 'MY_SOURCE', my_key: 'a', extra: 1 })).toEqual({
      type: 'MY_SOURCE',
      my_key: 'a',
    });
    expect(transformSourceOut({ type: 'MY_SOURCE', myKey: 'b' })).toEqual({
      type: 'MY_SOURCE',
      my_key: 'b',
    });
  });

  test('should return registered source as provided when transformOut is not provided', () => {
    registerSource<MySource>({ ...entry, transformOut: undefined });
    const source = { type: 'MY_SOURCE', my_key: 'a' };
    expect(transformSourceOut(source)).toBe(source);
  });

  test('should return unregistered source as provided', () => {
    const source = { type: 'UNKNOWN', myKey: 'b' };
    expect(transformSourceOut(source)).toBe(source);
  });
});

describe('transformMapAttributesIn', () => {
  function getStoredSource(state: MapAttributes) {
    const { attributes } = transformMapAttributesIn(state);
    return JSON.parse(attributes.layerListJSON!)[0].sourceDescriptor;
  }

  const state = {
    title: 'map',
    layers: [
      {
        id: '1',
        type: LAYER_TYPE.GEOJSON_VECTOR,
        sourceDescriptor: { type: 'MY_SOURCE', my_key: 'a' },
      },
    ],
  } as unknown as MapAttributes;

  test('should store registered source as provided when transformIn is not provided', () => {
    registerSource<MySource>(entry);
    expect(getStoredSource(state)).toEqual({ type: 'MY_SOURCE', my_key: 'a' });
  });

  test('should use registered transformIn', () => {
    registerSource<MySource>({
      ...entry,
      transformIn: (source) => ({ type: source.type, custom: source.my_key }),
    });
    expect(getStoredSource(state)).toEqual({ type: 'MY_SOURCE', custom: 'a' });
  });

  test('should store unregistered source as provided', () => {
    expect(getStoredSource(state)).toEqual({ type: 'MY_SOURCE', my_key: 'a' });
  });
});
