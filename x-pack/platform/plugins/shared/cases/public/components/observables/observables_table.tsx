/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';

import type { Criteria, EuiBasicTableColumn, EuiTableSelectionType } from '@elastic/eui';

import {
  EuiBasicTable,
  EuiEmptyPrompt,
  EuiFilterGroup,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';

import { OBSERVABLE_TYPES_BUILTIN } from '../../../common/constants';
import type { ObservableSortField } from '../../../common/types/api';
import type { Observable, ObservableType } from '../../../common/types/domain';
import type { CaseUI } from '../../../common/ui';
import * as i18n from './translations';
import { AddObservable } from './add_observable';
import { ObservableActionsPopoverButton } from './observable_actions_popover_button';
import { useGetCaseConfiguration } from '../../containers/configure/use_get_case_configuration';
import { ObservablesUtilityBar } from './observables_utility_bar';
import { ObservablesPagination } from './observables_pagination';
import type { ObservablesList } from './use_observables_list';
import { useCanRunCaseWorkflow } from '../workflows/use_run_case_workflow';
import { useCasesContext } from '../cases_context/use_cases_context';
import { MultiSelectFilter } from '../all_cases/components/multi_select_filter';

const SORT_FIELDS: ReadonlySet<string> = new Set<ObservableSortField>([
  'createdAt',
  'value',
  'typeKey',
]);

const isSortField = (field: string): field is ObservableSortField => SORT_FIELDS.has(field);

const TYPE_FILTER_ID = 'observableType';

/** A custom type deleted from the case settings leaves its observables with an unknown key. */
const ObservableTypeLabel = ({
  typeKey,
  observableTypes,
}: {
  typeKey: string;
  observableTypes: ObservableType[];
}) => {
  const label = observableTypes.find(({ key }) => key === typeKey)?.label;

  return label != null ? (
    <>{label}</>
  ) : (
    <EuiText size="s" color="subdued" data-test-subj="cases-observables-table-deleted-type">
      {i18n.DELETED_OBSERVABLE_TYPE}
    </EuiText>
  );
};

ObservableTypeLabel.displayName = 'ObservableTypeLabel';

const getColumns = (
  caseData: CaseUI,
  observableTypes: ObservableType[],
  canRunWorkflow: boolean
): Array<EuiBasicTableColumn<Observable>> => [
  {
    name: i18n.OBSERVABLE_VALUE,
    field: 'value',
    sortable: true,
    'data-test-subj': 'cases-observables-table-value',
  },
  {
    name: i18n.OBSERVABLE_TYPE,
    field: 'typeKey',
    sortable: true,
    // With the table sized by content, widths are minimums: built-in type labels stay on one line.
    width: '100px',
    'data-test-subj': 'cases-observables-table-type',
    render: (typeKey: string) => (
      <ObservableTypeLabel typeKey={typeKey} observableTypes={observableTypes} />
    ),
  },
  {
    name: i18n.OBSERVABLE_DESCRIPTION,
    field: 'description',
    'data-test-subj': 'cases-observables-table-description',
  },
  {
    name: i18n.DATE_ADDED,
    field: 'createdAt',
    sortable: true,
    // Keeps the date and time on one line.
    width: '150px',
    'data-test-subj': 'cases-observables-table-date-added',
    dataType: 'date',
  },
  {
    name: i18n.OBSERVABLE_ACTIONS,
    field: 'actions',
    'data-test-subj': 'cases-observables-table-actions',
    width: '80px',
    actions: [
      {
        name: i18n.OBSERVABLE_ACTIONS,
        render: (observable: Observable) => {
          return (
            <ObservableActionsPopoverButton
              caseData={caseData}
              observable={observable}
              canRunWorkflow={canRunWorkflow}
            />
          );
        },
      },
    ],
  },
];

const EmptyObservablesTable = ({ caseData }: { caseData: CaseUI }) => (
  <EuiEmptyPrompt
    title={<h3>{i18n.NO_OBSERVABLES}</h3>}
    data-test-subj="cases-observables-table-empty"
    titleSize="xs"
    actions={<AddObservable caseData={caseData} />}
  />
);

EmptyObservablesTable.displayName = 'EmptyObservablesTable';

export interface ObservablesTableProps {
  caseData: CaseUI;
  /** A page of the case's observables and the controls that move it. */
  list: ObservablesList;
  onExtractObservablesChanged: (isOn: boolean) => void;
}

/**
 * The case's observables a page at a time from the server, which sorts, filters by type and
 * searches them. Observables of a deleted type are listed too, so they can be deleted.
 */
export const ObservablesTable = ({
  caseData,
  list,
  onExtractObservablesChanged,
}: ObservablesTableProps) => {
  const canRunWorkflow = useCanRunCaseWorkflow();
  const { permissions } = useCasesContext();
  const canSelectObservables = canRunWorkflow || permissions.update;

  const { observables, sort, setSort, selectedTypeKeys, setSelectedTypeKeys } = list;

  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());

  // Only the current page can be selected. Drop ids that leave it, so an observable that is no
  // longer shown does not stay a bulk target.
  useEffect(() => {
    setSelectedIds((previous) => {
      const displayedIds = new Set(observables.map(({ id }) => id));
      const next = new Set([...previous].filter((id) => displayedIds.has(id)));
      return next.size === previous.size ? previous : next;
    });
  }, [observables]);

  const selected = useMemo(
    () => observables.filter(({ id }) => selectedIds.has(id)),
    [observables, selectedIds]
  );

  const onSelectionChange = useCallback(
    (items: Observable[]) => setSelectedIds(new Set(items.map(({ id }) => id))),
    []
  );

  const onBulkActionSuccess = useCallback(() => setSelectedIds(new Set()), []);

  const selection: EuiTableSelectionType<Observable> | undefined = useMemo(
    () => (canSelectObservables ? { selected, onSelectionChange } : undefined),
    [canSelectObservables, onSelectionChange, selected]
  );

  const onTableChange = useCallback(
    ({ sort: nextSort }: Criteria<Observable>) => {
      if (nextSort != null && isSortField(nextSort.field)) {
        setSort({ field: nextSort.field, direction: nextSort.direction });
      }
    },
    [setSort]
  );

  const observablesTableRowProps = useCallback(
    (observable: Observable) => ({
      'data-test-subj': `cases-observables-table-row-${observable.id}`,
    }),
    []
  );

  const { data: currentConfiguration, isLoading: loadingCaseConfigure } = useGetCaseConfiguration();

  const observableTypes = useMemo(
    () => [...OBSERVABLE_TYPES_BUILTIN, ...currentConfiguration.observableTypes],
    [currentConfiguration.observableTypes]
  );
  const typeFilterOptions = useMemo(
    () => observableTypes.map(({ key, label }) => ({ key, label })),
    [observableTypes]
  );
  const onTypeFilterChange = useCallback(
    ({ selectedOptionKeys }: { selectedOptionKeys: string[] }) =>
      setSelectedTypeKeys(selectedOptionKeys),
    [setSelectedTypeKeys]
  );

  const columns = useMemo(
    () => getColumns(caseData, observableTypes, canRunWorkflow),
    [caseData, observableTypes, canRunWorkflow]
  );

  return loadingCaseConfigure || list.isLoading ? (
    <>
      <EuiSpacer size="l" />
      <EuiSkeletonText data-test-subj="cases-observables-table-loading" lines={10} />
    </>
  ) : (
    <>
      <ObservablesUtilityBar
        caseData={caseData}
        totalObservables={list.total}
        isLoading={loadingCaseConfigure}
        onExtractObservablesChanged={onExtractObservablesChanged}
        selectedObservables={selected}
        canRunWorkflow={canRunWorkflow}
        onBulkActionSuccess={onBulkActionSuccess}
        filters={
          <EuiFilterGroup compressed>
            <MultiSelectFilter
              id={TYPE_FILTER_ID}
              buttonLabel={i18n.FILTER_OBSERVABLES_BY_TYPE}
              options={typeFilterOptions}
              selectedOptionKeys={selectedTypeKeys}
              onChange={onTypeFilterChange}
              isLoading={loadingCaseConfigure}
            />
          </EuiFilterGroup>
        }
      />
      <EuiSpacer size="s" />
      <EuiBasicTable
        tableCaption={i18n.OBSERVABLES_TABLE}
        // Sizes the columns by their content: long values get room, short dates and types stay on one line.
        tableLayout="auto"
        items={observables}
        itemId="id"
        rowHeader="id"
        columns={columns}
        loading={list.isFetching}
        error={list.isError ? i18n.OBSERVABLES_LOAD_ERROR : undefined}
        sorting={{ sort }}
        onChange={onTableChange}
        data-test-subj="cases-observables-table"
        noItemsMessage={
          selectedTypeKeys.length > 0 ? (
            i18n.NO_MATCHING_OBSERVABLES
          ) : (
            <EmptyObservablesTable caseData={caseData} />
          )
        }
        rowProps={observablesTableRowProps}
        selection={selection}
      />
      {/* Kept on a later page that failed to load, so Previous still leads back. */}
      {(list.total > 0 || list.hasPreviousPage) && (
        <>
          <EuiSpacer size="s" />
          <ObservablesPagination
            pageIndex={list.pageIndex}
            pageSize={list.pageSize}
            total={list.total}
            pageItemCount={observables.length}
            hasPreviousPage={list.hasPreviousPage}
            hasNextPage={list.hasNextPage}
            isPreviousData={list.isPreviousData}
            goToPreviousPage={list.goToPreviousPage}
            goToNextPage={list.goToNextPage}
            setPageSize={list.setPageSize}
          />
        </>
      )}
    </>
  );
};

ObservablesTable.displayName = 'ObservablesTable';
