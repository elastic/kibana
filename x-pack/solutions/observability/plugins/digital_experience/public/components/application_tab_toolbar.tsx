/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode, Ref } from 'react';
import React from 'react';
import { EuiFilterGroup, EuiFlexGroup, EuiFlexItem, EuiSpacer } from '@elastic/eui';
import { useEnvironment } from '../hooks/use_environment';
import { EnvironmentFilter } from './environment_filter';
import { TimeRangePicker } from './time_range_picker';

export function ApplicationFilterGroup({
  environments,
  isLoading,
  layout,
  children,
}: {
  environments?: string[];
  isLoading?: boolean;
  layout: 'inline' | 'wrapped' | 'flyout' | 'wrapButtons';
  children: ReactNode;
}) {
  const { environment, setEnvironment } = useEnvironment();
  return (
    <EuiFilterGroup
      compressed
      fullWidth={layout === 'wrapped' || layout === 'flyout'}
      css={[
        layout === 'wrapped' && { minInlineSize: 'max-content' },
        layout === 'wrapButtons' && { flexWrap: 'wrap' },
      ]}
    >
      <EnvironmentFilter
        environments={environments ?? []}
        selected={environment}
        onChange={setEnvironment}
        isLoading={Boolean(isLoading && !environments)}
      />
      {children}
    </EuiFilterGroup>
  );
}

/** The environment picker and time range of an application's tab, shared with the Overview. */
export function ApplicationTabToolbar({
  environments,
  isLoading,
  onRefresh,
  leading,
  searchBar,
  clearFilters,
  filters,
  children,
  showFilters = true,
  actions,
  containerRef,
  isFiltersOnOwnRow = false,
}: {
  /** `undefined` until the tab has loaded once. */
  environments: string[] | undefined;
  isLoading: boolean;
  onRefresh: () => void;
  /**
   * A flex item that fills the row before the environment picker, e.g. a query bar; the items are
   * then aligned to the top, so a bar that grows does not move them.
   */
  leading?: ReactNode;
  /** A full first row for search and time, with wrapping filter buttons below. */
  searchBar?: ReactNode;
  clearFilters?: ReactNode;
  /** Filter buttons that follow the environment picker in its group. */
  filters?: ReactNode;
  /** Applied filter pills stay on the page when the controls move into the push flyout. */
  children?: ReactNode;
  showFilters?: boolean;
  /** Buttons of the tab, before the time range at the end of the row. */
  actions?: ReactNode;
  /** The positioned element around the row, to measure it or to place what grows over it. */
  containerRef?: Ref<HTMLDivElement>;
  /** Move the filters below the search and time range when they no longer fit. */
  isFiltersOnOwnRow?: boolean;
}) {
  return (
    <div ref={containerRef} css={{ position: 'relative' }}>
      <EuiFlexGroup gutterSize="s" alignItems={leading || searchBar ? 'flexStart' : 'center'} wrap>
        {searchBar ? (
          <EuiFlexItem grow css={{ minInlineSize: 300 }}>
            {searchBar}
          </EuiFlexItem>
        ) : (
          leading
        )}
        {showFilters && !searchBar && (
          <EuiFlexItem
            grow={false}
            css={
              isFiltersOnOwnRow
                ? { order: 1, flexBasis: '100%', minInlineSize: 0, overflowX: 'auto' }
                : undefined
            }
          >
            <ApplicationFilterGroup
              environments={environments}
              isLoading={isLoading}
              layout={isFiltersOnOwnRow ? 'wrapped' : 'inline'}
            >
              {filters}
            </ApplicationFilterGroup>
          </EuiFlexItem>
        )}
        {/*
          At the end of the row, or of its own when the filters leave no room. As wide as the
          picker is, which a range's label changes: a fixed width would leave a gap before a short
          label, e.g. "Last 12 years".
        */}
        {actions && (
          <EuiFlexItem grow={false} css={{ marginInlineStart: 'auto' }}>
            {actions}
          </EuiFlexItem>
        )}
        <EuiFlexItem
          grow={false}
          css={{ flexShrink: 0, marginInlineStart: actions ? undefined : 'auto' }}
        >
          <TimeRangePicker onRefresh={onRefresh} />
        </EuiFlexItem>
      </EuiFlexGroup>
      {showFilters && searchBar && (
        <>
          <EuiSpacer size="s" />
          <EuiFlexGroup gutterSize="s" alignItems="center" wrap>
            <EuiFlexItem grow={false}>
              <ApplicationFilterGroup
                environments={environments}
                isLoading={isLoading}
                layout="wrapButtons"
              >
                {filters}
              </ApplicationFilterGroup>
            </EuiFlexItem>
            {clearFilters && <EuiFlexItem grow={false}>{clearFilters}</EuiFlexItem>}
          </EuiFlexGroup>
        </>
      )}
      {children && (
        <>
          <EuiSpacer size="s" />
          {children}
        </>
      )}
    </div>
  );
}
