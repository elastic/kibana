/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export type { GetConfigFn } from './src/types';
export { UI_SETTINGS, DEFAULT_HISTOGRAM_BAR_TARGET } from './src/constants';
export {
  getDateHistogramMaxBuckets,
  DEFAULT_DATE_HISTOGRAM_MAX_BUCKETS,
} from './src/get_date_histogram_max_buckets';
export { getEsQueryConfig, getEsQueryConfigAsync } from './src/es_query';
export {
  tabifyDocs,
  flattenHit,
  getFlattenedFieldsComparator,
  type FlattenedFieldsComparator,
} from './src/search/tabify';
