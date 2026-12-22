/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useMemo, useState } from 'react';
import { CellActionsProvider } from '@kbn/cell-actions';
import { DataLoadingState, SOURCE_COLUMN, UnifiedDataTable } from '@kbn/unified-data-table';
import type { SortOrder } from '@kbn/discover-utils';
import { STEP_PREVIEW_ROWS } from '@kbn/esql-browser';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';
import { showTimeFieldColumn } from '../../../../utils/show_time_field_column';
import type { StepPreviewState } from '../../data_fetching/fetch_step_preview';
import { useCurrentDataView } from '../../state_management/redux';

const NO_SORT: SortOrder[] = [];

// More columns than this do not fit on a screen, so the summary column shows them.
const MAX_SEPARATE_COLUMNS = 50;

const getInitialColumns = ({
  dataSource,
  addedColumns,
}: NonNullable<StepPreviewState['result']>): string[] => {
  const names = dataSource?.kind === 'esql' ? dataSource.resultColumns.map(({ name }) => name) : [];
  if (names.length <= MAX_SEPARATE_COLUMNS) {
    return names;
  }
  // The columns the step adds are what the user looks for, and they would be lost in the summary.
  const visibleAddedColumns = addedColumns.filter((name) => names.includes(name));
  return visibleAddedColumns.length > 0 && visibleAddedColumns.length <= MAX_SEPARATE_COLUMNS
    ? [...visibleAddedColumns, SOURCE_COLUMN]
    : [];
};

interface StepPreviewGridProps {
  /** The query up to the step. */
  stepQuery: string;
  result: NonNullable<StepPreviewState['result']>;
  isLoading: boolean;
  ariaLabelledBy: string;
}

/** The rows of a step in a plain table. Its settings are its own, so the table of the tab keeps its. */
export const StepPreviewGrid = ({
  stepQuery,
  result,
  isLoading,
  ariaLabelledBy,
}: StepPreviewGridProps) => {
  const services = useDiscoverServices();
  const dataView = useCurrentDataView();
  const { records, dataSource } = result;
  const initialColumns = useMemo(() => getInitialColumns(result), [result]);
  // What the user changes only counts for this result, because the next one can have other columns.
  const [changed, setChanged] = useState<{ result: typeof result; columns: string[] }>();
  const columns = changed?.result === result ? changed.columns : initialColumns;
  const setColumns = useCallback(
    (nextColumns: string[]) => setChanged({ result, columns: nextColumns }),
    [result]
  );
  const rows = useMemo(() => records.slice(0, STEP_PREVIEW_ROWS), [records]);
  const showTimeCol = useMemo(
    () =>
      // With separate columns the time field is one of them already.
      (columns.length === 0 || columns.includes(SOURCE_COLUMN)) &&
      showTimeFieldColumn({ uiSettings: services.uiSettings, query: { esql: stepQuery } }),
    [columns, services.uiSettings, stepQuery]
  );

  return (
    <CellActionsProvider
      getTriggerCompatibleActions={services.uiActions.getTriggerCompatibleActions}
    >
      <UnifiedDataTable
        ariaLabelledBy={ariaLabelledBy}
        columns={columns}
        onSetColumns={setColumns}
        dataView={dataView}
        dataSource={dataSource}
        rows={rows}
        sampleSizeState={STEP_PREVIEW_ROWS}
        loadingState={isLoading ? DataLoadingState.loading : DataLoadingState.loaded}
        showTimeCol={showTimeCol}
        sort={NO_SORT}
        isSortEnabled={false}
        isPaginationEnabled={false}
        showFullScreenButton={false}
        showKeyboardShortcuts={false}
        enableInTableSearch
        services={services}
      />
    </CellActionsProvider>
  );
};
