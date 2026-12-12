/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import React from 'react';
import { EuiFlexItem } from '@elastic/eui';
import type { FilterValue } from '../../../../../common/filter_values';
import type {
  OverviewFilterName,
  OverviewFilterOptions,
  OverviewFilters,
} from '../../../../../common/overview_filters';
import { ApplicationTabToolbar } from '../../../../components/application_tab_toolbar';
import { limitFilters } from '../../../../components/facet_controls';
import { useEnvironment } from '../../../../hooks/use_environment';
import type { FilterFlyout } from '../../../../hooks/use_filter_flyout';
import { useFittingCount } from '../../../../hooks/use_fitting_count';
import type { Formatters } from '../../../../hooks/use_formatters';
import { OverviewFilterButtons, visibleFilters } from './overview_filters';
import { OverviewSearchBar } from './overview_search_bar';

/** Fit quick filters here so measuring the toolbar never re-renders the charts. */
export function OverviewToolbar({
  environments,
  filterOptions,
  filters,
  setFilter,
  flyout,
  isLoading,
  onRefresh,
  formatters,
  actions,
  children,
}: {
  /** `undefined` until the Overview has loaded once. */
  environments: string[] | undefined;
  filterOptions: OverviewFilterOptions | undefined;
  filters: OverviewFilters;
  setFilter: (name: OverviewFilterName, values: FilterValue[]) => void;
  flyout: FilterFlyout;
  isLoading: boolean;
  onRefresh: () => void;
  formatters: Pick<Formatters, 'formatNumber'>;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const { environment } = useEnvironment();
  const pinnedFilters = visibleFilters(filterOptions, filters);
  const {
    count: fittingCount,
    isWrapped,
    containerRef,
  } = useFittingCount({
    total: flyout.showQuickFilters ? pinnedFilters.length : 0,
    wrapBelow: 2,
    resetKey: JSON.stringify([pinnedFilters, filters, environment]),
  });
  const shownFilters = limitFilters(pinnedFilters, filters, fittingCount);

  return (
    <ApplicationTabToolbar
      containerRef={containerRef}
      isFiltersOnOwnRow={isWrapped}
      showFilters={flyout.showQuickFilters}
      environments={environments}
      isLoading={isLoading}
      onRefresh={onRefresh}
      actions={actions}
      leading={
        // The bar is never narrower than 300px, which the row has to leave room for.
        <EuiFlexItem grow css={{ minInlineSize: 300 }}>
          <OverviewSearchBar onRefresh={onRefresh} />
        </EuiFlexItem>
      }
      filters={
        <OverviewFilterButtons
          names={shownFilters}
          options={filterOptions}
          filters={filters}
          setFilter={setFilter}
          onOpenAllFilters={flyout.open}
          isLoading={isLoading}
          formatters={formatters}
        />
      }
    >
      {children}
    </ApplicationTabToolbar>
  );
}
