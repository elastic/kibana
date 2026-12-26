/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MouseEvent, ReactElement, ReactNode } from 'react';
import React from 'react';
import type { EuiBasicTableColumn, EuiTableSelectionType, SearchFilterConfig } from '@elastic/eui';
import { EuiButton, EuiInMemoryTable } from '@elastic/eui';

import { mainTranslations } from './main_i18n';

/** Pagination shared by the data sources and datasets tables. */
const LIST_TABLE_PAGINATION = {
  pageSizeOptions: [5, 10, 20],
  initialPageSize: 10,
};

/** Toolbar button that asks to delete the selected rows of a list table. */
function DeleteSelectedButton<TItem>({
  selectedItems,
  onDeleteSelected,
  'data-test-subj': dataTestSubj,
  'data-telemetry-id': dataTelemetryId,
}: {
  selectedItems: TItem[];
  onDeleteSelected: (items: TItem[]) => void;
  'data-test-subj': string;
  'data-telemetry-id'?: string;
}) {
  return (
    <EuiButton
      color="danger"
      data-test-subj={dataTestSubj}
      data-telemetry-id={dataTelemetryId}
      iconType="trash"
      onClick={() => onDeleteSelected(selectedItems)}
    >
      {mainTranslations.actions.deleteButtonLabel}
    </EuiButton>
  );
}

/** Toolbar button that starts adding an item to a list table, as a link when given `href`. */
export function CreateButton({
  href,
  onClick,
  children,
  'data-test-subj': dataTestSubj,
  'data-telemetry-id': dataTelemetryId,
}: {
  href?: string;
  onClick: (event: MouseEvent) => void;
  children: ReactNode;
  'data-test-subj': string;
  'data-telemetry-id': string;
}) {
  return (
    <EuiButton
      fill
      color="primary"
      href={href}
      onClick={onClick}
      data-test-subj={dataTestSubj}
      data-telemetry-id={dataTelemetryId}
    >
      {children}
    </EuiButton>
  );
}

export interface ListTableProps<TItem extends { name: string }> {
  items: TItem[];
  columns: Array<EuiBasicTableColumn<TItem>>;
  search: {
    placeholder: string;
    'data-test-subj': string;
    /** String fields the search box can query by name, such as `type:s3`. */
    fields: ReadonlyArray<keyof TItem & string>;
    filters?: SearchFilterConfig[];
    /** Clears the selection whenever the search changes. */
    clearSelectionOnChange?: boolean;
  };
  selection: EuiTableSelectionType<TItem> & {
    selected: TItem[];
    onSelectionChange: (selected: TItem[]) => void;
  };
  deleteSelectedButton: {
    onDeleteSelected: (items: TItem[]) => void;
    'data-test-subj': string;
    'data-telemetry-id'?: string;
  };
  /** Toolbar content on the right, usually a {@link CreateButton}. */
  createButton: ReactElement;
  tableCaption: string;
  noItemsMessage: ReactNode;
  'data-test-subj': string;
}

/**
 * Searchable, sortable and paginated table of named items, with a button to delete the selected
 * rows and a create button in its toolbar.
 */
export function ListTable<TItem extends { name: string }>({
  items,
  columns,
  search: {
    placeholder,
    'data-test-subj': searchTestSubj,
    fields,
    filters,
    clearSelectionOnChange = false,
  },
  selection,
  deleteSelectedButton,
  createButton,
  tableCaption,
  noItemsMessage,
  'data-test-subj': dataTestSubj,
}: ListTableProps<TItem>) {
  const { selected, onSelectionChange } = selection;

  return (
    <EuiInMemoryTable<TItem>
      items={items}
      itemId="name"
      columns={columns}
      search={{
        ...(clearSelectionOnChange
          ? {
              onChange: () => {
                onSelectionChange([]);
                return true;
              },
            }
          : {}),
        box: {
          incremental: true,
          placeholder,
          'data-test-subj': searchTestSubj,
          schema: {
            fields: Object.fromEntries(fields.map((field) => [field, { type: 'string' }])),
          },
        },
        filters,
        toolsLeft:
          selected.length > 0 ? (
            <DeleteSelectedButton selectedItems={selected} {...deleteSelectedButton} />
          ) : undefined,
        toolsRight: createButton,
      }}
      rowHeader="name"
      selection={selection}
      sorting
      pagination={LIST_TABLE_PAGINATION}
      data-test-subj={dataTestSubj}
      tableCaption={tableCaption}
      noItemsMessage={noItemsMessage}
      tableLayout="auto"
      responsiveBreakpoint={false}
    />
  );
}
