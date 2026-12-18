/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { AS_CODE_ESQL_DATA_SOURCE_TYPE } from '@kbn/as-code-data-views-schema';
import type {
  DiscoverSessionApiEmbeddableOverrides,
  DiscoverSessionApiTabBase,
} from '@kbn/as-code-discover-schema';
import { fromStoredDataView, toStoredDataView } from '@kbn/as-code-data-views-transforms';
import { fromStoredFilters, toStoredFilters } from '@kbn/as-code-filters-transforms';
import type { AsCodeQuery } from '@kbn/as-code-shared-schemas';
import { toAsCodeQuery, toStoredQuery } from '@kbn/as-code-shared-transforms';
import type { SavedObjectReference } from '@kbn/core/server';
import { extractReferences, type SerializedSearchSourceFields } from '@kbn/data-plugin/common';
import { isLegacySort, type SortOrder } from '@kbn/discover-utils';
import { isOfAggregateQueryType } from '@kbn/es-query';
import type { Query } from '@kbn/es-query';
import { safeJsonParse } from '@kbn/std';
import { VIEW_MODE } from '@kbn/saved-search-plugin/common';
import type { DiscoverSessionTab } from '@kbn/saved-search-plugin/common';
import type { DiscoverSessionTabAttributes } from '@kbn/saved-search-plugin/server';
import type { JsonModeSettings } from '@kbn/unified-data-table';
import { isDiscoverSessionEsqlTab } from './type_guards';
import { migrateLegacyQuery } from '../migrate_legacy_query';

// "Stored" names the saved tab format, not a persistence step:
// `toStored…` maps API fields to that format and `fromStored…` maps it back.

/** Fields are optional because panels can override only some table settings. */
export type StoredTableSettings = Partial<
  Pick<
    DiscoverSessionTabAttributes,
    | 'columns'
    | 'grid'
    | 'rowHeight'
    | 'headerRowHeight'
    | 'sampleSize'
    | 'rowsPerPage'
    | 'density'
    | 'documentsDisplayMode'
    | 'jsonModeSettings'
  >
> & { sort?: StoredSort };

/** Table settings with defaults for sort, columns, and grid. */
interface StoredTableState extends StoredTableSettings {
  sort: StoredSort;
  columns: string[];
  grid: DiscoverSessionTabAttributes['grid'];
  viewMode?: DiscoverSessionTabAttributes['viewMode'];
}

/** Table settings and search fields for a stored tab. */
interface StoredSearchAndTable extends StoredTableState {
  isTextBasedQuery: boolean;
  serializedSearchSource: SerializedSearchSourceFields;
}

type StoredSort = DiscoverSessionTabAttributes['sort'] & DiscoverSessionTab['sort'];

/** Fills in missing table settings and keeps the tab's view mode. */
export const toStoredTableState = (apiTab: DiscoverSessionApiTabBase): StoredTableState => {
  const tableSettings = toStoredTableSettings(apiTab);
  return {
    ...tableSettings,
    sort: tableSettings.sort ?? [],
    columns: tableSettings.columns ?? [],
    grid: tableSettings.grid ?? {},
    ...('view_mode' in apiTab && { viewMode: apiTab.view_mode }),
  };
};

/** Gets the table settings and search fields without turning the SearchSource into JSON. */
export const toStoredSearchAndTable = (
  apiTab: DiscoverSessionApiTabBase
): StoredSearchAndTable => ({
  ...toStoredTableState(apiTab),
  isTextBasedQuery: isDiscoverSessionEsqlTab(apiTab),
  serializedSearchSource: toStoredSearchSource(apiTab),
});

/** Stored search and table fields, with the SearchSource serialized and its references extracted. */
type StoredSearchAndTableAttributes = Omit<StoredSearchAndTable, 'serializedSearchSource'> &
  Pick<DiscoverSessionTabAttributes, 'kibanaSavedObjectMeta'>;

/** Converts an API tab to stored search and table fields, extracting SearchSource references. */
export const toStoredSearchAndTableAttributes = (
  apiTab: DiscoverSessionApiTabBase,
  options?: { refNamePrefix?: string }
): { attributes: StoredSearchAndTableAttributes; references: SavedObjectReference[] } => {
  const { serializedSearchSource, ...tableFields } = toStoredSearchAndTable(apiTab);
  const [searchSourceFields, references] = extractReferences(serializedSearchSource, options);
  return {
    attributes: {
      ...tableFields,
      kibanaSavedObjectMeta: { searchSourceJSON: JSON.stringify(searchSourceFields) },
    },
    references,
  };
};

/** Converts an API tab's query and filters to SearchSource fields. */
export const toStoredQueryAndFilters = (
  apiTab: DiscoverSessionApiTabBase
): Pick<SerializedSearchSourceFields, 'query' | 'filter'> => {
  const query = isDiscoverSessionEsqlTab(apiTab)
    ? { esql: apiTab.data_source.query }
    : toStoredClassicQuery(apiTab.query);
  return {
    ...(query && { query }),
    ...('filters' in apiTab && { filter: toStoredFilters(apiTab.filters) }),
  };
};

/** Converts only an API tab's query, filters, and Data View, leaving references inline. */
export const toStoredSearchSource = (
  apiTab: DiscoverSessionApiTabBase
): SerializedSearchSourceFields => {
  const queryAndFilters = toStoredQueryAndFilters(apiTab);
  if (isDiscoverSessionEsqlTab(apiTab)) {
    return queryAndFilters;
  }

  const index = toStoredDataView(apiTab.data_source);
  return { ...queryAndFilters, index };
};

/** Converts search and table state to API fields without applying session-specific policies. */
export const fromStoredSearchAndTable = (
  tab: DiscoverSessionTab | DiscoverSessionTabAttributes,
  searchSource: SerializedSearchSourceFields
): DiscoverSessionApiTabBase => {
  const { sort, sampleSize, viewMode } = tab;
  const apiTab = {
    ...fromStoredCommonTableSettings(tab),
    sort: fromStoredSort(sort),
  };
  const { index, query, filter } = searchSource;
  return isOfAggregateQueryType(query)
    ? {
        ...apiTab,
        data_source: {
          type: AS_CODE_ESQL_DATA_SOURCE_TYPE,
          query: query.esql,
        },
      }
    : {
        ...apiTab,
        ...(sampleSize && { sample_size: Math.max(10, sampleSize) }),
        ...fromStoredQueryField(query),
        filters: fromStoredFilters(filter) ?? [],
        data_source: fromStoredDataView(index),
        view_mode: viewMode ?? VIEW_MODE.DOCUMENT_LEVEL,
      };
};

/** Builds the query field for a Classic tab. */
export const fromStoredQueryField = (query: Query | null | undefined): { query?: AsCodeQuery } => {
  // Skip null and undefined. Older searches can use '' for an empty Lucene query.
  if (query == null) {
    return {};
  }

  const classicQuery = migrateLegacyQuery(query);
  return { query: fromStoredClassicQuery(classicQuery) };
};

/** Converts the stored table settings that are set to API fields, without adding defaults. */
export const fromStoredCommonTableSettings = (
  storedState: Partial<DiscoverSessionTabAttributes>
) => {
  const {
    sort,
    columns,
    rowHeight,
    rowsPerPage,
    headerRowHeight,
    density,
    documentsDisplayMode,
    jsonModeSettings,
    grid,
  } = storedState;
  return {
    ...(sort && { sort: fromStoredSort(sort) }),
    ...(columns && { column_order: columns }),
    ...(grid?.columns && Object.keys(grid.columns).length > 0 && { column_settings: grid.columns }),
    ...(rowHeight && { row_height: fromStoredRowHeight(rowHeight) }),
    ...(rowsPerPage && { rows_per_page: rowsPerPage }),
    ...(headerRowHeight && { header_row_height: fromStoredRowHeight(headerRowHeight) }),
    ...(density && { density }),
    ...(documentsDisplayMode && { documents_display_mode: documentsDisplayMode }),
    ...fromStoredJsonModeSettings(jsonModeSettings),
  };
};

/** Converts the API table fields that are set to stored settings, without adding defaults. */
export const toStoredTableSettings = (
  apiState: DiscoverSessionApiEmbeddableOverrides
): StoredTableSettings => {
  const {
    sort,
    column_order: columnOrder,
    column_settings: columnSettings,
    row_height: rowHeight,
    sample_size: sampleSize,
    rows_per_page: rowsPerPage,
    header_row_height: headerRowHeight,
    density,
    documents_display_mode: documentsDisplayMode,
  } = apiState;
  const jsonModeSettings = toStoredJsonModeSettings(apiState);
  return {
    ...(sort && { sort: toStoredSort(sort) }),
    ...(columnOrder && { columns: columnOrder }),
    ...(rowHeight && { rowHeight: toStoredRowHeight(rowHeight) }),
    ...(sampleSize && { sampleSize }),
    ...(rowsPerPage && { rowsPerPage }),
    ...(headerRowHeight && { headerRowHeight: toStoredRowHeight(headerRowHeight) }),
    ...(density && { density }),
    ...(documentsDisplayMode && { documentsDisplayMode }),
    ...(jsonModeSettings && { jsonModeSettings }),
    ...(columnSettings &&
      Object.keys(columnSettings).length > 0 && { grid: { columns: columnSettings } }),
  };
};

const fromStoredClassicQuery = (query: Query): AsCodeQuery | undefined =>
  toAsCodeQuery({
    ...query,
    query:
      query.language === 'lucene' && typeof query.query === 'object'
        ? JSON.stringify(query.query)
        : query.query,
  });

const toStoredClassicQuery = (query: AsCodeQuery | undefined): Query | undefined => {
  if (query?.language !== 'lucene' || !query.expression.trimStart().startsWith('{')) {
    return toStoredQuery(query);
  }

  // Match the query bar: parse JSON objects, but keep malformed JSON as Lucene text.
  return {
    language: 'lucene',
    query: safeJsonParse<Query['query']>(query.expression, () => query.expression),
  };
};

const fromStoredJsonModeSettings = (
  jsonModeSettings?: JsonModeSettings
): Pick<
  DiscoverSessionApiEmbeddableOverrides,
  'hide_nulls' | 'wrap_lines' | 'default_rendered_nodes'
> => {
  if (!jsonModeSettings) {
    return {};
  }
  return {
    ...(jsonModeSettings.hideNulls !== undefined && { hide_nulls: jsonModeSettings.hideNulls }),
    ...(jsonModeSettings.wrapLines !== undefined && { wrap_lines: jsonModeSettings.wrapLines }),
    ...(jsonModeSettings.defaultRenderedNodes !== undefined && {
      default_rendered_nodes: jsonModeSettings.defaultRenderedNodes,
    }),
  };
};

const toStoredJsonModeSettings = (
  apiState: DiscoverSessionApiEmbeddableOverrides
): JsonModeSettings | undefined => {
  const jsonModeSettings: JsonModeSettings = {
    ...(apiState.hide_nulls !== undefined && { hideNulls: apiState.hide_nulls }),
    ...(apiState.wrap_lines !== undefined && { wrapLines: apiState.wrap_lines }),
    ...(apiState.default_rendered_nodes !== undefined && {
      defaultRenderedNodes: apiState.default_rendered_nodes,
    }),
  };
  return Object.keys(jsonModeSettings).length > 0 ? jsonModeSettings : undefined;
};

/** Converts stored sort pairs, including the legacy single pair, to API sort objects. */
const fromStoredSort = (
  sort: DiscoverSessionTabAttributes['sort'] | undefined
): DiscoverSessionApiTabBase['sort'] => {
  // The raw Saved Objects API persists attributes without applying schema defaults, so a
  // hand-written session can omit `sort` even though the schema defaults it to [].
  const sortInput = (sort ?? []) as SortOrder | SortOrder[];
  const normalizedSort: SortOrder[] = isLegacySort(sortInput) ? [sortInput] : sortInput;

  return normalizedSort.map((s) => {
    const [name, dir] = Array.isArray(s) ? s : [s, 'desc'];
    const direction = dir === 'asc' || dir === 'desc' ? dir : 'desc';
    return { name, direction };
  });
};

/** Converts API sort objects to stored sort pairs. */
const toStoredSort = (sort: DiscoverSessionApiTabBase['sort']): StoredSort =>
  sort.map((s) => [s.name, s.direction]);

/** Converts a stored row height to the API form, where `-1` means `auto`. */
const fromStoredRowHeight = (height: number): number | 'auto' => (height === -1 ? 'auto' : height);

/** Converts an API row height to the stored form, where `auto` becomes `-1`. */
const toStoredRowHeight = (
  height: DiscoverSessionApiTabBase['row_height'] | DiscoverSessionApiTabBase['header_row_height']
): number => (typeof height === 'number' ? height : -1);
