/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import React from 'react';
import { EuiFilterGroup, EuiFlexGroup, EuiFlexItem, EuiSpacer } from '@elastic/eui';
import { useEnvironment } from '../hooks/use_environment';
import { EnvironmentFilter } from './environment_filter';
import { TimeRangePicker } from './time_range_picker';

/**
 * The environment picker and time range of an application's tab. With a query bar, as Kibana's
 * search bars (APM, Infra, Discover): the bar, the tab's actions and the date picker on the first
 * row, and the environment, the filters and the button that clears them on the row below.
 * Without one, all of it on one row, the date picker at its end.
 */
export function ApplicationTabToolbar({
  environments,
  isLoading,
  onRefresh,
  searchBar,
  filters,
  clearFilters,
  actions,
}: {
  /** `undefined` until the tab has loaded once. */
  environments: string[] | undefined;
  isLoading: boolean;
  onRefresh: () => void;
  /** The query bar, which fills the first row. */
  searchBar?: ReactNode;
  /** Filter buttons that follow the environment picker in its group. */
  filters?: ReactNode;
  /** The button that clears the filters, after their group, e.g. a `ClearFiltersButton`. */
  clearFilters?: ReactNode;
  /** Buttons of the tab, before the date picker. */
  actions?: ReactNode;
}) {
  const { environment, setEnvironment } = useEnvironment();

  const filterItems = (
    <>
      {/* As wide as the buttons' labels: the buttons never stretch to fill the row. */}
      <EuiFlexItem grow={false}>
        {/* Compressed, as tall as the date picker. Its buttons wrap when the row is too narrow for
            them all, as EUI wraps them on small screens only. */}
        <EuiFilterGroup compressed css={{ flexWrap: 'wrap' }}>
          <EnvironmentFilter
            environments={environments ?? []}
            selected={environment}
            onChange={setEnvironment}
            isLoading={isLoading && !environments}
          />
          {filters}
        </EuiFilterGroup>
      </EuiFlexItem>
      {clearFilters && <EuiFlexItem grow={false}>{clearFilters}</EuiFlexItem>}
    </>
  );
  // As wide as the picker is, which a range's label changes: a fixed width would leave a gap
  // before a short label, e.g. "Last 12 years".
  const endItems = (
    <>
      {actions && <EuiFlexItem grow={false}>{actions}</EuiFlexItem>}
      <EuiFlexItem grow={false} css={{ flexShrink: 0 }}>
        <TimeRangePicker onRefresh={onRefresh} />
      </EuiFlexItem>
    </>
  );

  if (!searchBar) {
    return (
      <EuiFlexGroup gutterSize="s" alignItems="center" wrap>
        {filterItems}
        <EuiFlexItem grow={false} css={{ marginInlineStart: 'auto' }}>
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            {endItems}
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  }

  return (
    <>
      {/* Aligned to the top, so the bar's error under it does not move the date picker. */}
      <EuiFlexGroup gutterSize="s" alignItems="flexStart" wrap>
        <EuiFlexItem grow css={{ minInlineSize: 300 }}>
          {searchBar}
        </EuiFlexItem>
        {endItems}
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiFlexGroup gutterSize="s" alignItems="center" wrap>
        {filterItems}
      </EuiFlexGroup>
    </>
  );
}
