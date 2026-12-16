/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/* eslint-disable @typescript-eslint/consistent-type-definitions */

import type { KibanaExecutionContext } from '@kbn/core/public';
import type { Query } from '@kbn/data-plugin/common';
import type { Filter, ProjectRouting } from '@kbn/es-query';
import type { TimeRange } from '@kbn/es-query';
import type {
  DrawState,
  EditState,
  LayerDescriptor,
  MapCenter,
  MapExtent,
  MapSettings,
  Timeslice,
  TooltipState,
} from '../../../common/descriptor_types';

export interface MapExtentState {
  zoom: number;
  extent: MapExtent;
  center: MapCenter;
}

export type MapViewContext = MapExtentState & {
  buffer: MapExtent;
};

/**
 * The context the map's layers operate in: where the map is looking,
 * what search scope is applied to it, and what the user is doing on it.
 *
 * View (MAP_EXTENT_CHANGED): zoom, center, extent, buffer
 * Search scope (SET_QUERY, SET_EMBEDDABLE_SEARCH_CONTEXT): timeFilters, timeslice, query, filters,
 *   embeddableSearchContext, searchSessionId, searchSessionMapBuffer, projectRouting.
 *   Layers read these through getDataFilters to scope their data requests.
 * Interaction: mouseCoordinates, drawState, editState
 *
 * center, zoom, timeFilters, query and filters are also saved with the map, see mapStateKeys.
 * All other values are only valid while the map is open.
 *
 * Layers and map settings are not part of this context. They are stored beside it in MapReducerState.
 */
export type MapContext = Partial<MapViewContext> & {
  mouseCoordinates?: {
    lat: number;
    lon: number;
  };
  timeFilters?: TimeRange;
  timeslice?: Timeslice;
  query?: Query;
  filters: Filter[];
  embeddableSearchContext?: {
    query?: Query;
    filters: Filter[];
  };
  drawState?: DrawState;
  editState?: EditState;
  searchSessionId?: string;
  searchSessionMapBuffer?: MapExtent;
  projectRouting?: ProjectRouting;
};

export type MapReducerState = {
  executionContext: KibanaExecutionContext;
  mapInitError?: string | null;
  openTooltips: TooltipState[];
  mapContext: MapContext;
  selectedLayerId: string | null;
  layerList: LayerDescriptor[];
  waitingForMapReadyLayerList: LayerDescriptor[];
  settings: MapSettings;
  __rollbackSettings: MapSettings | null;
  __pauseSyncData: boolean;
};
