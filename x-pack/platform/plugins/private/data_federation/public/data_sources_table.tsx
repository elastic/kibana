/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useMemo } from 'react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { EuiButton, EuiInMemoryTable, EuiLink, EuiTextBlockTruncate } from '@elastic/eui';
import { useKibana } from '@kbn/kibana-react-plugin/public';

import { ALL_DATA_SOURCE_TYPES, type DataSource, type ResourceStateAction } from '../common';
import { BulkActionsMenu, isClosed } from './bulk_actions_menu';
import { DataSourceRowActions } from './data_source_row_actions';
import { getDataSourceTypeVerbose } from './get_data_source_type_label';
import { HealthCell } from './health_cell';
import { mainTranslations } from './main_i18n';
import type { DataFederationKibanaServices } from './types';

export interface DataSourcesTableProps {
  dataSources: DataSource[];
  selectedDataSources: DataSource[];
  dataSetsCountByDataSource: ReadonlyMap<string, number>;
  onSelectionChange: (next: DataSource[]) => void;
  onCreate: () => void;
  onEdit: (item: DataSource) => void;
  onDelete: (item: DataSource) => void;
  onDeleteSelected: (items: readonly DataSource[]) => void;
  isUpdatingState?: boolean;
  onSetState: (items: DataSource[], action: ResourceStateAction) => void;
}

export const DataSourcesTable: FunctionComponent<DataSourcesTableProps> = ({
  dataSources,
  selectedDataSources,
  dataSetsCountByDataSource,
  onSelectionChange,
  onCreate,
  onEdit,
  onDelete,
  onDeleteSelected,
  isUpdatingState = false,
  onSetState,
}) => {
  const {
    services: { docLinks },
  } = useKibana<DataFederationKibanaServices>();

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
  const columns = useMemo<Array<EuiBasicTableColumn<DataSource>>>(
    () => [
      {
        field: 'name',
        name: mainTranslations.columns.dataSources.name,
        sortable: true,
        width: '22%',
        'data-test-subj': 'dataSetsColName',
      },
      {
        name: mainTranslations.columns.health.name,
        width: '10%',
        render: (item: DataSource) => (
          <HealthCell name={item.name} itemType="data_source" disabled={isClosed(item)} />
        ),
        'data-test-subj': 'dataSetsColHealth',
      },
      {
        name: mainTranslations.columns.dataSources.dataSetsCount,
        width: '10%',
        render: (item: DataSource) => dataSetsCountByDataSource.get(item.name) ?? 0,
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
        name: mainTranslations.columns.dataSources.actions,
        width: '8%',
        actions: [
          {
            render: (item: DataSource) => (
              <DataSourceRowActions
                isSupportedType={ALL_DATA_SOURCE_TYPES.includes(item.type)}
                hasDataSets={(dataSetsCountByDataSource.get(item.name) ?? 0) > 0}
                isClosed={isClosed(item)}
                isUpdatingState={isUpdatingState}
                onEdit={() => onEdit(item)}
                onSetState={(action) => onSetState([item], action)}
                onDelete={() => onDelete(item)}
              />
            ),
          },
        ],
      },
    ],
    [dataSetsCountByDataSource, isUpdatingState, onDelete, onEdit, onSetState]
  );

  const anySelectedHasDataSets = selectedDataSources.some(
    ({ name }) => (dataSetsCountByDataSource.get(name) ?? 0) > 0
  );

  return (
    <>
      <EuiInMemoryTable<DataSource>
        items={dataSources}
        itemId="name"
        columns={columns}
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
          toolsLeft:
            selectedDataSources.length > 0 ? (
              <BulkActionsMenu
                selectedItems={selectedDataSources}
                translations={mainTranslations.dataSourceBulkActions}
                testSubjPrefix="dataSets"
                isLoading={isUpdatingState}
                deleteDisabledReason={
                  anySelectedHasDataSets
                    ? mainTranslations.columns.dataSources.deleteActionHasDataSetsDescription
                    : undefined
                }
                onSetState={onSetState}
                onDelete={onDeleteSelected}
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
          selected: selectedDataSources,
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
