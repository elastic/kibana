/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import React from 'react';
import type { FilterValue } from '../../../../../common/filter_values';
import type {
  OverviewFilterName,
  OverviewFilterOptions,
  OverviewFilters,
} from '../../../../../common/overview_filters';
import { ApplicationTabToolbar } from '../../../../components/application_tab_toolbar';
import { ClearFiltersButton } from '../../../../components/clear_filters_button';
import { APPLICATION_OVERVIEW_EBT_ELEMENTS } from '../../../../ebt_constants';
import type { Formatters } from '../../../../hooks/use_formatters';
import { countSelectedValues, OverviewFilterButtons } from './overview_filters';
import { OverviewSearchBar } from './overview_search_bar';

/**
 * The Overview's toolbar: the query and the date picker on the first row, and the environment, the
 * pinned filters, "All filters", the saved views and Clear filters on the row below.
 */
export function OverviewToolbar({
  environments,
  filterOptions,
  filters,
  setFilter,
  onClearFilters,
  onOpenAllFilters,
  isLoading,
  onRefresh,
  formatters,
  actions,
}: {
  /** `undefined` until the Overview has loaded once. */
  environments: string[] | undefined;
  filterOptions: OverviewFilterOptions | undefined;
  filters: OverviewFilters;
  setFilter: (name: OverviewFilterName, values: FilterValue[]) => void;
  onClearFilters: () => void;
  onOpenAllFilters: () => void;
  isLoading: boolean;
  onRefresh: () => void;
  formatters: Pick<Formatters, 'formatNumber'>;
  actions?: ReactNode;
}) {
  return (
    <ApplicationTabToolbar
      environments={environments}
      isLoading={isLoading}
      onRefresh={onRefresh}
      actions={actions}
      searchBar={<OverviewSearchBar onRefresh={onRefresh} />}
      filters={
        <OverviewFilterButtons
          options={filterOptions}
          filters={filters}
          setFilter={setFilter}
          onOpenAllFilters={onOpenAllFilters}
          isLoading={isLoading}
          formatters={formatters}
        />
      }
      clearFilters={
        <ClearFiltersButton
          onClear={onClearFilters}
          isDisabled={countSelectedValues(filters) === 0}
          ebtElement={APPLICATION_OVERVIEW_EBT_ELEMENTS.CLEAR_FILTERS}
          data-test-subj="digitalExperienceOverviewClearFilters"
        />
      }
    />
  );
}
