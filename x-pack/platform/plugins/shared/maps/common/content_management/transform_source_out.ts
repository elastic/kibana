/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SOURCE_TYPES } from '../constants';
import type { MaybeLegacyCamelCased } from './types';
import type {
  AbstractESAggSourceDescriptor,
  AbstractESJoinSourceDescriptor,
  AbstractESSourceDescriptor,
  AggDescriptor,
  EMSFileSourceDescriptor,
  EMSTMSSourceDescriptor,
  ESDistanceSourceDescriptor,
  ESGeoGridSourceDescriptor,
  ESGeoLineSourceDescriptor,
  ESPewPewSourceDescriptor,
  ESQLSourceDescriptor,
  ESSearchSourceDescriptor,
  ESTermSourceDescriptor,
  KibanaTilemapSourceDescriptor,
  MVTFieldDescriptor,
  SourceDescriptor,
  TiledSingleLayerVectorSourceDescriptor,
  WMSSourceDescriptor,
  XYZTMSSourceDescriptor,
  AnySourceDescriptor,
} from '../../server';

/**
 * Transforms a registered source. Sources from the source registry are registered
 * with the server and public source registries, so each environment provides its own implementation.
 */
export type TransformRegisteredSourceOut = (
  maybeLegacySource: AnySourceDescriptor
) => AnySourceDescriptor;

/**
 * Sources owned by maps: unknown keys are dropped and the output is snake_case.
 * Registered sources: returns the result of the registered transform.
 */
export function transformSourceOut(
  maybeLegacySource: AnySourceDescriptor | undefined,
  transformRegisteredSourceOut?: TransformRegisteredSourceOut
): SourceDescriptor | undefined {
  switch (maybeLegacySource?.type) {
    case SOURCE_TYPES.EMS_FILE:
      return transformEMSFileSourceOut(
        maybeLegacySource as MaybeLegacyCamelCased<EMSFileSourceDescriptor>
      );
    case SOURCE_TYPES.EMS_TMS:
      return transformEMSTMSSourceOut(
        maybeLegacySource as MaybeLegacyCamelCased<EMSTMSSourceDescriptor>
      );
    case SOURCE_TYPES.EMS_XYZ:
      return transformXYZTMSSourceOut(
        maybeLegacySource as MaybeLegacyCamelCased<XYZTMSSourceDescriptor>
      );
    case SOURCE_TYPES.KIBANA_TILEMAP:
      return transformKibanaTilemapSourceOut();
    case SOURCE_TYPES.WMS:
      return transformWMSSourceOut(maybeLegacySource as MaybeLegacyCamelCased<WMSSourceDescriptor>);
    case SOURCE_TYPES.MVT_SINGLE_LAYER:
      return transformMVTSingleLayerSourceOut(
        maybeLegacySource as MaybeLegacyCamelCased<TiledSingleLayerVectorSourceDescriptor>
      );
    case SOURCE_TYPES.ES_SEARCH:
      return transformESSearchSourceOut(
        maybeLegacySource as MaybeLegacyCamelCased<ESSearchSourceDescriptor>
      );
    case SOURCE_TYPES.ESQL:
      return transformESQLSourceOut(
        maybeLegacySource as MaybeLegacyCamelCased<ESQLSourceDescriptor>
      );
    case SOURCE_TYPES.ES_GEO_GRID:
      return transformESGeoGridSourceOut(
        maybeLegacySource as MaybeLegacyCamelCased<ESGeoGridSourceDescriptor>
      );
    case SOURCE_TYPES.ES_GEO_LINE:
      return transformESGeoLineSourceOut(
        maybeLegacySource as MaybeLegacyCamelCased<ESGeoLineSourceDescriptor>
      );
    case SOURCE_TYPES.ES_PEW_PEW:
      return transformESPewPewSourceOut(
        maybeLegacySource as MaybeLegacyCamelCased<ESPewPewSourceDescriptor>
      );
    case SOURCE_TYPES.ES_DISTANCE_SOURCE:
      return transformESDistanceSourceOut(
        maybeLegacySource as MaybeLegacyCamelCased<ESDistanceSourceDescriptor>
      );
    case SOURCE_TYPES.ES_TERM_SOURCE:
      return transformESTermSourceOut(
        maybeLegacySource as MaybeLegacyCamelCased<ESTermSourceDescriptor>
      );
    default:
      // sources from source registry
      return (
        maybeLegacySource && transformRegisteredSourceOut
          ? transformRegisteredSourceOut(maybeLegacySource)
          : maybeLegacySource
      ) as SourceDescriptor | undefined;
  }
}

// ---------------------------------------------------------------- EMS and raster sources
function transformEMSFileSourceOut(
  source: MaybeLegacyCamelCased<EMSFileSourceDescriptor>
): EMSFileSourceDescriptor {
  const tooltipProperties = source.tooltip_properties ?? source.tooltipProperties;
  return {
    type: SOURCE_TYPES.EMS_FILE,
    id: source.id!,
    ...(tooltipProperties !== undefined && {
      tooltip_properties: tooltipProperties,
    }),
  };
}

function transformEMSTMSSourceOut(
  source: MaybeLegacyCamelCased<EMSTMSSourceDescriptor>
): EMSTMSSourceDescriptor {
  const isAutoSelect = source.is_auto_select ?? source.isAutoSelect;
  const lightModeDefault = source.light_mode_default ?? source.lightModeDefault;
  return {
    type: SOURCE_TYPES.EMS_TMS,
    ...(source.id !== undefined && { id: source.id }),
    ...(isAutoSelect !== undefined && { is_auto_select: isAutoSelect }),
    ...(lightModeDefault !== undefined && {
      light_mode_default: lightModeDefault,
    }),
  };
}

function transformXYZTMSSourceOut(
  source: MaybeLegacyCamelCased<XYZTMSSourceDescriptor>
): XYZTMSSourceDescriptor {
  return {
    type: SOURCE_TYPES.EMS_XYZ,
    url_template: (source.url_template ?? source.urlTemplate)!,
  };
}

function transformKibanaTilemapSourceOut(): KibanaTilemapSourceDescriptor {
  return { type: SOURCE_TYPES.KIBANA_TILEMAP };
}

function transformWMSSourceOut(
  source: MaybeLegacyCamelCased<WMSSourceDescriptor>
): WMSSourceDescriptor {
  return {
    type: SOURCE_TYPES.WMS,
    service_url: (source.service_url ?? source.serviceUrl)!,
    layers: source.layers!,
    styles: source.styles!,
  };
}

function transformMVTFieldOut(field: MVTFieldDescriptor): MVTFieldDescriptor {
  return { name: field.name, type: field.type };
}

function transformMVTSingleLayerSourceOut(
  source: MaybeLegacyCamelCased<TiledSingleLayerVectorSourceDescriptor>
): TiledSingleLayerVectorSourceDescriptor {
  const maxSourceZoom = source.max_source_zoom ?? source.maxSourceZoom;
  const tooltipProperties = source.tooltip_properties ?? source.tooltipProperties;
  return {
    type: SOURCE_TYPES.MVT_SINGLE_LAYER,
    layer_name: (source.layer_name ?? source.layerName)!,
    url_template: (source.url_template ?? source.urlTemplate)!,
    min_source_zoom: (source.min_source_zoom ?? source.minSourceZoom)!,
    ...(maxSourceZoom !== undefined && { max_source_zoom: maxSourceZoom }),
    ...(Array.isArray(source.fields) && {
      fields: source.fields.map(transformMVTFieldOut),
    }),
    ...(tooltipProperties !== undefined && {
      tooltip_properties: tooltipProperties,
    }),
  };
}

// ---------------------------------------------------------------- Elasticsearch sources
function transformBaseESSourceOut(
  source: MaybeLegacyCamelCased<AbstractESSourceDescriptor>
): AbstractESSourceDescriptor {
  const applyForceRefresh = source.apply_force_refresh ?? source.applyForceRefresh;
  const applyGlobalQuery = source.apply_global_query ?? source.applyGlobalQuery;
  const applyGlobalTime = source.apply_global_time ?? source.applyGlobalTime;
  return {
    id: source.id!,
    index_pattern_id: (source.index_pattern_id ?? source.indexPatternId)!,
    ...(applyForceRefresh !== undefined && {
      apply_force_refresh: applyForceRefresh,
    }),
    ...(applyGlobalQuery !== undefined && {
      apply_global_query: applyGlobalQuery,
    }),
    ...(applyGlobalTime !== undefined && {
      apply_global_time: applyGlobalTime,
    }),
  };
}

function transformAggOut(agg: AggDescriptor): AggDescriptor {
  return {
    type: agg.type,
    ...('field' in agg && agg.field !== undefined && { field: agg.field }),
    ...(agg.label !== undefined && { label: agg.label }),
    ...('percentile' in agg && agg.percentile !== undefined && { percentile: agg.percentile }),
    ...(agg.mask && {
      mask: { operator: agg.mask.operator, value: agg.mask.value },
    }),
  } as AggDescriptor;
}

function transformBaseESAggSourceOut(
  source: MaybeLegacyCamelCased<AbstractESAggSourceDescriptor>
): AbstractESAggSourceDescriptor {
  return {
    ...transformBaseESSourceOut(source),
    ...(Array.isArray(source.metrics) && {
      metrics: source.metrics.map(transformAggOut),
    }),
  };
}

function transformESSearchSourceOut(
  source: MaybeLegacyCamelCased<ESSearchSourceDescriptor>
): ESSearchSourceDescriptor {
  const filterByMapBounds = source.filter_by_map_bounds ?? source.filterByMapBounds;
  const scalingType = source.scaling_type ?? source.scalingType;
  const sortField = source.sort_field ?? source.sortField;
  const sortOrder = source.sort_order ?? source.sortOrder;
  const topHitsGroupByTimeseries =
    source.top_hits_group_by_timeseries ?? source.topHitsGroupByTimeseries;
  const topHitsSplitField = source.top_hits_split_field ?? source.topHitsSplitField;
  const topHitsSize = source.top_hits_size ?? source.topHitsSize;
  const tooltipProperties = source.tooltip_properties ?? source.tooltipProperties;
  return {
    ...transformBaseESSourceOut(source),
    type: SOURCE_TYPES.ES_SEARCH,
    geo_field: (source.geo_field ?? source.geoField)!,
    ...(filterByMapBounds !== undefined && {
      filter_by_map_bounds: filterByMapBounds,
    }),
    ...(scalingType !== undefined && { scaling_type: scalingType }),
    ...(sortField !== undefined && { sort_field: sortField }),
    ...(sortOrder !== undefined && { sort_order: sortOrder }),
    ...(topHitsGroupByTimeseries !== undefined && {
      top_hits_group_by_timeseries: topHitsGroupByTimeseries,
    }),
    ...(topHitsSplitField !== undefined && {
      top_hits_split_field: topHitsSplitField,
    }),
    ...(topHitsSize !== undefined && { top_hits_size: topHitsSize }),
    ...(tooltipProperties !== undefined && {
      tooltip_properties: tooltipProperties,
    }),
  };
}

function transformESQLSourceOut(
  source: MaybeLegacyCamelCased<ESQLSourceDescriptor>
): ESQLSourceDescriptor {
  const applyForceRefresh = source.apply_force_refresh ?? source.applyForceRefresh;
  const dateField = source.date_field ?? source.dateField;
  const geoField = source.geo_field ?? source.geoField;
  const narrowByMapBounds = source.narrow_by_map_bounds ?? source.narrowByMapBounds;
  const narrowByGlobalSearch = source.narrow_by_global_search ?? source.narrowByGlobalSearch;
  const narrowByGlobalTime = source.narrow_by_global_time ?? source.narrowByGlobalTime;
  return {
    type: SOURCE_TYPES.ESQL,
    id: source.id!,
    esql: source.esql!,
    ...(applyForceRefresh !== undefined && {
      apply_force_refresh: applyForceRefresh,
    }),
    ...(dateField !== undefined && { date_field: dateField }),
    ...(geoField !== undefined && { geo_field: geoField }),
    ...(narrowByMapBounds !== undefined && {
      narrow_by_map_bounds: narrowByMapBounds,
    }),
    ...(narrowByGlobalSearch !== undefined && {
      narrow_by_global_search: narrowByGlobalSearch,
    }),
    ...(narrowByGlobalTime !== undefined && {
      narrow_by_global_time: narrowByGlobalTime,
    }),
    ...(source.resolution !== undefined && { resolution: source.resolution }),
  };
}

function transformESGeoGridSourceOut(
  source: MaybeLegacyCamelCased<ESGeoGridSourceDescriptor>
): ESGeoGridSourceDescriptor {
  return {
    ...transformBaseESAggSourceOut(source),
    type: SOURCE_TYPES.ES_GEO_GRID,
    geo_field: (source.geo_field ?? source.geoField)!,
    request_type: (source.request_type ?? source.requestType)!,
    resolution: source.resolution!,
  };
}

function transformESGeoLineSourceOut(
  source: MaybeLegacyCamelCased<ESGeoLineSourceDescriptor>
): ESGeoLineSourceDescriptor {
  const groupByTimeseries = source.group_by_timeseries ?? source.groupByTimeseries;
  const lineSimplificationSize = source.line_simplification_size ?? source.lineSimplificationSize;
  const splitField = source.split_field ?? source.splitField;
  const sortField = source.sort_field ?? source.sortField;
  return {
    ...transformBaseESAggSourceOut(source),
    type: SOURCE_TYPES.ES_GEO_LINE,
    geo_field: (source.geo_field ?? source.geoField)!,
    ...(groupByTimeseries !== undefined && {
      group_by_timeseries: groupByTimeseries,
    }),
    ...(lineSimplificationSize !== undefined && {
      line_simplification_size: lineSimplificationSize,
    }),
    ...(splitField !== undefined && { split_field: splitField }),
    ...(sortField !== undefined && { sort_field: sortField }),
  };
}

function transformESPewPewSourceOut(
  source: MaybeLegacyCamelCased<ESPewPewSourceDescriptor>
): ESPewPewSourceDescriptor {
  return {
    ...transformBaseESAggSourceOut(source),
    type: SOURCE_TYPES.ES_PEW_PEW,
    dest_geo_field: (source.dest_geo_field ?? source.destGeoField)!,
    source_geo_field: (source.source_geo_field ?? source.sourceGeoField)!,
  };
}

// ---------------------------------------------------------------- Elasticsearch join sources
function transformBaseESJoinSourceOut(
  source: MaybeLegacyCamelCased<AbstractESJoinSourceDescriptor>
): Omit<AbstractESJoinSourceDescriptor, 'type'> {
  // where_query contains Elasticsearch DSL. Contents must be returned as stored.
  const whereQuery = source.where_query ?? source.whereQuery;
  return {
    ...transformBaseESAggSourceOut(source),
    ...(whereQuery !== undefined && { where_query: whereQuery }),
  };
}

function transformESDistanceSourceOut(
  source: MaybeLegacyCamelCased<ESDistanceSourceDescriptor>
): ESDistanceSourceDescriptor {
  return {
    ...transformBaseESJoinSourceOut(source),
    type: SOURCE_TYPES.ES_DISTANCE_SOURCE,
    distance: source.distance!,
    geo_field: (source.geo_field ?? source.geoField)!,
  };
}

function transformESTermSourceOut(
  source: MaybeLegacyCamelCased<ESTermSourceDescriptor>
): ESTermSourceDescriptor {
  return {
    ...transformBaseESJoinSourceOut(source),
    type: SOURCE_TYPES.ES_TERM_SOURCE,
    term: source.term!,
    ...(source.size !== undefined && { size: source.size }),
  };
}
