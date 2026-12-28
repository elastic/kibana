/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataViewField, DataView } from '@kbn/data-views-plugin/public';
import { type UiCounterMetricType } from '@kbn/analytics';
import type { Filter, Query, AggregateQuery, TimeRange } from '@kbn/es-query';
import type { SavedSearch } from '@kbn/saved-search-plugin/public';
import type { DataVisualizerTableState } from '@kbn/data-visualizer-plugin/common/types';

export interface RandomSamplingOption {
  mode: 'random_sampling';
  seed: string;
  probability: number;
}

export interface NormalSamplingOption {
  mode: 'normal_sampling';
  seed: string;
  shardSize: number;
}

export interface NoSamplingOption {
  mode: 'no_sampling';
  seed: string;
}

export type SamplingOption = RandomSamplingOption | NormalSamplingOption | NoSamplingOption;

export interface FieldStatisticsTableProps {
  /**
   * Determines which columns are displayed
   */
  columns: string[];
  /**
   * The used data view
   */
  dataView: DataView;
  /**
   * Saved search description
   */
  searchDescription?: string;
  /**
   * Saved search title
   */
  searchTitle?: string;
  /**
   * Optional saved search
   */
  savedSearch?: SavedSearch;
  /**
   * Optional query to update the table content
   */
  query?: Query | AggregateQuery;
  /**
   * Filters query to update the table content
   */
  filters?: Filter[];
  /**
   * Callback to add a filter to filter bar
   */
  onAddFilter?: (field: DataViewField | string, value: string, type: '+' | '-') => void;
  /**
   * Metric tracking function
   * @param metricType
   * @param eventName
   */
  trackUiMetric?: (metricType: UiCounterMetricType, eventName: string | string[]) => void;
  /**
   * Search session id to save to or restore from
   */
  searchSessionId?: string;
  /**
   * If table should query using ES|QL
   */
  isEsqlMode?: boolean;
  /**
   * Time range
   */
  timeRange?: TimeRange;
  /**
   * Force refresh the table
   */
  lastReloadRequestTime?: number;
  /**
   * Whether to hide the preview/mini distribution chart in the table
   */
  hideAggregatedPreview?: boolean;
  /**
   * The total number of hits from the last fetch
   */
  totalHits?: number;
  /**
   * Callback to handle state updates
   */
  updateState?: (changes: Partial<DataVisualizerTableState>) => void;
  /**
   * Callback reporting the number of fields currently displayed in the table.
   * Reports `undefined` while a (re)load is in progress.
   */
  onFieldsCountChange?: (fieldsCount: number | undefined) => void;
  /**
   * Whether the table should be interactive or not
   */
  isInteractive?: boolean;
}
