/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SOURCE_TYPES } from '../constants';
import type {
  AbstractESAggSourceDescriptor,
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
} from '../../server';

/*
 * Stored source keys are snake_case or legacy camelCase. Output keys are snake_case.
 * Each key is read from its snake_case spelling first and its camelCase spelling second.
 * Stored source may also contain legacy or client-only keys that are not in the current schema.
 * Output only contains the keys defined in the source schema.
 * Sources not owned by maps are returned as stored.
 */

type MaybeLegacyCamelCased = Record<string, any>;

export function transformSourceOut(source: MaybeLegacyCamelCased): SourceDescriptor {
  switch (source.type) {
    case SOURCE_TYPES.EMS_FILE:
      return transformEMSFileSourceOut(source);
    case SOURCE_TYPES.EMS_TMS:
      return transformEMSTMSSourceOut(source);
    case SOURCE_TYPES.EMS_XYZ:
      return transformXYZTMSSourceOut(source);
    case SOURCE_TYPES.KIBANA_TILEMAP:
      return transformKibanaTilemapSourceOut();
    case SOURCE_TYPES.WMS:
      return transformWMSSourceOut(source);
    case SOURCE_TYPES.MVT_SINGLE_LAYER:
      return transformMVTSingleLayerSourceOut(source);
    case SOURCE_TYPES.ES_SEARCH:
      return transformESSearchSourceOut(source);
    case SOURCE_TYPES.ESQL:
      return transformESQLSourceOut(source);
    case SOURCE_TYPES.ES_GEO_GRID:
      return transformESGeoGridSourceOut(source);
    case SOURCE_TYPES.ES_GEO_LINE:
      return transformESGeoLineSourceOut(source);
    case SOURCE_TYPES.ES_PEW_PEW:
      return transformESPewPewSourceOut(source);
    case SOURCE_TYPES.ES_DISTANCE_SOURCE:
      return transformESDistanceSourceOut(source);
    case SOURCE_TYPES.ES_TERM_SOURCE:
      return transformESTermSourceOut(source);
    default:
      // sources from source registry
      return source as SourceDescriptor;
  }
}

// ---------------------------------------------------------------- EMS and raster sources
function transformEMSFileSourceOut(source: MaybeLegacyCamelCased): EMSFileSourceDescriptor {
  const tooltipProperties = source.tooltip_properties ?? source.tooltipProperties;
  return {
    type: SOURCE_TYPES.EMS_FILE,
    id: source.id as string,
    ...(tooltipProperties !== undefined && {
      tooltip_properties: tooltipProperties as string[],
    }),
  };
}

function transformEMSTMSSourceOut(source: MaybeLegacyCamelCased): EMSTMSSourceDescriptor {
  const isAutoSelect = source.is_auto_select ?? source.isAutoSelect;
  const lightModeDefault = source.light_mode_default ?? source.lightModeDefault;
  return {
    type: SOURCE_TYPES.EMS_TMS,
    ...(source.id !== undefined && { id: source.id as string }),
    ...(isAutoSelect !== undefined && {
      is_auto_select: isAutoSelect as boolean,
    }),
    ...(lightModeDefault !== undefined && {
      light_mode_default: lightModeDefault as string,
    }),
  };
}

function transformXYZTMSSourceOut(source: MaybeLegacyCamelCased): XYZTMSSourceDescriptor {
  return {
    type: SOURCE_TYPES.EMS_XYZ,
    url_template: (source.url_template ?? source.urlTemplate) as string,
  };
}

function transformKibanaTilemapSourceOut(): KibanaTilemapSourceDescriptor {
  return { type: SOURCE_TYPES.KIBANA_TILEMAP };
}

function transformWMSSourceOut(source: MaybeLegacyCamelCased): WMSSourceDescriptor {
  return {
    type: SOURCE_TYPES.WMS,
    service_url: (source.service_url ?? source.serviceUrl) as string,
    layers: source.layers as string,
    styles: source.styles as string,
  };
}

function transformMVTFieldOut(field: MaybeLegacyCamelCased): MVTFieldDescriptor {
  return {
    name: field.name as string,
    type: field.type as MVTFieldDescriptor['type'],
  };
}

function transformMVTSingleLayerSourceOut(
  source: MaybeLegacyCamelCased
): TiledSingleLayerVectorSourceDescriptor {
  const layerName = source.layer_name ?? source.layerName;
  const maxSourceZoom = source.max_source_zoom ?? source.maxSourceZoom;
  const minSourceZoom = source.min_source_zoom ?? source.minSourceZoom;
  const urlTemplate = source.url_template ?? source.urlTemplate;
  const tooltipProperties = source.tooltip_properties ?? source.tooltipProperties;
  return {
    type: SOURCE_TYPES.MVT_SINGLE_LAYER,
    layer_name: layerName as string,
    url_template: urlTemplate as string,
    min_source_zoom: minSourceZoom as number,
    ...(maxSourceZoom !== undefined && {
      max_source_zoom: maxSourceZoom as number,
    }),
    ...(Array.isArray(source.fields) && {
      fields: source.fields.map(transformMVTFieldOut),
    }),
    ...(tooltipProperties !== undefined && {
      tooltip_properties: tooltipProperties as string[],
    }),
  };
}

// ---------------------------------------------------------------- Elasticsearch sources
function transformBaseESSourceOut(source: MaybeLegacyCamelCased): AbstractESSourceDescriptor {
  const applyForceRefresh = source.apply_force_refresh ?? source.applyForceRefresh;
  const applyGlobalQuery = source.apply_global_query ?? source.applyGlobalQuery;
  const applyGlobalTime = source.apply_global_time ?? source.applyGlobalTime;
  return {
    id: source.id as string,
    index_pattern_id: (source.index_pattern_id ?? source.indexPatternId) as string,
    ...(applyForceRefresh !== undefined && {
      apply_force_refresh: applyForceRefresh as boolean,
    }),
    ...(applyGlobalQuery !== undefined && {
      apply_global_query: applyGlobalQuery as boolean,
    }),
    ...(applyGlobalTime !== undefined && {
      apply_global_time: applyGlobalTime as boolean,
    }),
  };
}

function transformAggOut(agg: MaybeLegacyCamelCased): AggDescriptor {
  return {
    type: agg.type,
    ...(agg.field !== undefined && { field: agg.field as string }),
    ...(agg.label !== undefined && { label: agg.label as string }),
    ...(agg.percentile !== undefined && {
      percentile: agg.percentile as number,
    }),
    ...(agg.mask && {
      mask: { operator: agg.mask.operator, value: agg.mask.value as number },
    }),
  } as AggDescriptor;
}

function transformBaseESAggSourceOut(source: MaybeLegacyCamelCased): AbstractESAggSourceDescriptor {
  return {
    ...transformBaseESSourceOut(source),
    ...(Array.isArray(source.metrics) && {
      metrics: source.metrics.map(transformAggOut),
    }),
  };
}

function transformESSearchSourceOut(source: MaybeLegacyCamelCased): ESSearchSourceDescriptor {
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
    geo_field: (source.geo_field ?? source.geoField) as string,
    ...(filterByMapBounds !== undefined && {
      filter_by_map_bounds: filterByMapBounds as boolean,
    }),
    ...(scalingType !== undefined && {
      scaling_type: scalingType as ESSearchSourceDescriptor['scaling_type'],
    }),
    ...(sortField !== undefined && { sort_field: sortField as string }),
    ...(sortOrder !== undefined && {
      sort_order: sortOrder as ESSearchSourceDescriptor['sort_order'],
    }),
    ...(topHitsGroupByTimeseries !== undefined && {
      top_hits_group_by_timeseries: topHitsGroupByTimeseries as boolean,
    }),
    ...(topHitsSplitField !== undefined && {
      top_hits_split_field: topHitsSplitField as string,
    }),
    ...(topHitsSize !== undefined && { top_hits_size: topHitsSize as number }),
    ...(tooltipProperties !== undefined && {
      tooltip_properties: tooltipProperties as string[],
    }),
  };
}

function transformESQLSourceOut(source: MaybeLegacyCamelCased): ESQLSourceDescriptor {
  const applyForceRefresh = source.apply_force_refresh ?? source.applyForceRefresh;
  const dateField = source.date_field ?? source.dateField;
  const geoField = source.geo_field ?? source.geoField;
  const narrowByMapBounds = source.narrow_by_map_bounds ?? source.narrowByMapBounds;
  const narrowByGlobalSearch = source.narrow_by_global_search ?? source.narrowByGlobalSearch;
  const narrowByGlobalTime = source.narrow_by_global_time ?? source.narrowByGlobalTime;
  return {
    type: SOURCE_TYPES.ESQL,
    id: source.id as string,
    esql: source.esql as string,
    ...(applyForceRefresh !== undefined && {
      apply_force_refresh: applyForceRefresh as boolean,
    }),
    ...(dateField !== undefined && { date_field: dateField as string }),
    ...(geoField !== undefined && { geo_field: geoField as string }),
    ...(narrowByMapBounds !== undefined && {
      narrow_by_map_bounds: narrowByMapBounds as boolean,
    }),
    ...(narrowByGlobalSearch !== undefined && {
      narrow_by_global_search: narrowByGlobalSearch as boolean,
    }),
    ...(narrowByGlobalTime !== undefined && {
      narrow_by_global_time: narrowByGlobalTime as boolean,
    }),
    ...(source.resolution !== undefined && {
      resolution: source.resolution as ESQLSourceDescriptor['resolution'],
    }),
  };
}

function transformESGeoGridSourceOut(source: MaybeLegacyCamelCased): ESGeoGridSourceDescriptor {
  return {
    ...transformBaseESAggSourceOut(source),
    type: SOURCE_TYPES.ES_GEO_GRID,
    geo_field: (source.geo_field ?? source.geoField) as string,
    request_type: (source.request_type ??
      source.requestType) as ESGeoGridSourceDescriptor['request_type'],
    resolution: source.resolution as ESGeoGridSourceDescriptor['resolution'],
  };
}

function transformESGeoLineSourceOut(source: MaybeLegacyCamelCased): ESGeoLineSourceDescriptor {
  const groupByTimeseries = source.group_by_timeseries ?? source.groupByTimeseries;
  const lineSimplificationSize = source.line_simplification_size ?? source.lineSimplificationSize;
  const splitField = source.split_field ?? source.splitField;
  const sortField = source.sort_field ?? source.sortField;
  return {
    ...transformBaseESAggSourceOut(source),
    type: SOURCE_TYPES.ES_GEO_LINE,
    geo_field: (source.geo_field ?? source.geoField) as string,
    ...(groupByTimeseries !== undefined && {
      group_by_timeseries: groupByTimeseries as boolean,
    }),
    ...(lineSimplificationSize !== undefined && {
      line_simplification_size: lineSimplificationSize as number,
    }),
    ...(splitField !== undefined && { split_field: splitField as string }),
    ...(sortField !== undefined && { sort_field: sortField as string }),
  };
}

function transformESPewPewSourceOut(source: MaybeLegacyCamelCased): ESPewPewSourceDescriptor {
  return {
    ...transformBaseESAggSourceOut(source),
    type: SOURCE_TYPES.ES_PEW_PEW,
    dest_geo_field: (source.dest_geo_field ?? source.destGeoField) as string,
    source_geo_field: (source.source_geo_field ?? source.sourceGeoField) as string,
  };
}

// ---------------------------------------------------------------- Elasticsearch join sources
function transformBaseESJoinSourceOut(source: MaybeLegacyCamelCased) {
  // where_query contains Elasticsearch DSL. Contents must be returned as stored.
  const whereQuery = source.where_query ?? source.whereQuery;
  return {
    ...transformBaseESAggSourceOut(source),
    ...(whereQuery !== undefined && { where_query: whereQuery }),
  };
}

function transformESDistanceSourceOut(source: MaybeLegacyCamelCased): ESDistanceSourceDescriptor {
  return {
    ...transformBaseESJoinSourceOut(source),
    type: SOURCE_TYPES.ES_DISTANCE_SOURCE,
    distance: source.distance as number,
    geo_field: (source.geo_field ?? source.geoField) as string,
  };
}

function transformESTermSourceOut(source: MaybeLegacyCamelCased): ESTermSourceDescriptor {
  return {
    ...transformBaseESJoinSourceOut(source),
    type: SOURCE_TYPES.ES_TERM_SOURCE,
    term: source.term as string,
    ...(source.size !== undefined && { size: source.size as number }),
  };
}
