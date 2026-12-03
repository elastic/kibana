/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode, Ref } from 'react';
import React from 'react';
import type { CSSObject } from '@emotion/react';
import { EuiFilterGroup, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { useEnvironment } from '../hooks/use_environment';
import { EnvironmentFilter } from './environment_filter';
import { TimeRangePicker } from './time_range_picker';

/**
 * On a row of their own, the filters come after the date picker, which stays beside the leading
 * item rather than on a row of its own below them.
 */
const OWN_ROW_FILTERS_CSS: CSSObject = { order: 1 };
/**
 * As wide as their labels at least, so they fill the row up to the date picker, or all of it when
 * they do not fit beside it, rather than truncate.
 */
const FILLING_FILTERS_CSS: CSSObject = { flexBasis: 'auto' };

/** The environment picker and time range of an application's tab, shared with the Overview. */
export function ApplicationTabToolbar({
  environments,
  isLoading,
  onRefresh,
  leading,
  filters,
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
  /** Filter buttons that follow the environment picker in its group. */
  filters?: ReactNode;
  /** Buttons of the tab, before the time range at the end of the row. */
  actions?: ReactNode;
  /** The positioned element around the row, to measure it or to place what grows over it. */
  containerRef?: Ref<HTMLDivElement>;
  /** The filters have a row of their own: they fill it, to end where the rows around it do. */
  isFiltersOnOwnRow?: boolean;
}) {
  const { environment, setEnvironment } = useEnvironment();
  // Without a leading item to fill the row, filters beyond the environment fill it.
  const isFilling = leading === undefined && filters !== undefined;

  return (
    <div ref={containerRef} css={{ position: 'relative' }}>
      <EuiFlexGroup gutterSize="s" alignItems={leading ? 'flexStart' : 'center'} wrap>
        {leading}
        <EuiFlexItem
          grow={isFiltersOnOwnRow || isFilling}
          css={
            isFiltersOnOwnRow ? OWN_ROW_FILTERS_CSS : isFilling ? FILLING_FILTERS_CSS : undefined
          }
        >
          {/* Compressed, as tall as the date picker beside it. */}
          <EuiFilterGroup compressed fullWidth={isFiltersOnOwnRow}>
            <EnvironmentFilter
              environments={environments ?? []}
              selected={environment}
              onChange={setEnvironment}
              isLoading={isLoading && !environments}
            />
            {filters}
          </EuiFilterGroup>
        </EuiFlexItem>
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
    </div>
  );
}
