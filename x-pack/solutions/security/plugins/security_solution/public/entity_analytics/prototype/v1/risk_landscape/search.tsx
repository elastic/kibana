/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { Filter, Query, TimeRange } from '@kbn/es-query';
import { SearchBar } from '@kbn/unified-search-plugin/public';
import { AnimatedSearchBarContainer } from '@kbn/cloud-security-posture-graph/src/components/graph_investigation/styles';
import { PageScope } from '../../../../data_view_manager/constants';
import { useDataView } from '../../../../data_view_manager/hooks/use_data_view';

const EMPTY_QUERY: Query = { query: '', language: 'kuery' };
/** The spotlight shows the last 24 hours. */
const DEFAULT_TIME_RANGE: TimeRange = { from: 'now-24h', to: 'now' };

/**
 * The search bar of the Graph, above the canvas: the same query input, filters and date picker
 * over the same data view, so it suggests the real fields and date ranges. A prototype: the
 * query, the filters and the dates are kept, and do not change the graph.
 */
export const GraphSearchBar: React.FC<{
  isToggled: boolean;
  onFilterCountChange: (count: number) => void;
}> = ({ isToggled, onFilterCountChange }) => {
  const { dataView } = useDataView(PageScope.default);
  const [query, setQuery] = useState<Query>(EMPTY_QUERY);
  const [filters, setFilters] = useState<Filter[]>([]);
  const [timeRange, setTimeRange] = useState<TimeRange>(DEFAULT_TIME_RANGE);

  if (!dataView) return null;
  return (
    <AnimatedSearchBarContainer className={isToggled ? undefined : 'toggled-off'}>
      <div>
        <SearchBar<Query>
          showFilterBar={true}
          showDatePicker={true}
          showAutoRefreshOnly={false}
          showSaveQuery={false}
          showQueryInput={true}
          disableQueryLanguageSwitcher={true}
          isAutoRefreshDisabled={true}
          dateRangeFrom={timeRange.from}
          dateRangeTo={timeRange.to}
          query={query}
          indexPatterns={[dataView]}
          filters={filters}
          submitButtonStyle={'iconOnly'}
          onFiltersUpdated={(next) => {
            setFilters(next);
            onFilterCountChange(next.length);
          }}
          onQuerySubmit={(payload) => {
            setTimeRange({ ...payload.dateRange });
            setQuery(payload.query || EMPTY_QUERY);
          }}
        />
      </div>
    </AnimatedSearchBarContainer>
  );
};
