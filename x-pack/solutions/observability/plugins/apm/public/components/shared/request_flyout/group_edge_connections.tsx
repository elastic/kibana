/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBasicTable,
  EuiCallOut,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiSwitch,
  EuiTitle,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import React, { memo, useMemo, useState } from 'react';
import type { ServiceGroupConnection } from '../../../../common/service_map';
import { getEdgeId } from '../../../../common/service_map/utils';
import { REQUEST_FLYOUT_EBT_ACTIONS, REQUEST_FLYOUT_EBT_ELEMENTS } from './ebt_constants';
import { ExpandableNameCell } from './expandable_name_cell';
import { filterGroupEdgeRows, sortGroupEdgeRows, type GroupEdgeRow } from './group_edge_rows';
import { getCallRateColumn, getFailureRateColumn } from './table_columns';
import { useTablePagination } from './use_table_pagination';

const SEARCH_LABEL = i18n.translate('xpack.apm.serviceGroupEdgeFlyout.searchPlaceholder', {
  defaultMessage: 'Search by service name',
});

interface GroupEdgeConnectionsProps {
  rows: GroupEdgeRow[];
  isLoading: boolean;
  hasError: boolean;
  /** The connection whose flyout is open. */
  openConnection: ServiceGroupConnection | null;
  onToggle: (connection: ServiceGroupConnection) => void;
}

/**
 * The connections behind a group edge, with search, a failing filter and paging. A connection
 * without stats stays in the list: its own flyout loads its data separately.
 */
export const GroupEdgeConnections = memo(
  ({ rows, isLoading, hasError, openConnection, onToggle }: GroupEdgeConnectionsProps) => {
    const [search, setSearch] = useState('');
    const [failingOnly, setFailingOnly] = useState(false);
    const sortedRows = useMemo(() => sortGroupEdgeRows(rows), [rows]);
    const filteredRows = useMemo(
      () => filterGroupEdgeRows(sortedRows, { search, failingOnly }),
      [sortedRows, search, failingOnly]
    );
    const { pageItems, pagination, onTableChange } = useTablePagination(filteredRows);

    const columns = useMemo<Array<EuiBasicTableColumn<GroupEdgeRow>>>(
      () => [
        {
          name: i18n.translate('xpack.apm.serviceGroupEdgeFlyout.connectionColumn', {
            defaultMessage: 'Connection',
          }),
          render: (row: GroupEdgeRow) => (
            <ExpandableNameCell
              data-test-subj="serviceGroupEdgeConnection"
              ebtElement={REQUEST_FLYOUT_EBT_ELEMENTS.GROUP_CONNECTION}
              name={`${row.sourceLabel} → ${row.targetLabel}`}
              isExpanded={
                openConnection?.source === row.source && openConnection?.target === row.target
              }
              onToggle={() => onToggle(row.connection)}
            />
          ),
        },
        getCallRateColumn<GroupEdgeRow>(
          'throughput',
          i18n.translate('xpack.apm.serviceGroupEdgeFlyout.throughputColumn', {
            defaultMessage: 'Throughput',
          })
        ),
        getFailureRateColumn<GroupEdgeRow>(
          'failureRate',
          i18n.translate('xpack.apm.serviceGroupEdgeFlyout.failedTransactionRateColumn', {
            defaultMessage: 'Failed transaction rate',
          })
        ),
      ],
      [openConnection, onToggle]
    );

    return (
      <section>
        <EuiTitle size="xs">
          <h3>
            {i18n.translate('xpack.apm.serviceGroupEdgeFlyout.connectionsTitle', {
              defaultMessage: 'Connections',
            })}
          </h3>
        </EuiTitle>
        <EuiSpacer size="s" />
        {hasError && (
          <>
            <EuiCallOut
              announceOnMount
              size="s"
              color="danger"
              iconType="error"
              title={i18n.translate('xpack.apm.serviceGroupEdgeFlyout.errorLabel', {
                defaultMessage: 'Unable to load the stats of these connections.',
              })}
              data-test-subj="serviceGroupEdgeStatsError"
            />
            <EuiSpacer size="s" />
          </>
        )}
        <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center">
          <EuiFlexItem>
            <EuiFieldSearch
              compressed
              fullWidth
              incremental
              isClearable
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={SEARCH_LABEL}
              aria-label={SEARCH_LABEL}
              data-test-subj="serviceGroupEdgeSearch"
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiSwitch
              compressed
              label={i18n.translate('xpack.apm.serviceGroupEdgeFlyout.failingOnlyLabel', {
                defaultMessage: 'Failing only',
              })}
              checked={failingOnly}
              onChange={(event) => setFailingOnly(event.target.checked)}
              data-test-subj="requestFlyoutFailingOnly"
              {...getEbtProps({
                action: REQUEST_FLYOUT_EBT_ACTIONS.FILTER_FAILING,
                element: REQUEST_FLYOUT_EBT_ELEMENTS.FAILING_ONLY,
              })}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="s" />
        <EuiBasicTable
          columns={columns}
          items={pageItems}
          itemId={(row) => getEdgeId(row.source, row.target)}
          loading={isLoading}
          pagination={pagination}
          onChange={onTableChange}
          noItemsMessage={
            isLoading
              ? i18n.translate('xpack.apm.serviceGroupEdgeFlyout.loadingLabel', {
                  defaultMessage: 'Loading connections…',
                })
              : i18n.translate('xpack.apm.serviceGroupEdgeFlyout.noMatchesLabel', {
                  defaultMessage: 'No connections match.',
                })
          }
          tableCaption={i18n.translate('xpack.apm.serviceGroupEdgeFlyout.tableCaption', {
            defaultMessage: 'Connections behind this edge',
          })}
          data-test-subj="serviceGroupEdgeTable"
        />
      </section>
    );
  }
);
