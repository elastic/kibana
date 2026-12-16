/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectReference } from '@kbn/core/server';
import { transformTimeRangeOut, transformTitlesOut } from '@kbn/presentation-publishing';
import { flow } from 'lodash';
import type { DrilldownTransforms } from '@kbn/embeddable-plugin/common';
import { MAP_SAVED_OBJECT_TYPE } from '../../constants';
import { transformSettingsOut } from '../../content_management/transform_settings_out';
import type { TransformRegisteredSourceOut } from '../../content_management/transform_source_out';
import { transformMapAttributesOut } from '../../content_management/transform_map_attributes_out';
import { MAP_SAVED_OBJECT_REF_NAME } from './get_transform_in';
import type { StoredMapEmbeddableState } from './types';

export function getTransformOut(
  transformDrilldownsOut: DrilldownTransforms['transformOut'],
  transformRegisteredSourceOut: TransformRegisteredSourceOut
) {
  function transformOut(
    storedState: StoredMapEmbeddableState,
    panelReferences?: SavedObjectReference[],
    containerReferences?: SavedObjectReference[]
  ) {
    const transformsFlow = flow(
      transformTitlesOut<StoredMapEmbeddableState>,
      transformTimeRangeOut<StoredMapEmbeddableState>,
      (state: StoredMapEmbeddableState) => transformDrilldownsOut(state, panelReferences),
      (state: StoredMapEmbeddableState) =>
        state.mapSettings
          ? { ...state, mapSettings: transformSettingsOut(state.mapSettings) }
          : state
    );
    const state = transformsFlow(storedState);

    // by ref
    const savedObjectRef = (panelReferences ?? []).find(
      (ref) => MAP_SAVED_OBJECT_TYPE === ref.type && ref.name === MAP_SAVED_OBJECT_REF_NAME
    );
    if (savedObjectRef) {
      return {
        ...state,
        savedObjectId: savedObjectRef.id,
      };
    }

    // by value
    if ('attributes' in state && state.attributes) {
      return {
        ...state,
        attributes: transformMapAttributesOut(
          state.attributes,
          (targetName: string) => {
            const panelRef = (panelReferences ?? []).find(({ name }) => name === targetName);
            if (panelRef) return panelRef;

            return (containerReferences ?? []).find(({ name }) => name === targetName);
          },
          transformRegisteredSourceOut
        ),
      };
    }

    return state;
  }
  return transformOut;
}
