/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { omit, pick } from 'lodash';
import { i18n } from '@kbn/i18n';
import { DEFAULT_OVERVIEW_PERCENTILE } from '../../common/overview_filters';
import {
  encodeOverviewFilters,
  overviewFiltersParamIssue,
  readOverviewFilters,
} from '../../common/overview_filters_param';
import {
  isMobileViewTab,
  SAVED_VIEW_FILTER_NAMES,
  type SavedViewAttributes,
  type ViewTab,
} from '../../common/saved_views';
import {
  decodeSessionView,
  encodeSessionView,
  sessionViewFilterKeys,
} from '../../common/session_view';
import type { SessionsListState } from '../pages/sessions/hooks/use_sessions_list_query';
import { useDigitalExperienceParams } from './use_digital_experience_params';
import { useOverviewPercentile, useOverviewSearchParams } from './use_overview_search';
import { useTimeRange } from './use_time_range';
import { useUpdateUrlQuery } from './use_update_url_query';

export type ViewState = Omit<SavedViewAttributes, 'name' | 'description' | 'rangeFrom' | 'rangeTo'>;

export interface CurrentView {
  state: ViewState;
  /** The time range, whole, for a view that keeps it. */
  timeRange: Required<Pick<SavedViewAttributes, 'rangeFrom' | 'rangeTo'>>;
}

export const useCurrentView = (source?: SessionsListState | ViewTab): CurrentView => {
  const { filters, kuery } = useOverviewSearchParams();
  const { percentileParam } = useOverviewPercentile();
  const { query } = useDigitalExperienceParams(
    typeof source === 'string' && !isMobileViewTab(source)
      ? `/{serviceName}/${source}`
      : '/{serviceName}'
  );
  const {
    timeRange: { rangeFrom, rangeTo },
  } = useTimeRange();

  return useMemo(() => {
    const timeRange = { rangeFrom, rangeTo };
    if (typeof source === 'string') {
      if (isMobileViewTab(source)) {
        const { mobileFilters, crashesKuery, crashKind } = query;
        const state: ViewState =
          source === 'mobileCrashes'
            ? { tab: source, mobileFilters, kuery: crashesKuery, crashKind }
            : { tab: source, mobileFilters, kuery };
        return { state, timeRange };
      }
      const selected = encodeOverviewFilters(
        pick(readOverviewFilters(filters), SAVED_VIEW_FILTER_NAMES[source])
      );
      const facets =
        source === 'errors'
          ? { kuery, errorFacets: 'errorFacets' in query ? query.errorFacets : undefined }
          : { networkFacets: 'networkFacets' in query ? query.networkFacets : undefined };
      return { state: { tab: source, filters: selected, ...facets }, timeRange };
    }
    const state = source
      ? { sessions: encodeSessionView(source) }
      : { filters, kuery, percentile: percentileParam };
    return { state, timeRange };
  }, [source, query, filters, kuery, percentileParam, rangeFrom, rangeTo]);
};

/** Replace the current tab's filters in one URL update, including the time range only if saved. */
export const useApplyView = () => {
  const updateUrlQuery = useUpdateUrlQuery();
  const {
    query: { filters: currentFilters },
  } = useDigitalExperienceParams('/');

  return useCallback(
    ({
      sessions,
      tab,
      errorFacets,
      networkFacets,
      mobileFilters,
      crashKind,
      filters,
      kuery,
      percentile,
      rangeFrom,
      rangeTo,
    }: SavedViewAttributes): string | undefined => {
      const timeRange = rangeFrom && rangeTo ? { rangeFrom, rangeTo } : {};
      if (isMobileViewTab(tab)) {
        updateUrlQuery(
          tab === 'mobileCrashes'
            ? { mobileFilters, crashesKuery: kuery, crashKind, crashGroup: undefined, ...timeRange }
            : { mobileFilters, kuery, ...timeRange }
        );
        return;
      }
      if (tab) {
        const merged = encodeOverviewFilters({
          ...omit(readOverviewFilters(currentFilters), SAVED_VIEW_FILTER_NAMES[tab]),
          ...readOverviewFilters(filters),
        });
        // An oversized merge would make the router drop every Overview selection.
        if (merged && overviewFiltersParamIssue(merged)) {
          return i18n.translate('xpack.digitalExperience.savedViews.combinedFiltersTooLongError', {
            defaultMessage:
              'The combined filters are too long for the URL. Remove some Overview filters and try again.',
          });
        }
        updateUrlQuery({
          filters: merged,
          ...(tab === 'errors' ? { kuery, errorFacets } : { networkFacets }),
          ...timeRange,
        });
        return;
      }
      if (sessions !== undefined) {
        const view = decodeSessionView(sessions);
        if (!view) {
          return i18n.translate('xpack.digitalExperience.savedViews.invalidSessionsViewError', {
            defaultMessage: 'This view contains invalid session filters.',
          });
        }
        const patch = Object.fromEntries(
          sessionViewFilterKeys().map((key) => [key, view[key] ? String(view[key]) : undefined])
        );
        updateUrlQuery({ ...patch, ...timeRange, page: undefined });
        return;
      }
      updateUrlQuery({
        filters,
        kuery,
        // The default stays out of the URL, like when it is picked.
        percentile: percentile === String(DEFAULT_OVERVIEW_PERCENTILE) ? undefined : percentile,
        ...timeRange,
      });
    },
    [currentFilters, updateUrlQuery]
  );
};
