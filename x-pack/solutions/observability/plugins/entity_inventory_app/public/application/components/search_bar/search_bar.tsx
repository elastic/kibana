/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import moment from 'moment';
import { css } from '@emotion/react';
import { EuiFlexGroup, EuiFlexItem, EuiText, useEuiTheme } from '@elastic/eui';
import type { TimeRange } from '@kbn/es-query';
import { ENTITY_INVENTORY_APP_NAME, ENTITY_INVENTORY_MAX_TIME_RANGE_DAYS } from '../../constants';
import { QUICK_RANGES } from './quick_ranges';
import type { EntityInventorySearchSubmitPayload } from '../../context/search_context';
import { useEntityInventorySearch } from '../../context/search_context';
import { useEntityInventoryDataView } from '../../hooks/use_entity_inventory_data_view';
import { useTimeRangeLimitToast } from '../../hooks/use_time_range_limit_toast';
import { useKibana } from '../../../hooks/use_kibana';
import { MAX_TIME_RANGE_HINT, SEARCH_BAR_PLACEHOLDERS } from '../../translations';

export const EntityInventorySearchBar = () => {
  const { euiTheme } = useEuiTheme();
  const {
    services: { unifiedSearch, notifications },
  } = useKibana();
  const { entityCategory, query, filters, dateRange, setFilters, isTimeRangeLimited, submit } =
    useEntityInventorySearch();
  const { dataView } = useEntityInventoryDataView();
  // SearchBar only resyncs its picker when the range props change, so remount it whenever the
  // committed range differs from the submitted one (e.g. a repeated over-limit pick).
  const [searchBarKey, setSearchBarKey] = useState(0);
  const { onRangeChange, dismiss: dismissLimitToast } = useTimeRangeLimitToast({
    toasts: notifications.toasts,
    maxDays: isTimeRangeLimited ? ENTITY_INVENTORY_MAX_TIME_RANGE_DAYS : Infinity,
    resetKey: entityCategory,
  });

  const onQueryChange = useCallback(
    ({ dateRange: changedRange }: { dateRange: TimeRange }) => onRangeChange(changedRange),
    [onRangeChange]
  );

  const onQuerySubmit = useCallback(
    ({ dateRange: submittedRange, query: submittedQuery }: EntityInventorySearchSubmitPayload) => {
      dismissLimitToast();
      const committedRange = submit({ dateRange: submittedRange, query: submittedQuery });
      if (committedRange.from !== submittedRange.from || committedRange.to !== submittedRange.to) {
        setSearchBarKey((key) => key + 1);
      }
    },
    [dismissLimitToast, submit]
  );

  const { SearchBar } = unifiedSearch.ui;

  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="flexStart"
      responsive={false}
      css={css`
        min-height: ${euiTheme.size.xxl};
      `}
    >
      <EuiFlexItem>
        <SearchBar
          key={`${entityCategory}:${searchBarKey}`}
          appName={ENTITY_INVENTORY_APP_NAME}
          dataTestSubj="entityInventorySearchBar"
          displayStyle="inPage"
          iconType="magnify"
          placeholder={SEARCH_BAR_PLACEHOLDERS[entityCategory]}
          indexPatterns={dataView ? [dataView] : undefined}
          useDefaultBehaviors={false}
          enableDateRangePicker={false}
          legacyDatePickerProps={
            isTimeRangeLimited
              ? {
                  minDate: moment().subtract(ENTITY_INVENTORY_MAX_TIME_RANGE_DAYS, 'days'),
                  commonlyUsedRanges: QUICK_RANGES,
                }
              : undefined
          }
          showDatePicker
          showFilterBar
          hiddenFilterPanelOptions={['pinFilter']}
          showQueryInput
          showQueryMenu
          showSubmitButton
          showSavedQueryControls={false}
          isAutoRefreshDisabled
          isRefreshPaused
          query={query}
          filters={filters}
          dateRangeFrom={dateRange.from}
          dateRangeTo={dateRange.to}
          onQuerySubmit={onQuerySubmit}
          onQueryChange={onQueryChange}
          onFiltersUpdated={setFilters}
        />
      </EuiFlexItem>
      {isTimeRangeLimited && (
        <EuiFlexItem
          grow={false}
          css={css`
            justify-content: center;
            min-height: ${euiTheme.size.xl};
          `}
        >
          <EuiText size="xs" color="subdued" data-test-subj="entityInventoryMaxTimeRangeHint">
            {MAX_TIME_RANGE_HINT}
          </EuiText>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};
