/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Query } from '@kbn/es-query';
import {
  EVENT_ANNOTATION_GROUP_TYPE,
  type EventAnnotationGroupConfig,
} from '@kbn/event-annotation-common';
import type { EventAnnotationServiceType } from '@kbn/event-annotation-plugin/public';
import type { RenderMode } from '@kbn/expressions-plugin/common';
import fastIsEqual from 'fast-deep-equal';
import type {
  DatasourceStates,
  FormBasedPersistedState,
  GeneralDatasourceStates,
  LensRuntimeState,
  LensSerializedState,
  StructuredDatasourceStates,
  TextBasedPersistedState,
  XYVisualizationState,
  XYByReferenceAnnotationLayerConfig,
} from '@kbn/lens-common';
import {
  LENS_UNKNOWN_VIS,
  dropLegacyAggregateQuerySlot,
  isTextBasedAttributes,
  EMPTY_KQL_QUERY,
} from '@kbn/lens-common';
import type {
  LensByValueSerializedAPIConfig,
  LensSerializedAPIConfig,
  LensWireAPIConfig,
} from '@kbn/lens-common-2';
import type { ViewMode } from '@kbn/presentation-publishing';
import {
  apiHasExecutionContext,
  apiHasParentApi,
  apiPublishesViewMode,
  getInheritedViewMode,
  type PublishingSubject,
} from '@kbn/presentation-publishing';
import { isObject } from 'lodash';
import { BehaviorSubject } from 'rxjs';

import { LENS_ITEM_LATEST_VERSION } from '@kbn/lens-common/content_management/constants';
import { isLensAPIFormat } from '@kbn/lens-embeddable-utils';

import type { StrippedLensState } from '../../common/transforms/helpers';
import { isFlattenedAPIConfig, unflattenAPIConfig } from '../../common/transforms/utils';
import { getLensBuilder } from '../lazy_builder';
import { withLensTransformErrorReporting } from '../lens_transform_error';
import type { ESQLStartServices } from './esql';
import { loadESQLAttributes } from './esql';
import { createBlankDslAttributes } from './inline_editing/dsl_create/blank_dsl_state';
import type { LensEmbeddableStartServices } from './types';
import type { FlattenedLensByValuePanelSchema } from '../../server/types';

export function createEmptyLensState(
  visualizationType: null | string = null,
  title?: LensSerializedState['title'],
  description?: LensSerializedState['description'],
  query?: Query,
  filters?: LensSerializedState['filters']
): LensRuntimeState {
  return {
    attributes: {
      version: LENS_ITEM_LATEST_VERSION,
      title: title ?? '',
      description: description ?? '',
      visualizationType,
      references: [],
      state: {
        // chart-scoped KQL/Lucene filter only; ES|QL initial state is never
        // built here — it enters documents exclusively via the suggestion
        // pipeline (`getLensAttributesFromSuggestion`), which writes the
        // query into `datasourceStates.textBased.layers`.
        query: query ?? EMPTY_KQL_QUERY,
        filters: filters || [],
        internalReferences: [],
        datasourceStates: { formBased: {} },
        visualization: {},
      },
    },
  };
}

/**
 * Shared logic to ensure the attributes are correctly loaded
 * Make sure to inject references from the container down to the runtime state
 * this ensure migrations/copy to spaces works correctly
 **/
export async function deserializeState(
  {
    attributeService,
    ...services
  }: Pick<LensEmbeddableStartServices, 'attributeService'> & ESQLStartServices,
  rawState: LensWireAPIConfig
): Promise<LensRuntimeState> {
  const state = isFlattenedAPIConfig(rawState) ? unflattenAPIConfig(rawState) : rawState;
  const fallbackAttributes = createEmptyLensState().attributes;
  const refId = 'ref_id' in state ? state.ref_id : undefined;

  if (refId) {
    try {
      const { attributes, managed, sharingSavedObjectProps } =
        await attributeService.loadFromLibrary(refId);
      return {
        ...state,
        ref_id: refId,
        attributes: dropLegacyAggregateQuerySlot(attributes),
        managed,
        sharingSavedObjectProps,
      } satisfies LensRuntimeState;
    } catch (e) {
      // return an empty Lens document and keep the error to report it to the user
      return {
        ...state,
        attributes: fallbackAttributes,
        loadError: e instanceof Error ? e : new Error(String(e)),
      };
    }
  }

  const newState = transformFromApiConfig(state) as LensRuntimeState;
  if (newState.attributes) {
    newState.attributes = dropLegacyAggregateQuerySlot(newState.attributes);
  }

  if (newState.isNewPanel && newState.newPanelType === 'dsl') {
    // DSL creation starts from a blank chart, the panel empty state offers starter configs
    try {
      const blankAttributes = await createBlankDslAttributes(services);
      return { ...newState, attributes: blankAttributes ?? fallbackAttributes };
    } catch (e) {
      return { ...newState, attributes: fallbackAttributes };
    }
  }

  if (newState.isNewPanel) {
    try {
      const newAttributes = await loadESQLAttributes(services);
      // provide a fallback
      return {
        ...newState,
        attributes: newAttributes ?? newState.attributes ?? fallbackAttributes,
      };
    } catch (e) {
      // return an empty Lens document if no saved object is found
      return { ...newState, attributes: fallbackAttributes };
    }
  }

  return newState;
}

/**
 * A document is text-based (ES|QL) when it has a `textBased` datasource
 * state. The authoritative queries live in
 * `state.datasourceStates.textBased.layers[id].query`.
 */
export function isTextBasedLanguage(state: LensRuntimeState) {
  return isTextBasedAttributes(state.attributes);
}

export function getViewMode(api: unknown) {
  return apiPublishesViewMode(api) ? getInheritedViewMode(api) : undefined;
}

export function getRenderMode(api: unknown): RenderMode {
  const mode = getViewMode(api) ?? 'view';
  if (mode === 'print') return 'view';
  if (mode === 'non-interactive') return 'preview';
  return mode;
}

function apiHasExecutionContextFunction(
  api: unknown
): api is { getAppContext: () => { currentAppId: string } } {
  return isObject(api) && 'getAppContext' in api && typeof api.getAppContext === 'function';
}

export function getParentContext(parentApi: unknown) {
  if (apiHasExecutionContext(parentApi)) {
    return parentApi.executionContext;
  }
  if (apiHasExecutionContextFunction(parentApi)) {
    return { type: parentApi.getAppContext().currentAppId };
  }
  return;
}

export function extractInheritedViewModeObservable(
  parentApi?: unknown
): PublishingSubject<ViewMode> {
  if (apiPublishesViewMode(parentApi)) {
    return parentApi.viewMode$;
  }
  if (apiHasParentApi(parentApi)) {
    return extractInheritedViewModeObservable(parentApi.parentApi);
  }
  return new BehaviorSubject<ViewMode>('view');
}

export function getStructuredDatasourceStates(
  datasourceStates?: Readonly<GeneralDatasourceStates>
): StructuredDatasourceStates {
  return {
    formBased: ((datasourceStates as DatasourceStates)?.formBased?.state ??
      datasourceStates?.formBased ??
      undefined) as FormBasedPersistedState,
    textBased: ((datasourceStates as DatasourceStates)?.textBased?.state ??
      datasourceStates?.textBased ??
      undefined) as TextBasedPersistedState,
  };
}

function transformFromApiConfig(
  rawState: LensWireAPIConfig | FlattenedLensByValuePanelSchema
): LensSerializedState {
  // The dashboard may provide state in the flat API format (from server-side transforms)
  // where chart props sit at the top level without an `attributes` wrapper.
  // Normalize to the nested format before proceeding.
  const state = isFlattenedAPIConfig(rawState) ? unflattenAPIConfig(rawState) : rawState;

  const builder = getLensBuilder();

  if (!builder?.isEnabled) {
    if (isLensAPIFormat(state.attributes)) {
      // This mean the dashboard is giving us an in-memory state
      // This could be either the new or old state so we need to try to convert below
    } else {
      // builder not enabled, return the state as is
      return state as LensSerializedState;
    }
  }

  if (!builder) return state as LensSerializedState; // no other option

  const chartType = builder.getType(state.attributes);

  if (!builder.isSupported(chartType)) {
    return state as LensSerializedState;
  }

  if (!state.attributes) {
    throw new Error('attributes are missing');
  }

  // check if already converted
  if (!isLensAPIFormat(state.attributes)) {
    return state as LensSerializedState;
  }

  const { attributes: apiAttributes } = state;
  const attributes = withLensTransformErrorReporting(
    { builder, direction: 'from_api', source: 'embeddable', config: apiAttributes },
    () => builder.fromAPIFormat(apiAttributes)
  );

  return {
    ...state,
    attributes,
  };
}

/**
 * !Important! call stripInheritedContext before transforming to API config
 */
export function transformToApiConfig(state: StrippedLensState): LensSerializedAPIConfig {
  const { ref_id, attributes } = state;

  if (ref_id) {
    return {
      ref_id,
    };
  }

  const builder = getLensBuilder();

  if (!builder?.isEnabled) {
    // builder not enabled, return the state as is
    return state as LensByValueSerializedAPIConfig;
  }

  const chartType = builder.getType(attributes);

  if (!builder.isSupported(chartType)) {
    // TODO: remove this once all formats are supported
    return state as LensByValueSerializedAPIConfig;
  }

  if (!attributes) {
    throw new Error('attributes are missing');
  }

  const lensAttributes = {
    ...attributes,
    visualizationType: attributes.visualizationType ?? LENS_UNKNOWN_VIS,
  };
  const apiConfigAttributes = withLensTransformErrorReporting(
    { builder, direction: 'to_api', source: 'embeddable', config: lensAttributes },
    () => builder.toAPIFormat(lensAttributes)
  );

  return {
    ...state,
    attributes: apiConfigAttributes,
  };
}

export function hasAnnotationGroupReference(state: LensRuntimeState, groupId: string): boolean {
  const refs = state.attributes?.references ?? [];
  return refs.some((ref) => ref.type === EVENT_ANNOTATION_GROUP_TYPE && ref.id === groupId);
}

/**
 * Returns updated state with library annotation group data for all by-reference
 * annotation layers that reference the given group ID, or undefined if no layers matched.
 *
 * Handles both hydrated layers (annotationGroupId on the layer) and persisted layers
 * (annotationGroupRef resolved via the references array).
 */
export function updateAttributesWithAnnotation(
  state: LensRuntimeState,
  groupId: string,
  libraryGroup: EventAnnotationGroupConfig
): LensRuntimeState | undefined {
  const { attributes } = state;
  if (attributes.visualizationType !== 'lnsXY') return undefined;

  const visState = attributes.state.visualization as XYVisualizationState | undefined;
  if (!visState?.layers) return undefined;

  // In the persisted form, annotation layers use annotationGroupRef (a reference name)
  // instead of annotationGroupId. Build a lookup to resolve these via the references array.
  const refNameToGroupId = new Map<string, string>();
  for (const ref of attributes.references ?? []) {
    if (ref.type === EVENT_ANNOTATION_GROUP_TYPE) {
      refNameToGroupId.set(ref.name, ref.id);
    }
  }

  let changed = false;
  const layers = visState.layers.map((layer) => {
    // Hydrated form: annotationGroupId is directly on the layer during inline editing
    // and on saved dashboards after injection.
    if ('annotationGroupId' in layer && layer.annotationGroupId === groupId) {
      changed = true;
      return {
        ...(layer as XYByReferenceAnnotationLayerConfig),
        annotations: structuredClone(libraryGroup.annotations),
        ignoreGlobalFilters: libraryGroup.ignoreGlobalFilters,
        indexPatternId: libraryGroup.indexPatternId,
        __lastSaved: libraryGroup,
      };
    }

    // Persisted form: duplicated panels on unsaved dashboards store annotationGroupRef
    // instead of annotationGroupId — resolve it via the references array.
    if (
      'annotationGroupRef' in layer &&
      refNameToGroupId.get((layer as { annotationGroupRef: string }).annotationGroupRef) === groupId
    ) {
      changed = true;
      return {
        layerId: layer.layerId,
        layerType: layer.layerType,
        annotationGroupId: groupId,
        annotations: structuredClone(libraryGroup.annotations),
        ignoreGlobalFilters: libraryGroup.ignoreGlobalFilters,
        indexPatternId: libraryGroup.indexPatternId,
        __lastSaved: libraryGroup,
      } as XYByReferenceAnnotationLayerConfig;
    }

    return layer;
  });

  return changed
    ? {
        ...state,
        attributes: {
          ...attributes,
          state: { ...attributes.state, visualization: { ...visState, layers } },
        },
      }
    : undefined;
}

/**
 * Saves all modified linked (by-reference) annotation layers to the library.
 * Each layer with local changes is committed via `updateAnnotationGroup`, which
 * also fires `annotationGroupUpdated$` to notify other panels.
 *
 * Returns an immutably-updated viz state with `__lastSaved` synced on each
 * saved layer, so serialization produces clean by-reference layers rather than
 * "linked with local changes" layers.
 */
export async function saveUpdatedLinkedAnnotationsToLibrary(
  visState: unknown,
  eventAnnotationService: EventAnnotationServiceType
): Promise<unknown> {
  const XYVisualizationState = visState as XYVisualizationState | undefined;
  if (!XYVisualizationState?.layers) return visState;

  let updatedLayers: XYVisualizationState['layers'] | undefined;

  for (let i = 0; i < XYVisualizationState.layers.length; i++) {
    const layer = XYVisualizationState.layers[i];
    if (
      'annotationGroupId' in layer &&
      '__lastSaved' in layer &&
      !fastIsEqual(
        {
          annotations: layer.annotations,
          ignoreGlobalFilters: layer.ignoreGlobalFilters,
          indexPatternId: layer.indexPatternId,
        },
        {
          annotations: (layer as XYByReferenceAnnotationLayerConfig).__lastSaved.annotations,
          ignoreGlobalFilters: (layer as XYByReferenceAnnotationLayerConfig).__lastSaved
            .ignoreGlobalFilters,
          indexPatternId: (layer as XYByReferenceAnnotationLayerConfig).__lastSaved.indexPatternId,
        }
      )
    ) {
      const refLayer = layer as XYByReferenceAnnotationLayerConfig;
      const groupConfig: EventAnnotationGroupConfig = {
        annotations: refLayer.annotations,
        indexPatternId: refLayer.indexPatternId,
        ignoreGlobalFilters: refLayer.ignoreGlobalFilters,
        title: refLayer.__lastSaved.title,
        description: refLayer.__lastSaved.description,
        tags: refLayer.__lastSaved.tags,
        dataViewSpec: refLayer.__lastSaved.dataViewSpec,
      };

      await eventAnnotationService.updateAnnotationGroup(groupConfig, refLayer.annotationGroupId);

      if (!updatedLayers) {
        updatedLayers = [...XYVisualizationState.layers];
      }
      updatedLayers[i] = { ...refLayer, __lastSaved: groupConfig };
    }
  }

  if (!updatedLayers) return visState;

  return { ...XYVisualizationState, layers: updatedLayers };
}
