/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { LensConfigBuilder } from './config_builder';
export {
  LENS_ERROR_CODES,
  LENS_ERROR_TYPE,
  isLensErrorCode,
  LensError,
  InvalidConfigurationError,
  DataViewNotFoundError,
  DatasourceNotFoundError,
  DatasourceUnsupportedError,
} from './errors';
export type { LensErrorCode } from './errors';
export type {
  DataViewsCommon,
  LensAttributes,
  ChartType,
  TimeRange,
  LensLayerQuery,
  LensDataviewDataset,
  LensDatatableDataset,
  LensESQLDataset,
  LensDataset,
  LensBaseConfig,
  LensConfig,
  LensConfigOptions,
  LensReferenceLineLayer,
  LensAnnotationLayer,
  LensGaugeConfig,
  LensHeatmapConfig,
  LensMetricConfig,
  LensMosaicConfig,
  LensPieConfig,
  LensRegionMapConfig,
  LensTableConfig,
  LensTagCloudConfig,
  LensTreeMapConfig,
  LensXYConfig,
  LensSeriesLayer,
  LensBaseLayer,
  LensFormatConfig,
  LensXYConfigBase,
  LensBreakdownConfig,
  LensLegendConfig,
  LensYBoundsConfig,
} from './types';

export {
  isLensESQLConfig,
  getLensESQLQuery,
  isLensDSLConfig,
  isLensAPIFormat,
  isLensLegacyFormat,
  isLensLegacyAttributes,
} from './utils';

export * from './schema';
