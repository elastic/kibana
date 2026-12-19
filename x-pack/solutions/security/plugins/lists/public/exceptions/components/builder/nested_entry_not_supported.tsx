/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import { EuiFlexItem, EuiFormErrorText } from '@elastic/eui';
import type {
  BuilderEntry,
  ExceptionsBuilderExceptionItem,
} from '@kbn/securitysolution-list-utils';

import type { BuilderExceptionListItemProps } from './exception_item_renderer';
import { BuilderExceptionListItemComponent } from './exception_item_renderer';
import * as i18n from './translations';
import { useReportEntryError } from './use_report_entry_error';

/** What the nested editor needs from the builder, as it is for an item that applies to the source document fields. */
export type NestedEntryEditorProps = Omit<
  BuilderExceptionListItemProps,
  | 'andLogicIncluded'
  | 'exceptionItem'
  | 'exceptionItemIndex'
  | 'isDisabled'
  | 'isOnlyItem'
  | 'onChangeExceptionItem'
  | 'onDeleteExceptionItem'
>;

/** What the builder passes to render a nested entry of an item that applies to computed columns. */
export interface RenderNestedEntryArgs {
  entry: BuilderEntry;
  entryIndex: number;
  exceptionItem: ExceptionsBuilderExceptionItem;
  exceptionItemIndex: number;
  onDeleteExceptionItem: (item: ExceptionsBuilderExceptionItem, index: number) => void;
}

interface NestedEntryNotSupportedProps extends RenderNestedEntryArgs {
  editorProps: NestedEntryEditorProps;
}

/**
 * A nested entry of an item that applies to computed columns. The entry stays as the user typed it, so that a switch back to the source
 * document fields finds it as it was. The editor is disabled, and only its delete button works. The entry reports an error, which holds the
 * form until the user deletes it, because the exceptions API refuses a nested entry on computed columns.
 */
export const BuilderNestedEntryNotSupported = React.memo<NestedEntryNotSupportedProps>(
  ({
    editorProps,
    entry,
    entryIndex,
    exceptionItem,
    exceptionItemIndex,
    onDeleteExceptionItem,
  }) => {
    const { setErrorsExist } = editorProps;
    useReportEntryError({ entryId: entry.id, hasError: true, setErrorsExist });

    // The editor shows the entry alone, as an item with one entry
    const nestedOnlyItem = useMemo(
      (): ExceptionsBuilderExceptionItem => ({ ...exceptionItem, entries: [entry] }),
      [exceptionItem, entry]
    );
    const handleDelete = useCallback(
      (item: ExceptionsBuilderExceptionItem): void => {
        // The delete of the editor leaves no entry, or the nested entry without the deleted child
        onDeleteExceptionItem(
          {
            ...exceptionItem,
            entries: [
              ...exceptionItem.entries.slice(0, entryIndex),
              ...item.entries,
              ...exceptionItem.entries.slice(entryIndex + 1),
            ],
          },
          exceptionItemIndex
        );
      },
      [exceptionItem, entryIndex, exceptionItemIndex, onDeleteExceptionItem]
    );
    // The editor does not change the entry, because it is disabled
    const handleChange = useCallback((): void => {}, []);

    return (
      <>
        <BuilderExceptionListItemComponent
          {...editorProps}
          andLogicIncluded={false}
          exceptionItem={nestedOnlyItem}
          // Only the first row of the item has the labels above it, and the editor shows them for the item with index 0
          exceptionItemIndex={entryIndex === 0 ? exceptionItemIndex : exceptionItemIndex + 1}
          isDisabled
          isOnlyItem={false}
          onChangeExceptionItem={handleChange}
          onDeleteExceptionItem={handleDelete}
        />
        <EuiFlexItem grow={false}>
          <EuiFormErrorText data-test-subj="nestedEntryNotSupportedError">
            {i18n.NESTED_ENTRY_NOT_SUPPORTED_ON_COMPUTED_COLUMNS}
          </EuiFormErrorText>
        </EuiFlexItem>
      </>
    );
  }
);

BuilderNestedEntryNotSupported.displayName = 'BuilderNestedEntryNotSupported';
