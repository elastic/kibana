/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { OVERVIEW_FILTER_NAMES, type OverviewPercentileParam } from './overview_filters';
import { parseOverviewFiltersParam } from './overview_filters_param';
import {
  decodeTabFacets,
  ERROR_FILTER_NAMES,
  NETWORK_FILTER_NAMES,
  type FilterTab,
} from './tab_facets';

export const SAVED_VIEW_TYPE = 'digital-experience-view';

export const SAVED_VIEW_NAME_MAX_LENGTH = 256;
export const SAVED_VIEW_DESCRIPTION_MAX_LENGTH = 1024;
/** The longest `rangeFrom` or `rangeTo`: an ISO date or date math such as `now-15m`. */
export const SAVED_VIEW_RANGE_MAX_LENGTH = 128;

/** The most views a space holds. The list is read whole, so it is bounded. */
export const SAVED_VIEWS_MAX = 100;

export type MobileViewTab = 'mobileOverview' | 'mobileCrashes';
export type ViewTab = FilterTab | MobileViewTab;

export const isMobileViewTab = (tab: ViewTab | undefined): tab is MobileViewTab =>
  tab === 'mobileOverview' || tab === 'mobileCrashes';

/** A view belongs to the space, not to an application. */
export interface SavedViewAttributes {
  name: string;
  description?: string;
  /** Versioned Sessions filters as Rison. */
  sessions?: string;
  tab?: ViewTab;
  errorFacets?: string;
  networkFacets?: string;
  mobileFilters?: string;
  crashKind?: 'freezes';
  filters?: string;
  kuery?: string;
  percentile?: OverviewPercentileParam;
  /** Both or neither: a view keeps a whole time range or none. */
  rangeFrom?: string;
  rangeTo?: string;
}

export type SavedViewScope = 'overview' | 'sessions' | ViewTab;

export const savedViewScope = ({
  sessions,
  tab,
}: Pick<SavedViewAttributes, 'sessions' | 'tab'>): SavedViewScope =>
  sessions !== undefined ? 'sessions' : (tab ?? 'overview');

export const SAVED_VIEW_FILTER_NAMES = {
  errors: OVERVIEW_FILTER_NAMES.filter((name) => ERROR_FILTER_NAMES.some((key) => key === name)),
  network: OVERVIEW_FILTER_NAMES.filter((name) => NETWORK_FILTER_NAMES.some((key) => key === name)),
};

const hasCompatibleFilters = (tab: FilterTab, filters: string): boolean => {
  const parsed = parseOverviewFiltersParam(filters);
  return (
    'filters' in parsed &&
    OVERVIEW_FILTER_NAMES.every(
      (name) => !parsed.filters[name] || SAVED_VIEW_FILTER_NAMES[tab].includes(name)
    )
  );
};

export const hasValidViewScope = ({
  sessions,
  tab,
  errorFacets,
  networkFacets,
  mobileFilters,
  crashKind,
  filters,
  kuery,
  percentile,
}: Omit<SavedViewAttributes, 'name' | 'percentile'> & { percentile?: string }): boolean => {
  if (isMobileViewTab(tab)) {
    return (
      sessions === undefined &&
      filters === undefined &&
      percentile === undefined &&
      errorFacets === undefined &&
      networkFacets === undefined &&
      (tab === 'mobileCrashes' || crashKind === undefined)
    );
  }
  if (mobileFilters !== undefined || crashKind !== undefined) {
    return false;
  }
  if (!tab) {
    return (
      errorFacets === undefined &&
      networkFacets === undefined &&
      (sessions === undefined ||
        (filters === undefined && kuery === undefined && percentile === undefined))
    );
  }
  if (
    sessions !== undefined ||
    percentile !== undefined ||
    (filters !== undefined && !hasCompatibleFilters(tab, filters))
  ) {
    return false;
  }
  if (tab === 'errors') {
    return (
      networkFacets === undefined &&
      (errorFacets === undefined || Boolean(decodeTabFacets(tab, errorFacets)))
    );
  }
  return (
    kuery === undefined &&
    errorFacets === undefined &&
    (networkFacets === undefined || Boolean(decodeTabFacets(tab, networkFacets)))
  );
};

export interface SavedView extends SavedViewAttributes {
  id: string;
  /** ISO date of the last save, from the saved object. */
  updatedAt?: string;
}

export interface SavedViewsResponse {
  views: SavedView[];
}

export interface DeletedSavedViewResponse {
  id: string;
}
