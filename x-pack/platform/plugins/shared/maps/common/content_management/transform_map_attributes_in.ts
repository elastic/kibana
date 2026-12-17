/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectReference } from '@kbn/core/server';
import { toStoredFilters } from '@kbn/as-code-filters-transforms';
import { toStoredDataView as toDataViewSpec } from '@kbn/as-code-data-views-transforms';
import type { StoredRefreshInterval } from '../../server/saved_objects/types';
import type { AnySourceDescriptor, MapAttributes, StoredMapAttributes } from '../../server';
import { extractReferences } from '../migrations/references';
import { convertSnakeCasedKeysToCamelCase } from './convert_snake_cased_keys_to_camel_case';
import { isMapsOwnedSource } from './is_maps_owned_source';
import { mapStateKeys, uiStateKeys } from './stored_map_attributes';

// Query state contains Elasticsearch DSL. Keys must be persisted as provided.
const SKIP_CAMEL_CASE_KEYS = ['query', 'whereQuery'];

/**
 * Transforms a registered source. Sources from the source registry are registered
 * with the server source registry, so the server provides the implementation.
 */
export type TransformRegisteredSourceIn = (source: AnySourceDescriptor) => AnySourceDescriptor;

function convertLayerToCamelCase(
  layer: unknown,
  transformRegisteredSourceIn: TransformRegisteredSourceIn
) {
  const { sourceDescriptor, joins, ...rest } = layer as Record<string, any>;
  const converted: Record<string, unknown> = convertSnakeCasedKeysToCamelCase(
    rest,
    SKIP_CAMEL_CASE_KEYS
  );
  // Sources not owned by maps are stored as returned by the registered transform.
  if (sourceDescriptor !== undefined) {
    converted.sourceDescriptor = isMapsOwnedSource(sourceDescriptor)
      ? convertSnakeCasedKeysToCamelCase(sourceDescriptor, SKIP_CAMEL_CASE_KEYS)
      : transformRegisteredSourceIn(sourceDescriptor);
  }
  if (Array.isArray(joins)) {
    converted.joins = joins.map((join) =>
      join && typeof join === 'object' && join.right !== undefined && !isMapsOwnedSource(join.right)
        ? {
            ...convertSnakeCasedKeysToCamelCase(
              { ...join, right: undefined },
              SKIP_CAMEL_CASE_KEYS
            ),
            right: transformRegisteredSourceIn(join.right),
          }
        : convertSnakeCasedKeysToCamelCase(join, SKIP_CAMEL_CASE_KEYS)
    );
  }
  return converted;
}

export function transformMapAttributesIn(
  mapState: MapAttributes,
  transformRegisteredSourceIn: TransformRegisteredSourceIn
): {
  attributes: StoredMapAttributes;
  references: SavedObjectReference[];
} {
  const storedMapAttributes: StoredMapAttributes = {
    title: mapState.title,
  };

  if (mapState.description) storedMapAttributes.description = mapState.description;
  if (mapState.layers)
    storedMapAttributes.layerListJSON = JSON.stringify(
      mapState.layers.map((layer) => convertLayerToCamelCase(layer, transformRegisteredSourceIn))
    );

  const mapStateJSON = getJSONString(
    {
      ...mapState,
      ...(mapState.settings
        ? { settings: convertSnakeCasedKeysToCamelCase(mapState.settings) }
        : {}),
      ...(mapState.adHocDataViews
        ? {
            adHocDataViews: mapState.adHocDataViews.map((asCodeDataView) =>
              toDataViewSpec(asCodeDataView)
            ),
          }
        : {}),
      ...(mapState.filters ? { filters: toStoredFilters(mapState.filters) } : {}),
      ...(mapState.refreshInterval
        ? {
            refreshConfig: {
              isPaused: mapState.refreshInterval.pause,
              interval: mapState.refreshInterval.value,
            } as StoredRefreshInterval,
          }
        : {}),
    },
    mapStateKeys
  );
  if (mapStateJSON) storedMapAttributes.mapStateJSON = mapStateJSON;

  const uiStateJSON = getJSONString(mapState, uiStateKeys);
  if (uiStateJSON) storedMapAttributes.uiStateJSON = uiStateJSON;
  return extractReferences({ attributes: storedMapAttributes });
}

function getJSONString(mapState: Record<string, unknown>, keys: string[]) {
  const selectedState: Record<string, unknown> = {};
  keys.forEach((key) => {
    if (key in mapState) {
      selectedState[key] = mapState[key];
    }
  });
  return Object.keys(selectedState).length ? JSON.stringify(selectedState) : undefined;
}
