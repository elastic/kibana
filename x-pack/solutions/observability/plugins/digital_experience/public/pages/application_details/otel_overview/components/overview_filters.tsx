/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFilterButton } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { FilterValue } from '../../../../../common/filter_values';
import type {
  OverviewFilterName,
  OverviewFilterOptions,
  OverviewFilters,
} from '../../../../../common/overview_filters';
import { OVERVIEW_FILTER_NAMES } from '../../../../../common/overview_filters';
import {
  FilterPills,
  groupFilterPillsOf,
  type FilterPillGroup,
} from '../../../../components/filter_pills';
import { MultiFacetFilter, NO_COUNTRY_VALUES } from '../../../../components/multi_facet_filter';
import {
  APPLICATION_OVERVIEW_EBT_ELEMENTS,
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
} from '../../../../ebt_constants';
import type { Formatters } from '../../../../hooks/use_formatters';
import { FILTER_EBT_ELEMENTS, FILTER_LABELS, FILTER_NOTES } from './overview_filter_labels';
import { SavedViewsMenu } from './saved_views_menu';

/** The filters that have a button of their own; the others are in the "All filters" flyout. */
export const PINNED_FILTER_NAMES: readonly OverviewFilterName[] = [
  'browser',
  'os',
  'appVersion',
  'country',
  'pageUrl',
];

/** How many values the filters select in all, included and excluded. */
export const countSelectedValues = (filters: OverviewFilters): number =>
  OVERVIEW_FILTER_NAMES.reduce((total, name) => total + (filters[name] ?? []).length, 0);

/**
 * The buttons of the Overview's filters, to put in the `EuiFilterGroup` of the environment picker:
 * the pinned filters of `names`, and the one that opens all of them.
 */
export function OverviewFilterButtons({
  options,
  filters,
  setFilter,
  onOpenAllFilters,
  isLoading,
  formatters,
}: {
  options: OverviewFilterOptions | undefined;
  filters: OverviewFilters;
  setFilter: (name: OverviewFilterName, values: FilterValue[]) => void;
  onOpenAllFilters: () => void;
  isLoading: boolean;
  formatters: Pick<Formatters, 'formatNumber'>;
}) {
  const selectedCount = countSelectedValues(filters);

  return (
    <>
      {PINNED_FILTER_NAMES.map((name) => (
        <MultiFacetFilter
          key={name}
          data-test-subj={`digitalExperienceOverviewFilter-${name}`}
          ebtElement={FILTER_EBT_ELEMENTS[name]}
          label={FILTER_LABELS[name]}
          note={FILTER_NOTES[name]}
          emptyMessage={name === 'country' ? NO_COUNTRY_VALUES : undefined}
          buckets={options?.[name] ?? []}
          values={filters[name] ?? []}
          onChange={(values) => setFilter(name, values)}
          formatters={formatters}
          isLoading={isLoading && !options}
        />
      ))}
      <EuiFilterButton
        data-test-subj="digitalExperienceOverviewAllFilters"
        {...getEbtProps({
          action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_FILTER,
          element: APPLICATION_OVERVIEW_EBT_ELEMENTS.ALL_FILTERS,
        })}
        iconType="controls"
        hasActiveFilters={selectedCount > 0}
        numActiveFilters={selectedCount > 0 ? selectedCount : undefined}
        onClick={onOpenAllFilters}
      >
        {i18n.translate('xpack.digitalExperience.overview.filters.allFiltersLabel', {
          defaultMessage: 'All filters',
        })}
      </EuiFilterButton>
      <SavedViewsMenu />
    </>
  );
}

/** The pills of the Overview's filters (see `groupFilterPillsOf`). */
export const groupFilterPills = (
  filters: OverviewFilters,
  isSplit = false
): Array<FilterPillGroup<OverviewFilterName>> =>
  groupFilterPillsOf(OVERVIEW_FILTER_NAMES, filters, isSplit);

/** The Overview's filters as pills that remove their values, and the button that clears them all. */
export function OverviewFilterPills({
  filters,
  setFilter,
  onClear,
  isSplit = false,
}: {
  filters: OverviewFilters;
  setFilter: (name: OverviewFilterName, values: FilterValue[]) => void;
  onClear: () => void;
  isSplit?: boolean;
}) {
  return (
    <FilterPills
      names={OVERVIEW_FILTER_NAMES}
      labels={FILTER_LABELS}
      ebtElements={FILTER_EBT_ELEMENTS}
      clearEbtElement={APPLICATION_OVERVIEW_EBT_ELEMENTS.CLEAR_FILTERS}
      testSubjPrefix="digitalExperienceOverview"
      filters={filters}
      setFilter={setFilter}
      onClear={onClear}
      isSplit={isSplit}
    />
  );
}
