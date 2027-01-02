/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HasLibraryTransforms } from '@kbn/presentation-publishing';
import { getCore } from '../kibana_services';
import type { MapAttributes } from '../../server';
import { hasLibraryItemWithTitle } from '../library/has_library_item_with_title';
import { mapsLibraryClient } from '../library/maps_library_client';
import type { MapByValueState, MapByReferenceState, MapEmbeddableState } from '../../common';

export function getByReferenceState(state: MapEmbeddableState | undefined, savedObjectId: string) {
  const { attributes, ...byRefState } = (state as MapByValueState) ?? {};
  return {
    ...byRefState,
    savedObjectId,
  };
}

export function getByValueState(state: MapEmbeddableState | undefined, attributes: MapAttributes) {
  const { savedObjectId, ...byValueState } = (state as MapByReferenceState) ?? {};
  return {
    ...byValueState,
    attributes,
  };
}

export function initializeLibraryTransforms(
  isByReference: boolean,
  serializeByReference: (libraryId: string) => MapByReferenceState,
  serializeByValue: () => MapByValueState
): HasLibraryTransforms<MapByReferenceState, MapByValueState> {
  return {
    canLinkToLibrary: async () => {
      const { maps_v2: maps } = getCore().application.capabilities;
      return maps.save && !isByReference;
    },
    canUnlinkFromLibrary: async () => {
      return isByReference;
    },
    saveToLibrary: async (title: string) => {
      const state = serializeByValue();
      const { id } = await mapsLibraryClient.create({
        ...state.attributes,
        title,
      });
      return id;
    },
    getSerializedStateByReference: serializeByReference,
    getSerializedStateByValue: serializeByValue,
    hasLibraryItemWithTitle,
  };
}
