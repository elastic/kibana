/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import {
  EuiButton,
  EuiInMemoryTable,
  EuiTextBlockTruncate,
  Query,
  useEuiTheme,
} from '@elastic/eui';
import { useHistory } from 'react-router-dom';
import { reactRouterNavigate, useKibana } from '@kbn/kibana-react-plugin/public';

import type { DataSetWithName, DataSource } from '../common';
import { CREATE_DATASET_PATH, getCloneDatasetPath, getEditDatasetPath } from './app_paths';
import { BulkManageButton } from './bulk_manage_button';
import { DatasetRowActions } from './dataset_row_actions';
import { getDataSourceTypeVerbose } from './get_data_source_type_label';
import {
  DISABLED_TABLE_ROW_CLASS,
  EMPTY_DISABLED_DATA_SOURCE_NAMES,
  getDisabledTableRowCss,
} from './disabled_table_row_styles';
import { getDatasetEsqlQuery } from './get_dataset_esql_query';
import { mainTranslations } from './main_i18n';
import { STATE_FIELD, StateFilter } from './state_filter';
import type { DataFederationKibanaServices } from './types';

const DATA_SOURCE_FIELD = 'data_source';

/** Data set row in the table; `type` is resolved from the linked data source. */
export type DataSetListRow = DataSetWithName & { type?: DataSource['type'] };

/** Table row carrying the effective state so the State filter can match on it. */
type DatasetTableRow = DataSetListRow & { state: 'open' | 'closed' };

export interface DatasetsTableProps {
  items: DataSetListRow[];
  selectedItems: DataSetListRow[];
  dataSourceNames: string[];
  onSelectionChange: (next: DataSetListRow[]) => void;
  onDelete: (item: DataSetListRow) => void;
  onDeleteSelected: (items: DataSetListRow[]) => void;
  disabledDataSourceNames?: ReadonlySet<string>;
  /** Data source the table is filtered to on first render; the user can change or clear it. */
  initialDataSource?: string;
}

export const DatasetsTable: FunctionComponent<DatasetsTableProps> = ({
  items,
  selectedItems,
  dataSourceNames,
  onSelectionChange,
  onDelete,
  onDeleteSelected,
  disabledDataSourceNames = EMPTY_DISABLED_DATA_SOURCE_NAMES,
  initialDataSource,
}) => {
  const {
    services: { discoverLocator },
  } = useKibana<DataFederationKibanaServices>();
  const { euiTheme } = useEuiTheme();
  const [closedDatasetNames, setClosedDatasetNames] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  // A dataset is also closed while its data source is.
  const isDataSourceClosed = useCallback(
    (item: DataSetListRow) => disabledDataSourceNames.has(item.data_source),
    [disabledDataSourceNames]
  );
  const isDatasetOpen = useCallback(
    (item: DataSetListRow) => !closedDatasetNames.has(item.name) && !isDataSourceClosed(item),
    [closedDatasetNames, isDataSourceClosed]
  );
  const setDatasetsOpen = useCallback((names: readonly string[], isOpen: boolean) => {
    setClosedDatasetNames((current) => {
      const next = new Set(current);
      names.forEach((name) => (isOpen ? next.delete(name) : next.add(name)));
      return next;
    });
  }, []);
  const disabledRowCss = useMemo(() => getDisabledTableRowCss(euiTheme), [euiTheme]);
  const isStateFiltered = useRef(false);
  // Rows can leave the filtered view when toggled, so drop the now hidden selection.
  const setSelectedDatasetsOpen = (isOpen: boolean) => {
    setDatasetsOpen(
      selectedItems.map(({ name }) => name),
      isOpen
    );
    if (isStateFiltered.current) {
      onSelectionChange([]);
    }
  };

  // Recomputed whenever a dataset or its data source is opened or closed.
  const toTableRow = useCallback(
    (item: DataSetListRow): DatasetTableRow => ({
      ...item,
      state: isDatasetOpen(item) ? 'open' : 'closed',
    }),
    [isDatasetOpen]
  );
  const tableItems = useMemo(() => items.map(toTableRow), [items, toTableRow]);
  const tableSelectedItems = useMemo(
    () => selectedItems.map(toTableRow),
    [selectedItems, toTableRow]
  );

  const defaultQuery = useMemo(
    () =>
      initialDataSource
        ? Query.MATCH_ALL.addOrFieldValue(DATA_SOURCE_FIELD, initialDataSource, true, 'exact')
        : undefined,
    [initialDataSource]
  );

  const history = useHistory();
  const createDatasetNav = reactRouterNavigate(history, CREATE_DATASET_PATH);

  const columns = useMemo<Array<EuiBasicTableColumn<DatasetTableRow>>>(
    () => [
      {
        field: 'name',
        name: mainTranslations.columns.dataSets.name,
        sortable: true,
        width: '16%',
        'data-test-subj': 'dataSetsSetsColName',
      },
      {
        field: 'data_source',
        name: mainTranslations.columns.dataSets.dataSourceId,
        sortable: true,
        width: '12%',
        'data-test-subj': 'dataSetsSetsColDataSourceId',
      },
      {
        field: 'type',
        name: mainTranslations.columns.dataSets.dataSourceType,
        render: (type: DataSetListRow['type']) =>
          type
            ? getDataSourceTypeVerbose(type)
            : mainTranslations.columns.dataSets.dataSourceTypeMissing,
        sortable: true,
        width: '12%',
        'data-test-subj': 'dataSetsSetsColDataSourceType',
      },
      {
        field: 'resource',
        name: mainTranslations.columns.dataSets.resource,
        sortable: true,
        width: '20%',
        'data-test-subj': 'dataSetsSetsColResource',
      },
      {
        field: 'description',
        name: mainTranslations.columns.dataSets.description,
        render: (description: DataSetListRow['description']) => (
          <EuiTextBlockTruncate lines={2} title={description}>
            {description}
          </EuiTextBlockTruncate>
        ),
        sortable: true,
        width: '30%',
        'data-test-subj': 'dataSetsSetsColDescription',
      },
      {
        name: mainTranslations.columns.dataSets.state,
        width: '8%',
        sortable: (item: DataSetListRow) => (isDatasetOpen(item) ? 0 : 1),
        render: (item: DataSetListRow) =>
          isDatasetOpen(item)
            ? mainTranslations.columns.dataSets.stateOpen
            : mainTranslations.columns.dataSets.stateClosed,
        'data-test-subj': 'dataSetsSetsColState',
      },
      {
        name: mainTranslations.columns.dataSets.actions,
        // Fixed width so the Discover and menu buttons always sit side by side.
        width: '96px',
        actions: [
          {
            render: (item: DataSetListRow, enabled: boolean) => (
              <DatasetRowActions
                disabled={!enabled}
                isOpen={isDatasetOpen(item)}
                openDisabledReason={
                  isDataSourceClosed(item)
                    ? mainTranslations.columns.dataSets.openDisabledBecauseDataSourceClosed
                    : undefined
                }
                onToggleOpen={() => setDatasetsOpen([item.name], !isDatasetOpen(item))}
                onOpenInDiscover={
                  discoverLocator
                    ? () =>
                        discoverLocator.navigateSync({
                          query: { esql: getDatasetEsqlQuery(item.name) },
                        })
                    : undefined
                }
                onEdit={() => history.push(getEditDatasetPath(item.name))}
                onClone={() => history.push(getCloneDatasetPath(item.name))}
                onDelete={() => onDelete(item)}
              />
            ),
          },
        ],
      },
    ],
    [discoverLocator, history, onDelete, isDatasetOpen, isDataSourceClosed, setDatasetsOpen]
  );

  return (
    <EuiInMemoryTable<DatasetTableRow>
      items={tableItems}
      itemId="name"
      columns={columns}
      css={disabledRowCss}
      rowProps={(item) =>
        isDatasetOpen(item) ? undefined : { className: DISABLED_TABLE_ROW_CLASS }
      }
      search={{
        defaultQuery,
        onChange: ({ query }) => {
          isStateFiltered.current = Boolean(query?.hasSimpleFieldClause(STATE_FIELD));
          onSelectionChange([]);
          return true;
        },
        box: {
          incremental: true,
          placeholder: mainTranslations.columns.dataSets.searchPlaceholder,
          'data-test-subj': 'dataSetsSetsSearch',
          schema: {
            fields: {
              name: { type: 'string' },
              data_source: { type: 'string' },
              type: { type: 'string' },
              resource: { type: 'string' },
              description: { type: 'string' },
            },
          },
        },
        filters: [
          {
            type: 'field_value_selection',
            field: DATA_SOURCE_FIELD,
            name: mainTranslations.filters.allDataSources,
            multiSelect: 'or',
            operator: 'exact',
            options: dataSourceNames.map((name) => ({ value: name })),
          },
          { type: 'custom_component', component: StateFilter },
        ],
        toolsLeft:
          selectedItems.length > 0 ? (
            <BulkManageButton
              labels={{
                manage: mainTranslations.bulkActions.dataSets.manage(selectedItems.length),
                open: mainTranslations.bulkActions.dataSets.open(selectedItems.length),
                close: mainTranslations.bulkActions.dataSets.close(selectedItems.length),
                delete: mainTranslations.bulkActions.dataSets.delete(selectedItems.length),
              }}
              canOpen={selectedItems.some(
                (item) => !isDatasetOpen(item) && !isDataSourceClosed(item)
              )}
              // With a mixed selection only offer to open, so the menu never shows both.
              canClose={selectedItems.every(isDatasetOpen)}
              canDelete
              onOpen={() => setSelectedDatasetsOpen(true)}
              onClose={() => setSelectedDatasetsOpen(false)}
              onDelete={() => onDeleteSelected(selectedItems)}
              data-test-subj="dataSetsSetsManageButton"
            />
          ) : undefined,
        toolsRight: (
          <EuiButton
            fill
            color="primary"
            data-test-subj="dataSetsSetsCreateButton"
            data-telemetry-id="dataFederation-datasets-createButton"
            {...createDatasetNav}
          >
            {mainTranslations.columns.dataSets.addButtonLabel}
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
      data-test-subj="dataSetsSetsTable"
      tableCaption={mainTranslations.columns.dataSets.caption}
      noItemsMessage={mainTranslations.columns.dataSets.noItems}
      tableLayout="auto"
      responsiveBreakpoint={false}
    />
  );
};
