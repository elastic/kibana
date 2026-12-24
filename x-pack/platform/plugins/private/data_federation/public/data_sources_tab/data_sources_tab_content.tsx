/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';

import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { DataSetWithName, DataSourceWithSecrets, DataSource } from '../../common';
import { CreateDataSourceFlyout } from '../create_data_source_flyout';
import { dataSourceFromListItem } from '../create_data_source_flyout/data_source_flyout_initial_values';
import { DataSourcesTable } from './data_sources_table';
import { getFlyoutSaveErrorMessage } from '../get_flyout_save_error_message';
import { mainTranslations } from '../main_i18n';
import type { DataFederationKibanaServices } from '../types';
import { getDatasourceCreateEvents, UI_COUNTER_EVENTS } from '../ui_counters';
import { useConfirmDelete } from '../use_confirm_delete';

type DataSourceFlyoutState =
  | { mode: 'closed' }
  | { mode: 'create' }
  | { mode: 'edit'; dataSource: DataSourceWithSecrets };

export interface DataSourcesTabContentProps {
  dataSources: DataSource[];
  dataSets: DataSetWithName[];
  loadDataSources: () => Promise<void>;
}

export const DataSourcesTabContent: FunctionComponent<DataSourcesTabContentProps> = ({
  dataSources,
  dataSets,
  loadDataSources,
}) => {
  const [flyout, setFlyout] = useState<DataSourceFlyoutState>({ mode: 'closed' });
  const {
    services: { dataSourcesClient, toasts, reportUiCounter },
  } = useKibana<DataFederationKibanaServices>();
  const [selectedDataSources, setSelectedDataSources] = useState<DataSource[]>([]);

  const existingDataSourceNames = useMemo(() => dataSources.map((ds) => ds.name), [dataSources]);

  const refreshDataSources = useCallback(async () => {
    try {
      await loadDataSources();
    } catch (e) {
      toasts.addDanger({
        title: mainTranslations.refreshDataSourcesErrorTitle,
        text: getFlyoutSaveErrorMessage(e),
      });
    }
  }, [loadDataSources, toasts]);

  const dataSetsCountByDataSource = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ds of dataSets) {
      counts.set(ds.data_source, (counts.get(ds.data_source) ?? 0) + 1);
    }
    return counts;
  }, [dataSets]);

  useEffect(() => {
    const filteredSelection = selectedDataSources.filter(
      (item) => (dataSetsCountByDataSource.get(item.name) ?? 0) === 0
    );
    if (filteredSelection.length === selectedDataSources.length) {
      return;
    }
    setSelectedDataSources(filteredSelection);
  }, [dataSetsCountByDataSource, selectedDataSources]);

  const onClose = useCallback(
    (result?: { savedChanges?: boolean }) => {
      setFlyout({ mode: 'closed' });
      if (result?.savedChanges) {
        void refreshDataSources();
      }
    },
    [refreshDataSources]
  );

  const onDeleted = useCallback(() => {
    setSelectedDataSources([]);
    void refreshDataSources();
  }, [refreshDataSources]);

  const deleteDataSources = useCallback(
    (names: readonly string[]) => dataSourcesClient.delete(names),
    [dataSourcesClient]
  );

  const getBlockingError = useCallback(
    (items: readonly DataSource[]) =>
      items.some((ds) => (dataSetsCountByDataSource.get(ds.name) ?? 0) > 0)
        ? mainTranslations.confirmDeleteDataSources.hasRelatedDataSetsError
        : undefined,
    [dataSetsCountByDataSource]
  );

  const { requestDeleteItem, requestDeleteItems, confirmDeleteModal } =
    useConfirmDelete<DataSource>({
      deleteItems: deleteDataSources,
      uiCounterEvent: UI_COUNTER_EVENTS.datasourceDelete,
      translations: mainTranslations.confirmDeleteDataSources,
      onDeleted,
      getBlockingError,
    });

  const onSave = useCallback(
    async (dataSource: DataSourceWithSecrets): Promise<string | null> => {
      try {
        if (flyout.mode === 'edit') {
          await dataSourcesClient.update(dataSource);
          reportUiCounter?.(UI_COUNTER_EVENTS.datasourceUpdate);
        } else {
          await dataSourcesClient.add(dataSource);
          reportUiCounter?.(getDatasourceCreateEvents(dataSource.type));
        }

        onClose({ savedChanges: true });
        return null;
      } catch (e) {
        return getFlyoutSaveErrorMessage(e);
      }
    },
    [dataSourcesClient, flyout.mode, onClose, reportUiCounter]
  );

  return (
    <>
      <DataSourcesTable
        dataSources={dataSources}
        selectedDataSources={selectedDataSources}
        onSelectionChange={setSelectedDataSources}
        dataSetsCountByDataSource={dataSetsCountByDataSource}
        onCreate={() => setFlyout({ mode: 'create' })}
        onEdit={(item: DataSource) =>
          setFlyout({
            mode: 'edit',
            dataSource: dataSourceFromListItem(item),
          })
        }
        onDelete={requestDeleteItem}
        onDeleteSelected={requestDeleteItems}
      />
      {flyout.mode !== 'closed' ? (
        <CreateDataSourceFlyout
          initialDataSource={flyout.mode === 'edit' ? flyout.dataSource : undefined}
          existingDataSourceNames={existingDataSourceNames}
          onClose={onClose}
          onSave={onSave}
        />
      ) : null}
      {confirmDeleteModal}
    </>
  );
};
