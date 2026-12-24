/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useCallback, useMemo, useState } from 'react';

import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { DataSetWithName, DataSource } from '../../common';
import { DatasetsTable, type DataSetListRow } from './datasets_table';
import { getFlyoutSaveErrorMessage } from '../get_flyout_save_error_message';
import { mainTranslations } from '../main_i18n';
import type { DataFederationKibanaServices } from '../types';
import { UI_COUNTER_EVENTS } from '../ui_counters';
import { useConfirmDelete } from '../use_confirm_delete';

export interface DatasetsTabContentProps {
  dataSources: DataSource[];
  dataSets: DataSetWithName[];
  loadDataSets: () => Promise<void>;
}

export const DatasetsTabContent: FunctionComponent<DatasetsTabContentProps> = ({
  dataSources,
  dataSets,
  loadDataSets,
}) => {
  const {
    services: { datasetsClient, toasts },
  } = useKibana<DataFederationKibanaServices>();

  const [selectedDataSets, setSelectedDataSets] = useState<DataSetListRow[]>([]);

  const dataSetItems: DataSetListRow[] = useMemo(() => {
    const sourceByName = new Map(dataSources.map((ds) => [ds.name, ds] as const));
    return dataSets.map((ds) => ({
      ...ds,
      type: sourceByName.get(ds.data_source)?.type,
    }));
  }, [dataSets, dataSources]);

  const dataSourceNames = useMemo(() => dataSources.map((ds) => ds.name).sort(), [dataSources]);

  const refreshDataSets = useCallback(async () => {
    try {
      await loadDataSets();
    } catch (e) {
      toasts.addDanger({
        title: mainTranslations.refreshDataSetsErrorTitle,
        text: getFlyoutSaveErrorMessage(e),
      });
    }
  }, [loadDataSets, toasts]);

  const onDeleted = useCallback(() => {
    setSelectedDataSets([]);
    void refreshDataSets();
  }, [refreshDataSets]);

  const deleteDataSets = useCallback(
    (names: readonly string[]) => datasetsClient.delete(names),
    [datasetsClient]
  );

  const { requestDeleteItem, requestDeleteItems, confirmDeleteModal } =
    useConfirmDelete<DataSetListRow>({
      deleteItems: deleteDataSets,
      uiCounterEvent: UI_COUNTER_EVENTS.datasetDelete,
      translations: mainTranslations.confirmDeleteDataSets,
      onDeleted,
    });

  return (
    <>
      <DatasetsTable
        items={dataSetItems}
        selectedItems={selectedDataSets}
        dataSourceNames={dataSourceNames}
        onSelectionChange={setSelectedDataSets}
        onDelete={requestDeleteItem}
        onDeleteSelected={requestDeleteItems}
      />
      {confirmDeleteModal}
    </>
  );
};
