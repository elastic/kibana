/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEmpty } from 'lodash';
import type { PropsWithChildren, FC } from 'react';
import React, { memo, useMemo, useCallback, useState, useEffect, useRef } from 'react';
import deepEqual from 'fast-deep-equal';

import type { DataViewBase, Filter, Query, AggregateQuery, TimeRange } from '@kbn/es-query';
import type { FilterManager, SavedQuery, SavedQueryTimeFilter } from '@kbn/data-plugin/public';
import { TimeHistory } from '@kbn/data-plugin/public';
import type { DataView } from '@kbn/data-views-plugin/public';
import type { SearchBarProps } from '@kbn/unified-search-plugin/public';
import { SearchBar } from '@kbn/unified-search-plugin/public';
import { Storage } from '@kbn/kibana-utils-browser';
import { css, Global } from '@emotion/react';
import { useKibana } from '../../lib/kibana';
import { convertToQueryType } from './convert_to_query_type';
import { matchFiltersToIndexPattern } from './match_filters_to_index_pattern';

export interface QueryBarComponentProps {
  dataTestSubj?: string;
  dateRangeFrom?: string;
  dateRangeTo?: string;
  hideSavedQuery?: boolean;
  indexPattern: DataView | DataViewBase;
  isLoading?: boolean;
  isRefreshPaused?: boolean;
  filterQuery: Query;
  filterManager: FilterManager;
  filters: Filter[];
  onChangedQuery?: (query: Query) => void;
  onSubmitQuery: (query: Query, timefilter?: SavedQueryTimeFilter) => void;
  refreshInterval?: number;
  savedQuery?: SavedQuery;
  onSavedQuery: (savedQuery: SavedQuery | undefined) => void;
  displayStyle?: SearchBarProps['displayStyle'];
  isDisabled?: boolean;
  bubbleSubmitEvent?: boolean;
  preventCacheClearOnUnmount?: boolean;
}

export const isDataView = (obj: unknown): obj is DataView =>
  obj != null && typeof obj === 'object' && Object.hasOwn(obj, 'getName');

const CustomStylesWrapper: FC<PropsWithChildren<unknown>> = ({ children }) => {
  const wrapperClassName = 'ruleEditQueryBarWrapper';

  const customCss = css`
    .${wrapperClassName} .kbnQueryBar__filterButtonGroup {
      align-self: start;
    }

    .${wrapperClassName} .kbnQueryBar__wrap {
      height: auto !important;
    }
  `;

  return (
    <>
      <Global styles={customCss} />
      <div className={wrapperClassName}>{children}</div>
    </>
  );
};

export const QueryBar = memo<QueryBarComponentProps>(
  ({
    dateRangeFrom,
    dateRangeTo,
    hideSavedQuery = false,
    indexPattern,
    isLoading = false,
    isRefreshPaused,
    filterQuery,
    filterManager,
    filters,
    onChangedQuery,
    onSubmitQuery,
    refreshInterval,
    savedQuery,
    onSavedQuery,
    dataTestSubj,
    displayStyle,
    isDisabled,
    bubbleSubmitEvent,
    preventCacheClearOnUnmount = false,
  }) => {
    const { data } = useKibana().services;
    const isEsql = filterQuery?.language === 'esql';
    const [dataView, setDataView] = useState<DataView>();
    const needsAsyncCreate = !isDataView(indexPattern) && !isEsql && !isEmpty(indexPattern.title);
    const [isCreatingDataView, setIsCreatingDataView] = useState(needsAsyncCreate);
    // The title of the last data view creation attempt.
    const [attemptedTitle, setAttemptedTitle] = useState<string>();
    // Covers the commit before `isCreatingDataView` turns on. The bar is never enabled in between.
    const isDataViewPending = needsAsyncCreate && attemptedTitle !== indexPattern.title;
    const onQuerySubmit = useCallback(
      (payload: { dateRange: TimeRange; query?: Query | AggregateQuery }) => {
        if (payload.query != null && !deepEqual(payload.query, filterQuery)) {
          const payloadQuery = convertToQueryType(payload.query);

          onSubmitQuery(payloadQuery);
        }
      },
      [filterQuery, onSubmitQuery]
    );

    const onQueryChange = useCallback(
      (payload: { dateRange: TimeRange; query?: Query | AggregateQuery }) => {
        if (onChangedQuery && payload.query != null && !deepEqual(payload.query, filterQuery)) {
          const payloadQuery = convertToQueryType(payload.query);
          onChangedQuery(payloadQuery);
        }
      },
      [filterQuery, onChangedQuery]
    );

    const onSavedQueryUpdated = useCallback(
      (savedQueryUpdated: SavedQuery) => {
        const { query: newQuery, filters: newFilters, timefilter } = savedQueryUpdated.attributes;
        onSubmitQuery(newQuery, timefilter);
        filterManager.setFilters(newFilters || []);
        onSavedQuery(savedQueryUpdated);
      },
      [filterManager, onSubmitQuery, onSavedQuery]
    );

    const onClearSavedQuery = useCallback(() => {
      if (savedQuery != null) {
        onSubmitQuery({
          query: '',
          language: savedQuery.attributes.query.language,
        });
        filterManager.setFilters([]);
        onSavedQuery(undefined);
      }
    }, [filterManager, onSubmitQuery, onSavedQuery, savedQuery]);

    const onFiltersUpdated = useCallback(
      (newFilters: Filter[]) => {
        filterManager.setFilters(newFilters);
      },
      [filterManager]
    );

    const query = useMemo(() => {
      if (isEsql && typeof filterQuery.query === 'string') {
        return { esql: filterQuery.query };
      }
      return filterQuery;
    }, [filterQuery, isEsql]);

    const indexPatternRef = useRef(indexPattern);
    indexPatternRef.current = indexPattern;

    useEffect(() => {
      let dv: DataView;
      let cancelled = false;
      if (isDataView(indexPatternRef.current)) {
        setDataView(indexPatternRef.current);
        setIsCreatingDataView(false);
      } else if (!isEsql && !isEmpty(indexPatternRef.current.title)) {
        const { title } = indexPatternRef.current;
        const createDataView = async () => {
          setIsCreatingDataView(true);
          try {
            dv = await data.dataViews.create({ id: title, title });
            if (!cancelled) {
              setDataView(dv);
            }
          } finally {
            if (!cancelled) {
              setAttemptedTitle(title);
              setIsCreatingDataView(false);
            }
          }
        };
        createDataView();
      } else {
        setIsCreatingDataView(false);
      }
      return () => {
        cancelled = true;
        // Cache needs to be cleared in certain instances where ad-hoc dataviews are created, like rule creation
        if (dv?.id && !preventCacheClearOnUnmount) {
          data.dataViews.clearInstanceCache(dv?.id);
        }
      };
    }, [data.dataViews, indexPattern.title, isEsql, preventCacheClearOnUnmount]);

    const searchBarFilters = useMemo(() => {
      if (!dataView?.id || isEsql) {
        return filters;
      }

      return matchFiltersToIndexPattern(dataView.id, filters);
    }, [filters, isEsql, dataView?.id]);

    const timeHistory = useMemo(() => new TimeHistory(new Storage(localStorage)), []);
    const arrDataView = useMemo(() => (dataView != null ? [dataView] : []), [dataView]);
    return (
      <CustomStylesWrapper>
        <SearchBar
          showSubmitButton={false}
          dateRangeFrom={dateRangeFrom}
          dateRangeTo={dateRangeTo}
          filters={searchBarFilters}
          indexPatterns={arrDataView}
          isLoading={isLoading || isCreatingDataView}
          isRefreshPaused={isRefreshPaused}
          query={query}
          onClearSavedQuery={onClearSavedQuery}
          onFiltersUpdated={onFiltersUpdated}
          onQueryChange={onQueryChange}
          onQuerySubmit={onQuerySubmit}
          onSaved={onSavedQuery}
          onSavedQueryUpdated={onSavedQueryUpdated}
          refreshInterval={refreshInterval}
          showAutoRefreshOnly={false}
          showFilterBar={!hideSavedQuery}
          showDatePicker={false}
          showQueryInput={true}
          showSaveQuery={true}
          timeHistory={timeHistory}
          dataTestSubj={dataTestSubj}
          savedQuery={savedQuery}
          displayStyle={isEsql ? 'withBorders' : displayStyle}
          isDisabled={isDisabled || isCreatingDataView || isDataViewPending}
          bubbleSubmitEvent={bubbleSubmitEvent}
        />
      </CustomStylesWrapper>
    );
  }
);

QueryBar.displayName = 'QueryBar';
