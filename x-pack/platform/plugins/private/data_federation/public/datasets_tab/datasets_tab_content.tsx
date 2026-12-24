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
import { ConfirmDeleteModal } from '../confirm_delete_modal';
import { DatasetsTable, type DataSetListRow } from './datasets_table';
import { getFlyoutSaveErrorMessage } from '../get_flyout_save_error_message';
import { mainTranslations } from '../main_i18n';
import type { DataFederationKibanaServices } from '../types';
import { UI_COUNTER_EVENTS } from '../ui_counters';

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
    services: { datasetsClient, toasts, reportUiCounter },
  } = useKibana<DataFederationKibanaServices>();

  const [selectedDataSets, setSelectedDataSets] = useState<DataSetListRow[]>([]);
  const [pendingDeleteDataSets, setPendingDeleteDataSets] = useState<
    readonly DataSetListRow[] | null
  >(null);
  const [isDeletingDataSets, setIsDeletingDataSets] = useState(false);
  const [deleteDataSetsError, setDeleteDataSetsError] = useState<string | null>(null);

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

  const handleDeleteDataSets = useCallback((nextItems: readonly DataSetListRow[]) => {
    setPendingDeleteDataSets(nextItems);
    setDeleteDataSetsError(null);
  }, []);

  const handleDeleteDataSet = useCallback(
    (item: DataSetListRow) => handleDeleteDataSets([item]),
    [handleDeleteDataSets]
  );

  const cancelDeleteDataSets = useCallback(() => {
    if (isDeletingDataSets) {
      return;
    }
    setPendingDeleteDataSets(null);
    setDeleteDataSetsError(null);
  }, [isDeletingDataSets]);

  const confirmDeleteDataSets = useCallback(async () => {
    if (!pendingDeleteDataSets || pendingDeleteDataSets.length === 0) {
      return;
    }

    setIsDeletingDataSets(true);
    setDeleteDataSetsError(null);
    try {
      await datasetsClient.delete(pendingDeleteDataSets.map((item) => item.name));
      reportUiCounter?.(UI_COUNTER_EVENTS.datasetDelete, pendingDeleteDataSets.length);
      setSelectedDataSets([]);
      setPendingDeleteDataSets(null);
      void refreshDataSets();
    } catch (e) {
      const message = getFlyoutSaveErrorMessage(e);
      setDeleteDataSetsError(message);
      toasts.addDanger({
        title: mainTranslations.confirmDeleteDataSets.errorTitle,
        text: message,
      });
    } finally {
      setIsDeletingDataSets(false);
    }
  }, [datasetsClient, pendingDeleteDataSets, refreshDataSets, reportUiCounter, toasts]);

  return (
    <>
      <DatasetsTable
        items={dataSetItems}
        selectedItems={selectedDataSets}
        dataSourceNames={dataSourceNames}
        onSelectionChange={setSelectedDataSets}
        onDelete={handleDeleteDataSet}
        onDeleteSelected={handleDeleteDataSets}
      />
      {pendingDeleteDataSets ? (
        <ConfirmDeleteModal
          names={pendingDeleteDataSets.map((ds) => ds.name)}
          translations={mainTranslations.confirmDeleteDataSets}
          isDeleting={isDeletingDataSets}
          error={deleteDataSetsError}
          onConfirm={() => void confirmDeleteDataSets()}
          onCancel={cancelDeleteDataSets}
        />
      ) : null}
    </>
  );
};
