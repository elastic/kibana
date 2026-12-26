/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { lazy, type ReactNode } from 'react';
import { EuiLoadingSpinner } from '@elastic/eui';
import type { ESQLRow } from '@kbn/es-types';
import type { AggregateQuery } from '@kbn/es-query';
import { withSuspense } from '@kbn/shared-ux-utility';
import useAsync from 'react-use/lib/useAsync';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { DatatableColumn } from '@kbn/expressions-plugin/common';
import { CellActionsProvider } from '@kbn/cell-actions';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { untilPluginStartServicesReady } from './kibana_services';
import type { ESQLDataGridState } from './types';

interface ESQLDataGridProps {
  rows: ESQLRow[];
  dataView: DataView;
  columns: DatatableColumn[];
  query: AggregateQuery;
  /**
   * Optional parameters
   */
  flyoutType?: 'overlay' | 'push';
  isTableView?: boolean;
  initialColumns?: DatatableColumn[];
  fullHeight?: boolean;
  /** Caps the table height in pixels; shorter tables keep the height of their rows and longer ones scroll. */
  maxHeight?: number;
  initialRowHeight?: number;
  controlColumnIds?: string[]; // default: ['openDetails', 'select']
  isApproximate?: boolean;
  showColumnTokens?: boolean;
  showColumnTokenTooltips?: boolean;
  /** Extra controls rendered in the grid toolbar. */
  additionalToolbarControls?: ReactNode;
  /** Paginates the rows; when `false` the table scrolls instead. Defaults to `true`. */
  isPaginationEnabled?: boolean;
  /** Shows the column header actions menu. Defaults to `true`. */
  isColumnActionsEnabled?: boolean;
  /** Shows the column selector, display options, keyboard shortcuts and in-table search. Defaults to `true`. */
  showDefaultToolbarControls?: boolean;
  /** Sizes each column wide enough to show its full header. Resized widths take precedence. */
  fitColumnsToHeaders?: boolean;
  showOpenInDiscoverLink?: boolean; // default: true
  initialState?: ESQLDataGridState;
  onStateChange?: (state: ESQLDataGridState) => void;
}

const DataGridLazy = withSuspense(lazy(() => import('./data_grid')));

export const ESQLDataGrid = (props: ESQLDataGridProps) => {
  const { loading, value } = useAsync(() => {
    const startServicesPromise = untilPluginStartServicesReady();
    return Promise.all([startServicesPromise]);
  }, []);

  const getWrapper = (children: JSX.Element) => {
    if (props.maxHeight !== undefined) {
      return <div css={{ maxHeight: props.maxHeight, overflow: 'auto' }}>{children}</div>;
    }
    return props.fullHeight ? <div css={{ height: 500 }}>{children}</div> : <>{children}</>;
  };

  const deps = value?.[0];
  if (loading || !deps) return <EuiLoadingSpinner />;

  return (
    <KibanaContextProvider
      services={{
        ...deps,
      }}
    >
      <CellActionsProvider getTriggerCompatibleActions={deps.uiActions.getTriggerCompatibleActions}>
        {getWrapper(
          <DataGridLazy
            data={deps.data}
            uiActions={deps.uiActions}
            fieldFormats={deps.fieldFormats}
            core={deps.core}
            share={deps.share}
            {...props}
            isApproximate={props.isApproximate ?? false}
          />
        )}
      </CellActionsProvider>
    </KibanaContextProvider>
  );
};
