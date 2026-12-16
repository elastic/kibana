/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectReference } from '@kbn/core/server';
import { fromStoredFilters } from '@kbn/as-code-filters-transforms';
import type { DataViewSpec } from '@kbn/data-views-types';
import { unpinFilter } from '@kbn/es-query';
import type { Filter, TimeRange } from '@kbn/es-query';
import type { MapAttributes, MapSettings, StoredLayer, StoredMapAttributes } from '../../server';
import type { MaybeLegacyCamelCased } from './types';
import { injectReferences } from '../migrations/references';
import { mapStateKeys, uiStateKeys } from './stored_map_attributes';
import type { StoredRefreshInterval } from '../../server/saved_objects/types';
import { transformLayersOut } from './transform_layers_out';
import type { TransformRegisteredSourceOut } from './transform_source_out';
import { transformAdhocDataViewOut } from './adhoc_data_view_transforms';
import { transformSettingsOut } from './transform_settings_out';

export function transformMapAttributesOut(
  storedMapAttributes: StoredMapAttributes,
  findReference: (name: string) => SavedObjectReference | undefined,
  transformRegisteredSourceOut: TransformRegisteredSourceOut
): MapAttributes {
  const { attributes: injectedAttributes } = injectReferences({
    attributes: storedMapAttributes,
    findReference,
  });
  return {
    title: injectedAttributes.title,
    ...(injectedAttributes.description ? { description: injectedAttributes.description } : {}),
    ...parseLayerListJSON(injectedAttributes.layerListJSON, transformRegisteredSourceOut),
    ...parseMapStateJSON(injectedAttributes.mapStateJSON),
    ...parseUiStateJSON(injectedAttributes.uiStateJSON),
  };
}

function parseLayerListJSON(
  layerListJSON: string | undefined,
  transformRegisteredSourceOut: TransformRegisteredSourceOut
) {
  if (!layerListJSON) return {};

  const layers = parseJSON<StoredLayer[]>([], layerListJSON);
  return { layers: transformLayersOut(layers, transformRegisteredSourceOut) };
}

function parseMapStateJSON(mapStateJSON?: string) {
  const parsedMapState = parseJSON<{ [key: string]: unknown }>({}, mapStateJSON);
  const { refreshConfig, timeFilters, adHocDataViews, filters, settings, ...rest } =
    dropUnknownKeys(parsedMapState, mapStateKeys) as Partial<
      Omit<MapAttributes, 'adHocDataViews' | 'settings'>
    > & {
      refreshConfig: StoredRefreshInterval;
      filters?: unknown[];
      settings?: MaybeLegacyCamelCased<MapSettings>;
      adHocDataViews?: DataViewSpec[];
    };
  return {
    ...rest,
    // Pinned (global) filters are dropped by fromStoredFilters. Unpin so they are kept as app filters.
    ...(filters ? { filters: fromStoredFilters((filters as Filter[]).map(unpinFilter)) } : {}),
    ...(settings ? { settings: transformSettingsOut(settings) } : {}),
    ...(refreshConfig
      ? { refreshInterval: { pause: refreshConfig.isPaused, value: refreshConfig.interval } }
      : {}),
    // BWC drop mode - no longer needed.
    // mode stored in timeRange with values not supported in timeRangeSchema
    ...(timeFilters
      ? { timeFilters: dropUnknownKeys(timeFilters, ['from', 'to']) as TimeRange }
      : {}),
    ...(adHocDataViews?.length
      ? { adHocDataViews: adHocDataViews.map(transformAdhocDataViewOut) }
      : {}),
  };
}

function parseUiStateJSON(uiStateJSON?: string) {
  const parsedUiState = parseJSON<{ [key: string]: unknown }>({}, uiStateJSON);
  return dropUnknownKeys(parsedUiState, uiStateKeys);
}

function parseJSON<ReturnType>(emptyValue: ReturnType, jsonString?: string) {
  if (!jsonString) return emptyValue;
  try {
    const parseResults = JSON.parse(jsonString);
    return parseResults;
  } catch (e) {
    // ignore malformed JSON, map will just use defaults
    return emptyValue;
  }
}

function dropUnknownKeys(value: { [key: string]: unknown }, knownKeys: string[]) {
  const valueWithKnownKeys: { [key: string]: unknown } = {};
  Object.keys(value).forEach((keyFromValue) => {
    if (knownKeys.includes(keyFromValue)) valueWithKnownKeys[keyFromValue] = value[keyFromValue];
  });
  return valueWithKnownKeys;
}
