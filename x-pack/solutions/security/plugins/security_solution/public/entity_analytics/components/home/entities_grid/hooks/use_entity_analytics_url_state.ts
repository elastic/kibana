/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import { encode, safeDecode } from '@kbn/rison';
import type { EntityType } from '../../../../../../common/entity_analytics/types';
import { getEntityAnalyticsEntityTypes } from '../../../../../../common/entity_analytics/utils';
import type { RiskSeverity } from '../../../../../../common/search_strategy';
import { SEVERITY_UI_SORT_ORDER } from '../../../../common/utils';
import { ValidCriticalityLevels } from '../../../../../../common/entity_analytics/asset_criticality/constants';
import { TIME_RANGE_OPTIONS, type TimeRange } from '../../queries/time_range';
import {
  GROUP_SIZE_FIELD,
  RISK_SCORE_NORM_FIELD,
  ROWS_MODES,
  SORT_DIRECTIONS,
  isOneOf,
} from '../common';
import type { EntityFilters, RowsMode, SortDir } from '../common';
import { findSortPageFetcher } from '../grid_columns';
import { ENTITY_GROUPING_OPTIONS, MAX_GROUPING_LEVELS } from '../../entities_table/constants';
import { isSignalCardId, type SignalCardId } from '../../needs_attention_tiles/data';

// ── param keys ────────────────────────────────────────────────────────────────

export const ENTITY_ANALYTICS_URL_PARAMS = {
  TIME_RANGE: 'eaTimeRange',
  ROWS_MODE: 'eaRowsMode',
  SORT_FIELD: 'eaSortField',
  SORT_DIR: 'eaSortDir',
  EXPANDED: 'eaExpanded',
  GROUP_BY: 'eaGroupBy',
  ACTIVE_TILE: 'eaActiveTile',
  ENTITY_TYPES: 'eaEntityTypes',
  RISK_LEVELS: 'eaRiskLevels',
  ASSET_CRITICALITY: 'eaAssetCriticality',
  WATCHLISTS: 'eaWatchlists',
  DATA_SOURCES: 'eaDataSources',
} as const;

/** URL param of each entity filter, in filter order. */
const ENTITY_FILTER_PARAMS: ReadonlyArray<[keyof EntityFilters, string]> = [
  ['entityTypes', ENTITY_ANALYTICS_URL_PARAMS.ENTITY_TYPES],
  ['riskLevels', ENTITY_ANALYTICS_URL_PARAMS.RISK_LEVELS],
  ['assetCriticality', ENTITY_ANALYTICS_URL_PARAMS.ASSET_CRITICALITY],
  ['watchlists', ENTITY_ANALYTICS_URL_PARAMS.WATCHLISTS],
  ['dataSources', ENTITY_ANALYTICS_URL_PARAMS.DATA_SOURCES],
];

/** Caps URL length; most recently expanded ids are kept. */
export const MAX_EXPANDED_ENTITY_IDS = 20;

// ── defaults ──────────────────────────────────────────────────────────────────

const DEFAULTS = {
  timeRange: '24h',
  rowsMode: 'resolved',
  sortField: RISK_SCORE_NORM_FIELD,
  sortDirection: 'desc',
  groupsSelected: [ENTITY_GROUPING_OPTIONS.NONE],
} as const satisfies {
  timeRange: TimeRange;
  rowsMode: RowsMode;
  sortField: string;
  sortDirection: SortDir;
  groupsSelected: readonly string[];
};

// ── validators ────────────────────────────────────────────────────────────────

const VALID_ENTITY_TYPES = new Set<string>(getEntityAnalyticsEntityTypes());
const VALID_RISK_LEVELS = new Set<string>(SEVERITY_UI_SORT_ORDER);
const VALID_CRITICALITY = new Set<string>(ValidCriticalityLevels);

const isTimeRange = (v: string | null): v is TimeRange => isOneOf(TIME_RANGE_OPTIONS, v);
const isRowsMode = (v: string | null): v is RowsMode => isOneOf(ROWS_MODES, v);
const isSortDir = (v: string | null): v is SortDir => isOneOf(SORT_DIRECTIONS, v);
/** Group size has no meaning for individual rows, so it is not a valid sort there. */
const isValidSortField = (field: string | null, rowsMode: RowsMode): field is string =>
  field != null &&
  findSortPageFetcher(field) != null &&
  !(rowsMode === 'individual' && field === GROUP_SIZE_FIELD);

const isEntityType = (v: string): v is EntityType => VALID_ENTITY_TYPES.has(v);
const isRiskSeverity = (v: string): v is RiskSeverity => VALID_RISK_LEVELS.has(v);
const isCriticality = (v: string): boolean => VALID_CRITICALITY.has(v);

const getParamValues = (raw: string) => raw.split(',').filter(Boolean);

/**
 * Expanded ids as one rison list: the app's URL sync joins repeated params with commas, and ids can
 * contain commas.
 */
const getExpandedIds = (params: URLSearchParams): string[] => {
  const ids = safeDecode(params.get(ENTITY_ANALYTICS_URL_PARAMS.EXPANDED) ?? '');
  if (!Array.isArray(ids)) return [];
  return ids
    .filter((id): id is string => typeof id === 'string' && id !== '')
    .slice(-MAX_EXPANDED_ENTITY_IDS);
};

const setExpandedIds = (params: URLSearchParams, ids: string[]) => {
  if (ids.length === 0) params.delete(ENTITY_ANALYTICS_URL_PARAMS.EXPANDED);
  else
    params.set(ENTITY_ANALYTICS_URL_PARAMS.EXPANDED, encode(ids.slice(-MAX_EXPANDED_ENTITY_IDS)));
};

// ── types ─────────────────────────────────────────────────────────────────────

export interface EntityAnalyticsUrlState {
  timeRange: TimeRange;
  rowsMode: RowsMode;
  sortField: string;
  sortDirection: SortDir;
  entityFilters: EntityFilters;
  /** Fields the grid is grouped by, outermost first; `['none']` for the flat grid. */
  groupsSelected: string[];
  /** Entity ids with expanded child rows (persisted across filter/pagination). */
  expandedIds: string[];
  /** Selected needs-attention tile; omitted from the URL when none. */
  activeTile: SignalCardId | null;
}

export interface EntityAnalyticsUrlStateResult extends EntityAnalyticsUrlState {
  setTimeRange: (val: TimeRange) => void;
  setRowsMode: (val: RowsMode) => void;
  setSort: (field: string, direction: SortDir) => void;
  setEntityFilters: (filters: EntityFilters) => void;
  setGroupsSelected: (fields: string[]) => void;
  /** Pass null to clear. */
  setActiveTile: (tile: SignalCardId | null) => void;
  /** Clears entity filters, active tile, and sort (computed column sorts can yield 0 rows). */
  resetGridQuery: () => void;
  /** Toggles an entity id in `eaExpanded` without pushing history. */
  toggleExpandedId: (entityId: string) => void;
}

// ── hook ──────────────────────────────────────────────────────────────────────

/**
 * The page state in the URL. A param that is missing or invalid reads as its default, and
 * the URL only carries what the user changed.
 */
export const useEntityAnalyticsUrlState = (): EntityAnalyticsUrlStateResult => {
  const { search } = useLocation();
  const history = useHistory();

  // ── read ──────────────────────────────────────────────────────────────────

  const p = useMemo(() => new URLSearchParams(search), [search]);

  const rawTimeRange = p.get(ENTITY_ANALYTICS_URL_PARAMS.TIME_RANGE);
  const timeRange: TimeRange = isTimeRange(rawTimeRange) ? rawTimeRange : DEFAULTS.timeRange;

  const rawRowsMode = p.get(ENTITY_ANALYTICS_URL_PARAMS.ROWS_MODE);
  const rowsMode: RowsMode = isRowsMode(rawRowsMode) ? rawRowsMode : DEFAULTS.rowsMode;

  // An invalid sort field reads as the default sort, direction included.
  const rawSortField = p.get(ENTITY_ANALYTICS_URL_PARAMS.SORT_FIELD);
  const isSortFieldValid = isValidSortField(rawSortField, rowsMode);
  const sortField = isSortFieldValid ? rawSortField : DEFAULTS.sortField;

  const rawSortDir = p.get(ENTITY_ANALYTICS_URL_PARAMS.SORT_DIR);
  const sortDirection: SortDir =
    isSortFieldValid && isSortDir(rawSortDir) ? rawSortDir : DEFAULTS.sortDirection;

  const rawEntityTypes = p.get(ENTITY_ANALYTICS_URL_PARAMS.ENTITY_TYPES) ?? '';
  const rawRiskLevels = p.get(ENTITY_ANALYTICS_URL_PARAMS.RISK_LEVELS) ?? '';
  const rawAssetCriticality = p.get(ENTITY_ANALYTICS_URL_PARAMS.ASSET_CRITICALITY) ?? '';
  const rawWatchlists = p.get(ENTITY_ANALYTICS_URL_PARAMS.WATCHLISTS) ?? '';
  const rawDataSources = p.get(ENTITY_ANALYTICS_URL_PARAMS.DATA_SOURCES) ?? '';
  const entityFilters = useMemo(
    (): EntityFilters => ({
      entityTypes: getParamValues(rawEntityTypes).filter(isEntityType),
      riskLevels: getParamValues(rawRiskLevels).filter(isRiskSeverity),
      assetCriticality: getParamValues(rawAssetCriticality).filter(isCriticality),
      watchlists: getParamValues(rawWatchlists),
      dataSources: getParamValues(rawDataSources),
    }),
    [rawEntityTypes, rawRiskLevels, rawAssetCriticality, rawWatchlists, rawDataSources]
  );

  // Resolution groups only exist for individual rows; resolved rows already are the groups.
  const rawGroupBy = p.get(ENTITY_ANALYTICS_URL_PARAMS.GROUP_BY) ?? '';
  const groupsSelected = useMemo(() => {
    const fields = getParamValues(rawGroupBy)
      .filter((field) => rowsMode !== 'resolved' || field !== ENTITY_GROUPING_OPTIONS.RESOLUTION)
      .slice(0, MAX_GROUPING_LEVELS);
    return fields.length ? fields : [...DEFAULTS.groupsSelected];
  }, [rawGroupBy, rowsMode]);

  const expandedIds = useMemo(() => getExpandedIds(p), [p]);

  const rawActiveTile = p.get(ENTITY_ANALYTICS_URL_PARAMS.ACTIVE_TILE);
  const activeTile: SignalCardId | null = isSignalCardId(rawActiveTile) ? rawActiveTile : null;

  // ── write ─────────────────────────────────────────────────────────────────

  const update = useCallback(
    (patch: (params: URLSearchParams) => void, { replace = false }: { replace?: boolean } = {}) => {
      const params = new URLSearchParams(history.location.search);
      patch(params);
      const nextSearch = params.toString();
      // A no-op push would add a duplicate history entry, so Back would seem to do nothing.
      if (nextSearch === new URLSearchParams(history.location.search).toString()) return;
      const next = { ...history.location, search: nextSearch };
      if (replace) history.replace(next);
      else history.push(next);
    },
    [history]
  );

  const setTimeRange = useCallback(
    (val: TimeRange) =>
      update((params) => {
        params.set(ENTITY_ANALYTICS_URL_PARAMS.TIME_RANGE, val);
      }),
    [update]
  );
  const setRowsMode = useCallback(
    (val: RowsMode) =>
      update((params) => {
        params.set(ENTITY_ANALYTICS_URL_PARAMS.ROWS_MODE, val);
        params.delete(ENTITY_ANALYTICS_URL_PARAMS.EXPANDED);
        if (val === 'resolved') {
          const remaining = getParamValues(
            params.get(ENTITY_ANALYTICS_URL_PARAMS.GROUP_BY) ?? ''
          ).filter((field) => field !== ENTITY_GROUPING_OPTIONS.RESOLUTION);
          if (remaining.length)
            params.set(ENTITY_ANALYTICS_URL_PARAMS.GROUP_BY, remaining.join(','));
          else params.delete(ENTITY_ANALYTICS_URL_PARAMS.GROUP_BY);
        }
        // A sort the new rows mode can't use (Records in individual rows) resets to the default.
        const currentSortField = params.get(ENTITY_ANALYTICS_URL_PARAMS.SORT_FIELD);
        if (currentSortField != null && !isValidSortField(currentSortField, val)) {
          params.set(ENTITY_ANALYTICS_URL_PARAMS.SORT_FIELD, DEFAULTS.sortField);
          params.set(ENTITY_ANALYTICS_URL_PARAMS.SORT_DIR, DEFAULTS.sortDirection);
        }
      }),
    [update]
  );
  const setSort = useCallback(
    (field: string, direction: SortDir) =>
      update((params) => {
        params.set(ENTITY_ANALYTICS_URL_PARAMS.SORT_FIELD, field);
        params.set(ENTITY_ANALYTICS_URL_PARAMS.SORT_DIR, direction);
      }),
    [update]
  );
  const setEntityFilters = useCallback(
    (next: EntityFilters) =>
      update((params) => {
        for (const [key, param] of ENTITY_FILTER_PARAMS) {
          const values = next[key];
          if (values.length) params.set(param, values.join(','));
          else params.delete(param);
        }
      }),
    [update]
  );
  const setGroupsSelected = useCallback(
    (fields: string[]) =>
      update((params) => {
        const grouped = fields.filter((field) => field !== ENTITY_GROUPING_OPTIONS.NONE);
        if (grouped.length) params.set(ENTITY_ANALYTICS_URL_PARAMS.GROUP_BY, grouped.join(','));
        else params.delete(ENTITY_ANALYTICS_URL_PARAMS.GROUP_BY);
      }),
    [update]
  );
  const setActiveTile = useCallback(
    (tile: SignalCardId | null) =>
      update((params) => {
        if (tile == null) params.delete(ENTITY_ANALYTICS_URL_PARAMS.ACTIVE_TILE);
        else params.set(ENTITY_ANALYTICS_URL_PARAMS.ACTIVE_TILE, tile);
      }),
    [update]
  );
  const resetGridQuery = useCallback(
    () =>
      update((params) => {
        for (const [, param] of ENTITY_FILTER_PARAMS) params.delete(param);
        params.delete(ENTITY_ANALYTICS_URL_PARAMS.ACTIVE_TILE);
        params.set(ENTITY_ANALYTICS_URL_PARAMS.SORT_FIELD, DEFAULTS.sortField);
        params.set(ENTITY_ANALYTICS_URL_PARAMS.SORT_DIR, DEFAULTS.sortDirection);
      }),
    [update]
  );

  const toggleExpandedId = useCallback(
    (entityId: string) =>
      update(
        (params) => {
          const current = getExpandedIds(params);
          const next = current.includes(entityId)
            ? current.filter((id) => id !== entityId)
            : [...current, entityId];
          setExpandedIds(params, next);
        },
        { replace: true }
      ),
    [update]
  );

  return {
    timeRange,
    rowsMode,
    sortField,
    sortDirection,
    entityFilters,
    groupsSelected,
    expandedIds,
    activeTile,
    setTimeRange,
    setRowsMode,
    setSort,
    setEntityFilters,
    setGroupsSelected,
    setActiveTile,
    resetGridQuery,
    toggleExpandedId,
  };
};
