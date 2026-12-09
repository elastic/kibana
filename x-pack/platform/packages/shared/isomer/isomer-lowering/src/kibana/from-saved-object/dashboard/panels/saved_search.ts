/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AdaptivePanel,
  AdaptiveSavedSearchColumn,
} from '../../../model/adaptive_dashboard';
import type { ValueFormatter } from '../../../model/formatter';
import { formatFromLensColumn, type LensColumnFormat } from '../../lens/format_resolver';
import { resolveTimeWindow } from '../../lens/time';

import { type LowerPanelArgs, unsupportedPanel } from './types';

interface SavedSearchAttributes {
  title?: string;
  description?: string;
  columns?: string[];
  sort?: Array<[string, string] | Record<string, string>>;
  sampleSize?: number;
  rowsPerPage?: number;
  kibanaSavedObjectMeta?: {
    searchSourceJSON?: string;
  };
  /** A Discover session's tabs; each carries the attributes a saved search had at its top level. */
  tabs?: Array<{ id?: string; label?: string; attributes?: SavedSearchAttributes }>;
}

// Kibana's defaults for `discover:sampleSize` and `discover:sampleRowsPerPage`, and a session's own sample size bounds.
const DEFAULT_SAMPLE_SIZE = 500;
const DEFAULT_ROWS_PER_PAGE = 100;
const MIN_SAMPLE_SIZE = 1;
const MAX_SAMPLE_SIZE = 10_000;

/** Discover's `getAllowedSampleSize`: the session's own size within bounds, else the setting. */
const allowedSampleSize = (custom: number | undefined, setting: number): number =>
  !custom || custom < 0
    ? setting
    : Math.max(Math.min(custom, Math.min(setting, MAX_SAMPLE_SIZE)), MIN_SAMPLE_SIZE);

/** Kibana's `format:number:defaultPattern`, `0,0.[000]`, for a number field the data view leaves unformatted. */
const DEFAULT_NUMBER_FORMAT: ValueFormatter = { kind: 'number', precision: 3, optionalDecimals: true };

/**
 * The attributes a dashboard panel shows: a Discover session's selected tab (the panel's `selectedTabId`, else its
 * first tab, as `get_search_embeddable_factory` does), or a classic saved search's own.
 */
export const selectedAttributes = (
  attributes: SavedSearchAttributes,
  panel: { embeddableConfig?: Record<string, unknown> }
): SavedSearchAttributes => {
  const tabs = attributes.tabs ?? [];
  if (tabs.length === 0) {
    return attributes;
  }
  const selected =
    (panel.embeddableConfig?.selectedTabId as string | undefined) ??
    (panel.embeddableConfig?.selected_tab_id as string | undefined);
  const tab = tabs.find(({ id }) => id === selected) ?? tabs[0];
  return { ...attributes, ...(tab?.attributes ?? {}) };
};

const escapeEsqlField = (field: string) => `\`${field.replace(/`/g, '``')}\``;

/**
 * The session's sort as ES|QL, in Discover's order; each entry is `[field, direction]` or `{ field: direction }`.
 * Without one, Discover's `getDefaultSort`: the time field, newest first, unless the time column is hidden.
 */
const sortClause = (
  sort: SavedSearchAttributes['sort'],
  defaultSort: Array<[string, string]>
): string | undefined => {
  const saved = (sort ?? []).flatMap((entry) =>
    Array.isArray(entry) ? [entry] : (Object.entries(entry) as Array<[string, string]>)
  );
  const keys = saved.length > 0 ? saved : defaultSort;
  return keys.length > 0
    ? `SORT ${keys
        .map(([field, direction]) => `${escapeEsqlField(field)} ${direction === 'asc' ? 'ASC' : 'DESC'}`)
        .join(', ')}`
    : undefined;
};

interface SavedSearchSearchSource {
  index?: string;
  indexRefName?: string;
  query?: { query: string; language?: 'kuery' | 'lucene' | 'esql' };
  filter?: Array<Record<string, unknown>>;
}

const parseSearchSource = (
  raw: string | undefined,
  diagnostics: LowerPanelArgs['diagnostics']
): SavedSearchSearchSource | undefined => {
  if (!raw) {
    return undefined;
  }
  try {
    return JSON.parse(raw) as SavedSearchSearchSource;
  } catch (error) {
    diagnostics.push({
      level: 'warn',
      code: 'dashboard.saved-search-source-malformed',
      message: `searchSourceJSON could not be parsed: ${
        error instanceof Error ? error.message : String(error)
      }`,
    });
    return undefined;
  }
};

export const lowerSavedSearchPanel = ({
  panel,
  panelEnvelope,
  refId,
  diagnostics,
  resolveReferenceTitle,
  resolveDataViewFieldFormats,
  resolveDataViewTimeField,
  timeRange,
  discover = {},
  ...rest
}: LowerPanelArgs): AdaptivePanel => {
  const stored = panelEnvelope?.attributes as SavedSearchAttributes | undefined;
  const attributes = stored
    ? selectedAttributes(stored, panel as { embeddableConfig?: Record<string, unknown> })
    : undefined;
  const title = panel.title ?? stored?.title ?? 'Saved search';
  if (!attributes) {
    diagnostics.push({
      level: 'warn',
      code: 'dashboard.saved-search-not-resolved',
      message: `saved search "${refId ?? '<inline>'}" has no attributes`,
    });
    return unsupportedPanel({
      panel,
      panelEnvelope,
      refId,
      diagnostics,
      resolveReferenceTitle,
      resolveDataViewFieldFormats,
      resolveDataViewTimeField,
      timeRange,
      discover,
      ...rest,
      refType: 'search',
      reason: 'saved search envelope not resolved',
      title,
    });
  }

  const searchSource = parseSearchSource(
    attributes.kibanaSavedObjectMeta?.searchSourceJSON,
    diagnostics
  );
  const resolvedIndexTitle = ((): string | undefined => {
    if (searchSource?.index) {
      return searchSource.index;
    }
    if (searchSource?.indexRefName && resolveReferenceTitle) {
      const ref = panelEnvelope?.references?.find((r) => r.name === searchSource.indexRefName);
      if (ref) {
        return resolveReferenceTitle(ref.name, ref.id, ref.type);
      }
    }
    return undefined;
  })();
  const dataViewRef = searchSource?.indexRefName
    ? panelEnvelope?.references?.find((r) => r.name === searchSource.indexRefName)
    : undefined;
  const fieldFormats: Record<string, LensColumnFormat> | undefined =
    dataViewRef && resolveDataViewFieldFormats?.(dataViewRef.name, dataViewRef.id, dataViewRef.type);
  const timeField =
    dataViewRef && resolveDataViewTimeField?.(dataViewRef.name, dataViewRef.id, dataViewRef.type);
  const { hideTimeColumn = false, sampleSize = DEFAULT_SAMPLE_SIZE } = discover;
  const rowsPerPage = attributes.rowsPerPage ?? discover.rowsPerPage ?? DEFAULT_ROWS_PER_PAGE;

  let esql: string;
  let searchSourceContext:
    | { query?: { query: string; language: string }; filters?: Array<Record<string, unknown>> }
    | undefined;
  if (searchSource?.query?.language === 'esql') {
    esql = searchSource.query.query;
  } else {
    const index = resolvedIndexTitle ?? 'logs-*';
    // As the Discover session embeddable runs it: the data view within the dashboard's time range, the session's
    // sort, its sample size. Its query and filters go with the request as DSL (`searchSource`), so KQL, Lucene and
    // every filter type apply as they do in Kibana.
    const window = timeField ? resolveTimeWindow(timeRange, diagnostics) : undefined;
    const timeFieldEsql = timeField && escapeEsqlField(timeField);
    esql = [
      `FROM ${index}`,
      window &&
        `WHERE ${timeFieldEsql} >= ${window.fromEsql} AND ${timeFieldEsql} <= ${window.toEsql}`,
      sortClause(attributes.sort, timeField && !hideTimeColumn ? [[timeField, 'desc']] : []),
      `LIMIT ${allowedSampleSize(attributes.sampleSize, sampleSize)}`,
    ]
      .filter(Boolean)
      .join(' | ');
    if (timeRange && !timeField) {
      diagnostics.push({
        level: 'warn',
        code: 'dashboard.saved-search-no-time-field',
        message: `saved search "${refId ?? '<inline>'}" has no resolvable time field; the time range is not applied`,
      });
    }
    if (!resolvedIndexTitle) {
      diagnostics.push({
        level: 'warn',
        code: 'dashboard.saved-search-index-fallback',
        message: `saved search "${refId ?? '<inline>'}" had no resolvable index; using \`logs-*\``,
      });
    }
    const query = searchSource?.query;
    const filters = searchSource?.filter ?? [];
    if ((query && query.query) || filters.length > 0) {
      searchSourceContext = {
        ...(query && query.query
          ? { query: { query: query.query, language: query.language ?? 'kuery' } }
          : {}),
        ...(filters.length > 0 ? { filters } : {}),
      };
    }
  }

  // Discover's `getVisibleColumns`: the time field first unless hidden or already chosen.
  const chosen = attributes.columns ?? [];
  const shown =
    timeField &&
    !hideTimeColumn &&
    searchSource?.query?.language !== 'esql' &&
    chosen.length > 0 &&
    !chosen.includes(timeField)
      ? [timeField, ...chosen]
      : chosen;
  const columns: AdaptiveSavedSearchColumn[] = shown.map((id) => {
    const format =
      formatFromLensColumn(
        { operationType: 'raw', sourceField: id, dataType: 'number', label: id },
        fieldFormats
      ) ?? DEFAULT_NUMBER_FORMAT;
    return { id, label: id, format };
  });
  if (columns.length === 0) {
    diagnostics.push({
      level: 'info',
      code: 'dashboard.saved-search-no-columns',
      message: 'saved search had no explicit columns; showing the documents',
    });
    columns.push({ id: '_source', label: 'Source' });
  }

  return {
    type: 'savedSearch',
    title,
    query: { esql, ...(searchSourceContext ? { searchSource: searchSourceContext } : {}) },
    columns,
    pageSize: rowsPerPage,
  };
};
