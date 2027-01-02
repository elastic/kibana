/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useCallback, useMemo, useRef } from 'react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import {
  EuiButton,
  EuiInMemoryTable,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiLoadingSpinner,
  EuiText,
  EuiTextBlockTruncate,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { useHistory } from 'react-router-dom';
import { reactRouterNavigate, useKibana } from '@kbn/kibana-react-plugin/public';

import { getDatasetsPathForDataSource } from './app_paths';
import { BulkManageButton } from './bulk_manage_button';
import { DataSourceRowActions } from './data_source_row_actions';
import { ALL_DATA_SOURCE_TYPES, type DataSource } from '../common';
import { getDataSourceTypeVerbose } from './get_data_source_type_label';
import { DataSourceConnectionStatusHealth } from './data_source_connection_status_badge';
import {
  getMockDataSourceConnectionStatus,
  type DataSourceConnectionStatus,
} from './data_source_connection_status';
import {
  DISABLED_TABLE_ROW_CLASS,
  EMPTY_DISABLED_DATA_SOURCE_NAMES,
  getDisabledTableRowCss,
} from './disabled_table_row_styles';
import { mainTranslations } from './main_i18n';
import { STATE_FIELD, StateFilter } from './state_filter';
import type { DataFederationKibanaServices } from './types';

/**
 * Sorting by status groups the data sources still being checked first and the closed ones,
 * which have no connection status, last.
 */
const CONNECTION_STATUS_SORT_ORDER: Record<
  DataSourceConnectionStatus | 'checking' | 'closed',
  number
> = {
  checking: 0,
  connected: 1,
  broken: 2,
  closed: 3,
};

/** Table row carrying the effective state so the State filter can match on it. */
type DataSourceTableRow = DataSource & { state: 'open' | 'closed' };

const EMPTY_CHECKING_DATA_SOURCE_NAMES: ReadonlySet<string> = new Set();
const EMPTY_CONNECTION_STATUSES: ReadonlyMap<string, DataSourceConnectionStatus> = new Map();
const EMPTY_CONNECTION_CHECKED_AT: ReadonlyMap<string, number> = new Map();

export interface DataSourcesTableProps {
  dataSources: DataSource[];
  selectedDataSources: DataSource[];
  dataSetsCountByDataSource: ReadonlyMap<string, number>;
  /** Checked results, which replace the mock status derived from the name. */
  connectionStatuses?: ReadonlyMap<string, DataSourceConnectionStatus>;
  /** When each result was checked (epoch ms); others show a mock time derived from the name. */
  connectionCheckedAt?: ReadonlyMap<string, number>;
  /** Data sources whose connection check is still running. */
  checkingDataSourceNames?: ReadonlySet<string>;
  /** Re-checks a data source connection, offered when it is disconnected. */
  onRetryConnection?: (name: string) => void;
  onSelectionChange: (next: DataSource[]) => void;
  onCreate: () => void;
  onEdit: (item: DataSource) => void;
  onDelete: (item: DataSource) => void;
  onDeleteSelected: (items: readonly DataSource[]) => void;
  disabledDataSourceNames?: ReadonlySet<string>;
  onDataSourceEnabledChange?: (name: string, enabled: boolean) => void;
}

export const DataSourcesTable: FunctionComponent<DataSourcesTableProps> = ({
  dataSources,
  selectedDataSources,
  dataSetsCountByDataSource,
  connectionStatuses = EMPTY_CONNECTION_STATUSES,
  connectionCheckedAt = EMPTY_CONNECTION_CHECKED_AT,
  checkingDataSourceNames = EMPTY_CHECKING_DATA_SOURCE_NAMES,
  onRetryConnection,
  onSelectionChange,
  onCreate,
  onEdit,
  onDelete,
  onDeleteSelected,
  disabledDataSourceNames = EMPTY_DISABLED_DATA_SOURCE_NAMES,
  onDataSourceEnabledChange,
}) => {
  const {
    services: { docLinks },
  } = useKibana<DataFederationKibanaServices>();
  const { euiTheme } = useEuiTheme();
  const history = useHistory();
  const disabledRowCss = useMemo(() => getDisabledTableRowCss(euiTheme), [euiTheme]);

  const emptyMessage = useMemo(
    () => (
      <>
        {mainTranslations.columns.dataSources.noItems}{' '}
        <EuiLink href={docLinks.links.dataFederation.dataSources} target="_blank">
          {mainTranslations.docsLink}
        </EuiLink>
      </>
    ),
    [docLinks.links.dataFederation.dataSources]
  );
  /**
   * A data source being checked leads the list, so a newly connected one is on the
   * first page with its spinner in view. Sorting a column still takes precedence.
   */
  const orderedDataSources = useMemo(() => {
    // A closed data source isn't being checked as far as the table shows.
    const isChecking = (name: string) =>
      checkingDataSourceNames.has(name) && !disabledDataSourceNames.has(name);

    if (!dataSources.some(({ name }) => isChecking(name))) {
      return dataSources;
    }

    return [
      ...dataSources.filter(({ name }) => isChecking(name)),
      ...dataSources.filter(({ name }) => !isChecking(name)),
    ];
  }, [checkingDataSourceNames, dataSources, disabledDataSourceNames]);

  const isStateFiltered = useRef(false);
  // Rows can leave the filtered view when toggled, so drop the now hidden selection.
  const setSelectedDataSourcesOpen = (isOpen: boolean) => {
    selectedDataSources.forEach(({ name }) => onDataSourceEnabledChange?.(name, isOpen));
    if (isStateFiltered.current) {
      onSelectionChange([]);
    }
  };

  // Recomputed whenever a data source is opened or closed.
  const toTableRow = useCallback(
    (item: DataSource): DataSourceTableRow => ({
      ...item,
      state: disabledDataSourceNames.has(item.name) ? 'closed' : 'open',
    }),
    [disabledDataSourceNames]
  );
  const tableItems = useMemo(
    () => orderedDataSources.map(toTableRow),
    [orderedDataSources, toTableRow]
  );
  const tableSelectedItems = useMemo(
    () => selectedDataSources.map(toTableRow),
    [selectedDataSources, toTableRow]
  );

  const columns = useMemo<Array<EuiBasicTableColumn<DataSourceTableRow>>>(
    () => [
      {
        field: 'name',
        name: mainTranslations.columns.dataSources.name,
        sortable: true,
        width: '22%',
        'data-test-subj': 'dataSetsColName',
      },
      {
        name: mainTranslations.columns.dataSources.status,
        sortable: (item: DataSource) =>
          CONNECTION_STATUS_SORT_ORDER[
            disabledDataSourceNames.has(item.name)
              ? 'closed'
              : checkingDataSourceNames.has(item.name)
                ? 'checking'
                : (connectionStatuses.get(item.name) ??
                  getMockDataSourceConnectionStatus(item.name))
          ],
        width: '14%',
        render: (item: DataSource) =>
          // A closed data source has no connection, so it wins over a pending check.
          disabledDataSourceNames.has(item.name) ? (
            <EuiToolTip content={mainTranslations.columns.dataSources.connectionStatusClosed}>
              <span
                tabIndex={0}
                aria-label={mainTranslations.columns.dataSources.connectionStatusClosed}
                data-test-subj="dataSourceConnectionStatusClosed"
              >
                –
              </span>
            </EuiToolTip>
          ) : checkingDataSourceNames.has(item.name) ? (
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiLoadingSpinner size="s" />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText size="s" data-test-subj="dataSourceConnectionStatusChecking">
                  {mainTranslations.columns.dataSources.connectionStatusChecking}
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          ) : (
            <DataSourceConnectionStatusHealth
              dataSourceName={item.name}
              status={connectionStatuses.get(item.name)}
              checkedAt={connectionCheckedAt.get(item.name)}
              onEdit={() => onEdit(item)}
              onRetry={onRetryConnection ? () => onRetryConnection(item.name) : undefined}
            />
          ),
        'data-test-subj': 'dataSetsColStatus',
      },
      {
        name: mainTranslations.columns.dataSources.dataSetsCount,
        width: '10%',
        render: (item: DataSource) => {
          const count = dataSetsCountByDataSource.get(item.name) ?? 0;
          return count > 0 ? (
            <EuiLink
              {...reactRouterNavigate(history, getDatasetsPathForDataSource(item.name))}
              data-test-subj="dataSetsColDataSetsCountLink"
            >
              {count}
            </EuiLink>
          ) : (
            count
          );
        },
        'data-test-subj': 'dataSetsColDataSetsCount',
      },
      {
        field: 'type',
        name: mainTranslations.columns.dataSources.type,
        sortable: true,
        width: '18%',
        render: (value: DataSource['type']) => getDataSourceTypeVerbose(value),
        'data-test-subj': 'dataSetsColType',
      },
      {
        field: 'description',
        name: mainTranslations.columns.dataSources.description,
        render: (description: DataSource['description']) => (
          <EuiTextBlockTruncate lines={2} title={description}>
            {description}
          </EuiTextBlockTruncate>
        ),
        sortable: true,
        'data-test-subj': 'dataSetsColDescription',
      },
      {
        name: mainTranslations.columns.dataSources.state,
        width: '8%',
        sortable: (item: DataSource) => (disabledDataSourceNames.has(item.name) ? 1 : 0),
        render: (item: DataSource) =>
          disabledDataSourceNames.has(item.name)
            ? mainTranslations.columns.dataSources.stateClosed
            : mainTranslations.columns.dataSources.stateOpen,
        'data-test-subj': 'dataSetsColState',
      },
      {
        name: mainTranslations.columns.dataSources.actions,
        width: '8%',
        actions: [
          {
            render: (item: DataSource) => (
              <DataSourceRowActions
                isOpen={!disabledDataSourceNames.has(item.name)}
                canEdit={ALL_DATA_SOURCE_TYPES.includes(item.type)}
                hasDataSets={(dataSetsCountByDataSource.get(item.name) ?? 0) > 0}
                onEdit={() => onEdit(item)}
                onToggleOpen={() =>
                  onDataSourceEnabledChange?.(item.name, disabledDataSourceNames.has(item.name))
                }
                onDelete={() => onDelete(item)}
              />
            ),
          },
        ],
      },
    ],
    [
      checkingDataSourceNames,
      connectionCheckedAt,
      connectionStatuses,
      dataSetsCountByDataSource,
      disabledDataSourceNames,
      history,
      onDataSourceEnabledChange,
      onDelete,
      onEdit,
      onRetryConnection,
    ]
  );

  return (
    <>
      <EuiInMemoryTable<DataSourceTableRow>
        items={tableItems}
        itemId="name"
        columns={columns}
        css={disabledRowCss}
        rowProps={(item) =>
          disabledDataSourceNames.has(item.name)
            ? { className: DISABLED_TABLE_ROW_CLASS }
            : undefined
        }
        search={{
          box: {
            incremental: true,
            placeholder: mainTranslations.columns.dataSources.searchPlaceholder,
            'data-test-subj': 'dataSetsSearch',
            schema: {
              fields: {
                name: { type: 'string' },
                type: { type: 'string' },
                description: { type: 'string' },
              },
            },
          },
          filters: [{ type: 'custom_component', component: StateFilter }],
          onChange: ({ query }) => {
            isStateFiltered.current = Boolean(query?.hasSimpleFieldClause(STATE_FIELD));
            onSelectionChange([]);
            return true;
          },
          toolsLeft:
            selectedDataSources.length > 0 ? (
              <BulkManageButton
                labels={{
                  manage: mainTranslations.bulkActions.dataSources.manage(
                    selectedDataSources.length
                  ),
                  open: mainTranslations.bulkActions.dataSources.open(selectedDataSources.length),
                  close: mainTranslations.bulkActions.dataSources.close(selectedDataSources.length),
                  delete: mainTranslations.bulkActions.dataSources.delete(
                    selectedDataSources.length
                  ),
                }}
                canOpen={selectedDataSources.some(({ name }) => disabledDataSourceNames.has(name))}
                // With a mixed selection only offer to open, so the menu never shows both.
                canClose={selectedDataSources.every(
                  ({ name }) => !disabledDataSourceNames.has(name)
                )}
                canDelete={selectedDataSources.every(
                  ({ name }) => (dataSetsCountByDataSource.get(name) ?? 0) === 0
                )}
                deleteDisabledReason={mainTranslations.bulkActions.dataSources.deleteDisabledReason}
                onOpen={() => setSelectedDataSourcesOpen(true)}
                onClose={() => setSelectedDataSourcesOpen(false)}
                onDelete={() => onDeleteSelected(selectedDataSources)}
                data-test-subj="dataSetsManageButton"
                deleteTelemetryId="dataFederation-dataSources-bulkDeleteButton"
              />
            ) : undefined,
          toolsRight: (
            <EuiButton
              fill
              color="primary"
              data-test-subj="dataSetsCreateButton"
              data-telemetry-id="dataFederation-dataSources-createButton"
              onClick={onCreate}
            >
              {mainTranslations.actions.addButtonLabel}
            </EuiButton>
          ),
        }}
        rowHeader="name"
        selection={{
          selected: tableSelectedItems,
          onSelectionChange,
        }}
        sorting
        pagination={{
          pageSizeOptions: [5, 10, 20],
          initialPageSize: 10,
        }}
        data-test-subj="dataSetsTable"
        tableCaption={mainTranslations.columns.dataSources.caption}
        noItemsMessage={emptyMessage}
        tableLayout="auto"
        responsiveBreakpoint={false}
      />
    </>
  );
};
