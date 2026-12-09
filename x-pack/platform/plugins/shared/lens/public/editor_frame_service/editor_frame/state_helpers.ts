/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Reference } from '@kbn/content-management-utils';
import type { IUiSettingsClient, HttpStart } from '@kbn/core/public';
import type { VisualizeFieldContext } from '@kbn/ui-actions-plugin/public';
import { difference } from 'lodash';
import type { DataViewsContract, DataViewSpec } from '@kbn/data-views-plugin/public';
import type { IStorageWrapper } from '@kbn/kibana-utils-browser';
import { DEFAULT_COLOR_MAPPING_CONFIG } from '@kbn/coloring';
import { DataViewPersistableStateService } from '@kbn/data-views-plugin/common';
import type { DataPublicPluginStart, TimefilterContract } from '@kbn/data-plugin/public';
import type { EventAnnotationServiceType } from '@kbn/event-annotation-plugin/public';
import {
  type EventAnnotationGroupConfig,
  EVENT_ANNOTATION_GROUP_TYPE,
} from '@kbn/event-annotation-common';
import type {
  Datasource,
  DatasourceMap,
  IndexPattern,
  IndexPatternMap,
  IndexPatternRef,
  InitializationOptions,
  VisualizationMap,
  VisualizeEditorContext,
  SuggestionRequest,
  DatasourceState,
  DatasourceStates,
  VisualizationState,
  DocumentToExpressionReturnType,
  LensDocument,
  TextBasedPersistedState,
  AnnotationGroupParams,
} from '@kbn/lens-common';
import { COLOR_MAPPING_OFF_BY_DEFAULT } from '../../../common/constants';

import { buildExpression } from './expression_helpers';
import { getActiveDatasourceIdFromDoc, sortDataViewRefs } from '../../utils';
import { readFromStorage } from '../../settings_storage';
import {
  loadIndexPatternRefs,
  loadIndexPatterns,
  ensureESQLTimeFieldOnAdHocDataViews,
} from '../../data_views_service/loader';
import { withEsqlLayerDataViewSpecs } from '../../data_views_service/esql_layer_data_view_specs';
import { getDatasourceLayers } from '../../state_management/utils';
import { applyStateHydration } from '../../state_hydration';
import {
  getResolvedAnnotationGroupKey,
  resolveAnnotationGroup,
} from '../../annotation_group_extensions';

// there are 2 ways of coloring, the color mapping where the user can map specific colors to
// specific terms, and the palette assignment where the colors are assinged automatically
// by a palette with rotating the colors
const COLORING_METHOD: SuggestionRequest['mainPalette'] = COLOR_MAPPING_OFF_BY_DEFAULT
  ? {
      type: 'legacyPalette',
      value: {
        name: 'default',
        type: 'palette',
      },
    }
  : { type: 'colorMapping', value: { ...DEFAULT_COLOR_MAPPING_CONFIG } };

function getIndexPatterns(
  annotationGroupDataviewIds: string[],
  references?: Reference[],
  initialContext?: VisualizeFieldContext | VisualizeEditorContext,
  initialId?: string,
  adHocDataviews?: string[]
) {
  const indexPatternIds = [...annotationGroupDataviewIds];

  // use the initialId only when no context is passed over
  if (!initialContext && initialId) {
    indexPatternIds.push(initialId);
  }
  if (initialContext) {
    if ('isVisualizeAction' in initialContext) {
      indexPatternIds.push(...initialContext.indexPatternIds);
    } else {
      indexPatternIds.push(initialContext.dataViewSpec.id!);
    }
  }

  if (references) {
    for (const reference of references) {
      if (reference.type === 'index-pattern') {
        indexPatternIds.push(reference.id);
      }
    }
  }
  if (adHocDataviews) {
    indexPatternIds.push(...adHocDataviews);
  }
  return [...new Set(indexPatternIds)];
}

const getLastUsedIndexPatternId = (
  storage: IStorageWrapper,
  indexPatternRefs: IndexPatternRef[]
) => {
  const indexPattern = readFromStorage(storage, 'indexPatternId');
  return indexPattern && indexPatternRefs.find((i) => i.id === indexPattern)?.id;
};

const getRefsForAdHocDataViewsFromContext = (
  indexPatternRefs: IndexPatternRef[],
  usedIndexPatternsIds: string[],
  indexPatterns: Record<string, IndexPattern>
) => {
  const indexPatternIds = indexPatternRefs.map(({ id }) => id);
  const adHocDataViewsIds = usedIndexPatternsIds.filter((id) => !indexPatternIds.includes(id));

  const adHocDataViewsList = Object.values(indexPatterns).filter(({ id }) =>
    adHocDataViewsIds.includes(id)
  );
  return adHocDataViewsList.map(({ id, title, name }) => ({ id, title, name }));
};

export async function initializeDataViews(
  {
    dataViews,
    datasourceMap,
    datasourceStates,
    storage,
    defaultIndexPatternId,
    references,
    initialContext,
    adHocDataViews: persistedAdHocDataViews,
    annotationGroups,
  }: {
    dataViews: DataViewsContract;
    datasourceMap: DatasourceMap;
    datasourceStates: DatasourceStates;
    defaultIndexPatternId: string;
    storage: IStorageWrapper;
    references?: Reference[];
    initialContext?: VisualizeFieldContext | VisualizeEditorContext;
    adHocDataViews?: Record<string, DataViewSpec>;
    annotationGroups: Record<string, EventAnnotationGroupConfig>;
  },
  options?: InitializationOptions
) {
  const adHocDataViews = Object.fromEntries(
    Object.entries(persistedAdHocDataViews || {}).map(([id, persistedSpec]) => {
      const spec = DataViewPersistableStateService.inject(persistedSpec, references || []);
      return [id, spec];
    })
  );

  const annotationGroupValues = Object.values(annotationGroups);
  for (const group of annotationGroupValues) {
    if (group.dataViewSpec?.id) {
      adHocDataViews[group.dataViewSpec.id] = group.dataViewSpec;
    }
  }

  const { isFullEditor } = options ?? {};

  // make it explicit or TS will infer never[] and break few lines down
  const indexPatternRefs: IndexPatternRef[] = await (isFullEditor
    ? loadIndexPatternRefs(dataViews)
    : []);

  // if no state is available, use the fallbackId
  const lastUsedIndexPatternId = getLastUsedIndexPatternId(storage, indexPatternRefs);
  const fallbackId = lastUsedIndexPatternId || defaultIndexPatternId || indexPatternRefs[0]?.id;
  const initialId =
    !initialContext &&
    Object.keys(datasourceMap).every((datasourceId) => !datasourceStates[datasourceId]?.state)
      ? fallbackId
      : undefined;

  const adHocDataviewsIds: string[] = Object.keys(adHocDataViews || {});

  const usedIndexPatternsIds = getIndexPatterns(
    annotationGroupValues.map((group) => group.indexPatternId),
    references,
    initialContext,
    initialId,
    adHocDataviewsIds
  );

  // load them
  const availableIndexPatterns = new Set(indexPatternRefs.map(({ id }: IndexPatternRef) => id));

  const notUsedPatterns: string[] = difference([...availableIndexPatterns], usedIndexPatternsIds);

  const indexPatterns = await loadIndexPatterns({
    dataViews,
    patterns: usedIndexPatternsIds,
    notUsedPatterns,
    cache: {},
    adHocDataViews,
  });

  const adHocDataViewsRefs = getRefsForAdHocDataViewsFromContext(
    indexPatternRefs,
    usedIndexPatternsIds,
    indexPatterns
  );
  return {
    indexPatternRefs: sortDataViewRefs([...indexPatternRefs, ...adHocDataViewsRefs]),
    indexPatterns,
  };
}

interface LayerWithGroupParams {
  annotationGroupRef: string;
  annotationGroupParams: AnnotationGroupParams;
}

const isLayerWithGroupParams = (layer: unknown): layer is LayerWithGroupParams =>
  typeof layer === 'object' &&
  layer !== null &&
  'annotationGroupRef' in layer &&
  typeof layer.annotationGroupRef === 'string' &&
  'annotationGroupParams' in layer &&
  typeof layer.annotationGroupParams === 'object' &&
  layer.annotationGroupParams !== null;

const initializeEventAnnotationGroups = async (
  eventAnnotationService: EventAnnotationServiceType,
  references?: Reference[],
  /** The persisted visualization state, whose library layers may narrow their group. */
  visualizationState?: unknown
) => {
  const annotationGroups: Record<string, EventAnnotationGroupConfig> = {};

  await Promise.allSettled(
    (references || [])
      .filter((ref) => ref.type === EVENT_ANNOTATION_GROUP_TYPE)
      .map(({ id }) =>
        eventAnnotationService.loadAnnotationGroup(id).then((group) => {
          annotationGroups[id] = group;
        })
      )
  );

  // A layer with choices in its group owner's controls draws the group as resolved with them,
  // kept next to the plain group under its own key.
  const { layers } = (visualizationState ?? {}) as { layers?: unknown[] };
  await Promise.allSettled(
    (layers ?? []).filter(isLayerWithGroupParams).map(async (layer) => {
      const groupId = references?.find(({ name }) => name === layer.annotationGroupRef)?.id;
      const group = groupId ? annotationGroups[groupId] : undefined;
      if (!groupId || !group) {
        return;
      }
      annotationGroups[getResolvedAnnotationGroupKey(groupId, layer.annotationGroupParams)] =
        await resolveAnnotationGroup(groupId, group, layer.annotationGroupParams);
    })
  );

  return annotationGroups;
};

/**
 * This function composes both initializeDataViews & initializeDatasources into a single call
 */
export async function initializeSources(
  {
    dataViews,
    eventAnnotationService,
    datasourceMap,
    visualizationMap,
    visualizationState,
    datasourceStates,
    storage,
    defaultIndexPatternId,
    references,
    internalReferences,
    initialContext,
    adHocDataViews,
    http,
    projectRouting,
  }: {
    dataViews: DataViewsContract;
    eventAnnotationService: EventAnnotationServiceType;
    datasourceMap: DatasourceMap;
    visualizationMap: VisualizationMap;
    visualizationState: VisualizationState;
    datasourceStates: DatasourceStates;
    defaultIndexPatternId: string;
    storage: IStorageWrapper;
    /** References to saved objects. Only these tell a saved data view from an ES|QL dataset. */
    references?: Reference[];
    /** References of the ad hoc data views of the chart, kept apart from the saved ones. */
    internalReferences?: Reference[];
    initialContext?: VisualizeFieldContext | VisualizeEditorContext;
    adHocDataViews?: Record<string, DataViewSpec>;
    http?: HttpStart;
    projectRouting?: string;
  },
  options?: InitializationOptions
) {
  const allReferences = internalReferences
    ? [...(references ?? []), ...internalReferences]
    : references;
  const annotationGroups = await initializeEventAnnotationGroups(
    eventAnnotationService,
    allReferences,
    visualizationState.state
  );

  // Regenerate ESQL ad-hoc DataViews once at editor initialization.
  // This replaces potentially stale persisted specs with fresh ones derived
  // from the actual ES|QL queries, including time field detection via http.
  const textBasedState = datasourceStates.textBased?.state as TextBasedPersistedState | undefined;
  const refreshedAdHocDataViews = await ensureESQLTimeFieldOnAdHocDataViews({
    adHocDataViews: withEsqlLayerDataViewSpecs(adHocDataViews, textBasedState?.layers, references),
    textBasedState,
    dataViewsService: dataViews,
    http,
    projectRouting,
  });

  const { indexPatternRefs, indexPatterns } = await initializeDataViews(
    {
      datasourceMap,
      datasourceStates,
      initialContext,
      dataViews,
      storage,
      defaultIndexPatternId,
      references: allReferences,
      adHocDataViews: refreshedAdHocDataViews,
      annotationGroups,
    },
    options
  );

  const initializedDatasourceStates = initializeDatasources({
    datasourceMap,
    datasourceStates,
    initialContext,
    indexPatternRefs,
    indexPatterns,
    references: allReferences,
  });

  const initializedVisualizationState = initializeVisualization({
    visualizationMap,
    visualizationState,
    datasourceStates,
    references: allReferences,
    initialContext,
    annotationGroups,
  });

  const hydratedState = applyStateHydration({
    visualizationId: visualizationState.activeId,
    visualizationState: initializedVisualizationState,
    datasourceStates: initializedDatasourceStates,
    context: 'editor',
    indexPatterns,
  });

  return {
    indexPatterns,
    indexPatternRefs,
    annotationGroups,
    datasourceStates: hydratedState.datasourceStates,
    visualizationState: hydratedState.visualizationState,
  };
}

export function initializeVisualization({
  visualizationMap,
  visualizationState,
  datasourceStates,
  references,
  annotationGroups,
}: {
  visualizationState: VisualizationState;
  visualizationMap: VisualizationMap;
  datasourceStates: DatasourceStates;
  references?: Reference[];
  initialContext?: VisualizeFieldContext | VisualizeEditorContext;
  annotationGroups: Record<string, EventAnnotationGroupConfig>;
}) {
  if (visualizationState?.activeId) {
    return (
      visualizationMap[visualizationState.activeId]?.initialize(
        () => '',
        visualizationState.state,
        COLORING_METHOD,
        datasourceStates,
        // initialize a new visualization with the color mapping off
        annotationGroups,
        references
      ) ?? visualizationState.state
    );
  }
  return visualizationState.state;
}

export function initializeDatasources({
  datasourceMap,
  datasourceStates,
  indexPatternRefs,
  indexPatterns,
  references,
  initialContext,
}: {
  datasourceMap: DatasourceMap;
  datasourceStates: DatasourceStates;
  indexPatterns: Record<string, IndexPattern>;
  indexPatternRefs: IndexPatternRef[];
  references?: Reference[];
  initialContext?: VisualizeFieldContext | VisualizeEditorContext;
}) {
  // init datasources
  const states: DatasourceStates = {};
  for (const [datasourceId, datasource] of Object.entries(datasourceMap)) {
    if (datasourceStates[datasourceId]) {
      const state = datasource.initialize(
        datasourceStates[datasourceId].state || undefined,
        references,
        initialContext,
        indexPatternRefs,
        indexPatterns
      );
      states[datasourceId] = { isLoading: false, state };
    }
  }
  return states;
}

export async function persistedStateToExpression(
  datasourceMap: DatasourceMap,
  visualizations: VisualizationMap,
  doc: LensDocument,
  services: {
    uiSettings: IUiSettingsClient;
    storage: IStorageWrapper;
    dataViews: DataViewsContract;
    timefilter: TimefilterContract;
    nowProvider: DataPublicPluginStart['nowProvider'];
    eventAnnotationService: EventAnnotationServiceType;
    forceDSL?: boolean;
    http?: HttpStart;
    projectRouting?: string;
  }
): Promise<DocumentToExpressionReturnType> {
  const {
    state: {
      visualization: persistedVisualizationState,
      datasourceStates: persistedDatasourceStates,
      adHocDataViews,
      internalReferences,
    },
    visualizationType,
    references,
    title,
    description,
  } = doc;
  if (!visualizationType) {
    return {
      ast: null,
      indexPatterns: {},
      indexPatternRefs: [],
      activeVisualizationState: null,
      activeDatasourceState: null,
    };
  }

  const annotationGroups = await initializeEventAnnotationGroups(
    services.eventAnnotationService,
    references,
    persistedVisualizationState
  );

  const visualization = visualizations[visualizationType!];
  const datasourceStatesFromSO = Object.fromEntries(
    Object.entries(persistedDatasourceStates).map(([id, state]) => [
      id,
      { isLoading: false, state },
    ])
  );

  // Ensure ESQL ad-hoc DataViews have the correct time field before
  // initializing DataViews — same as in initializeSources for the editor path.
  const textBasedState = datasourceStatesFromSO.textBased?.state as
    | TextBasedPersistedState
    | undefined;
  const refreshedAdHocDataViews = await ensureESQLTimeFieldOnAdHocDataViews({
    adHocDataViews: withEsqlLayerDataViewSpecs(adHocDataViews, textBasedState?.layers, references),
    textBasedState,
    dataViewsService: services.dataViews,
    http: services.http,
    projectRouting: services.projectRouting,
  });

  const { indexPatterns, indexPatternRefs } = await initializeDataViews(
    {
      datasourceMap,
      datasourceStates: datasourceStatesFromSO,
      references,
      dataViews: services.dataViews,
      storage: services.storage,
      defaultIndexPatternId: services.uiSettings.get('defaultIndex'),
      adHocDataViews: refreshedAdHocDataViews,
      annotationGroups,
    },
    { isFullEditor: false }
  );
  const initializedDatasourceStates = initializeDatasources({
    datasourceMap,
    datasourceStates: datasourceStatesFromSO,
    references: [...references, ...(internalReferences || [])],
    indexPatterns,
    indexPatternRefs,
  });

  const initializedVisualizationState = initializeVisualization({
    visualizationMap: visualizations,
    visualizationState: {
      state: persistedVisualizationState,
      activeId: visualizationType,
      selectedLayerId: null,
    },
    datasourceStates: initializedDatasourceStates,
    annotationGroups,
    references: [...references, ...(internalReferences || [])],
  });

  const hydratedState = applyStateHydration({
    visualizationId: visualizationType,
    visualizationState: initializedVisualizationState,
    datasourceStates: initializedDatasourceStates,
    context: 'expression',
    indexPatterns,
  });

  const datasourceLayers = getDatasourceLayers(
    hydratedState.datasourceStates,
    datasourceMap,
    indexPatterns
  );

  const datasourceId = getActiveDatasourceIdFromDoc(doc);
  if (datasourceId == null) {
    return {
      ast: null,
      indexPatterns,
      indexPatternRefs,
      activeVisualizationState: hydratedState.visualizationState,
      activeDatasourceState: null,
    };
  }

  const currentTimeRange = services.timefilter.getAbsoluteTime();

  return {
    ast: buildExpression({
      title,
      description,
      visualization,
      visualizationState: hydratedState.visualizationState,
      datasourceMap,
      datasourceStates: hydratedState.datasourceStates,
      datasourceLayers,
      indexPatterns,
      dateRange: { fromDate: currentTimeRange.from, toDate: currentTimeRange.to },
      forceDSL: services.forceDSL,
      nowInstant: services.nowProvider.get(),
    }),
    activeVisualizationState: hydratedState.visualizationState,
    activeDatasourceState: hydratedState.datasourceStates[datasourceId]?.state,
    indexPatterns,
    indexPatternRefs,
  };
}

export function getMissingIndexPattern(
  currentDatasource: Datasource | null | undefined,
  currentDatasourceState: DatasourceState | null,
  indexPatterns: IndexPatternMap
) {
  if (
    currentDatasourceState?.isLoading ||
    currentDatasourceState?.state == null ||
    currentDatasource == null
  ) {
    return [];
  }
  const missingIds = currentDatasource.checkIntegrity(currentDatasourceState.state, indexPatterns);
  if (!missingIds.length) {
    return [];
  }
  return missingIds;
}
