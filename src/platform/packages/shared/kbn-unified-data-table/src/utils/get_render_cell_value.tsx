/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useEffect, useContext, memo, useRef } from 'react';
import classNames from 'classnames';
import { i18n } from '@kbn/i18n';
import type { DataView, DataViewField } from '@kbn/data-views-plugin/public';
import type { EuiDataGridCellValueElementProps, EuiDataGridSetCellProps } from '@elastic/eui';
import { EuiButtonIcon, EuiFlexGroup, EuiFlexItem, EuiToolTip } from '@elastic/eui';
import type { FieldFormatsStart } from '@kbn/field-formats-plugin/public';
import type { DataTableRecord, ShouldShowFieldInTableHandler } from '@kbn/discover-utils/types';
import { tryPrettyPrintJsonBlocks, MAX_RENDERED_FIELD_VALUE_LENGTH } from '@kbn/discover-utils';
import { formatFieldValueReact } from '@kbn/discover-utils/components';
import { css } from '@emotion/react';
import type { DataSource } from '@kbn/data-source';
import { getDataViewFieldFromDataSource } from '@kbn/discover-utils';
import { UnifiedDataTableContext } from '../table_context';
import type { CustomCellRenderer, JsonModeSettings, DocumentsDisplayMode } from '../types';
import { SourceDocument } from '../components/source_document';
import { SourceDocumentJsonMode } from '../components/source_document_json_mode';
import SourcePopoverContent from '../components/source_popover_content';
import { DataTablePopoverCellValue } from '../components/data_table_cell_value';

export const CELL_CLASS = 'unifiedDataTable__cellValue';

const IS_JEST_ENVIRONMENT = typeof jest !== 'undefined';

export const getRenderCellValueFn = ({
  dataView,
  rows,
  shouldShowFieldHandler,
  closePopover,
  fieldFormats,
  maxEntries,
  externalCustomRenderers,
  isCompressed = true,
  dataSource,
  documentsDisplayMode,
  jsonModeSettings,
  selectedColumns,
  isInteractive = true,
}: {
  dataView: DataView;
  rows: DataTableRecord[] | undefined;
  shouldShowFieldHandler: ShouldShowFieldInTableHandler;
  closePopover: () => void;
  fieldFormats: FieldFormatsStart;
  maxEntries: number;
  externalCustomRenderers?: CustomCellRenderer;
  isCompressed?: boolean;
  dataSource: DataSource | undefined;
  documentsDisplayMode: DocumentsDisplayMode;
  jsonModeSettings?: JsonModeSettings;
  selectedColumns?: string[];
  isInteractive?: boolean;
}) => {
  const UnifiedDataTableRenderCellValue = ({
    rowIndex,
    columnId,
    isDetails,
    setCellProps,
    colIndex,
    isExpandable,
    isExpanded,
  }: EuiDataGridCellValueElementProps) => {
    const row = rows ? rows[rowIndex] : undefined;
    const field = getDataViewFieldFromDataSource({ dataView, dataSource, fieldName: columnId });
    const ctx = useContext(UnifiedDataTableContext);
    const internalCellProps = useRef<EuiDataGridSetCellProps>({});
    const customCellProps = useRef<EuiDataGridSetCellProps>({});
    const CustomCellRenderer = externalCustomRenderers?.[columnId];

    const applyCellProps = useCallback(() => {
      setCellProps({
        ...internalCellProps.current,
        ...customCellProps.current,
        className: classNames(
          internalCellProps.current.className,
          customCellProps.current.className
        ),
        style: {
          ...internalCellProps.current.style,
          ...customCellProps.current.style,
        },
      });
    }, [setCellProps]);

    const setInternalCellProps = useCallback(
      (nextCellProps: EuiDataGridSetCellProps = {}) => {
        internalCellProps.current = nextCellProps;
        applyCellProps();
      },
      [applyCellProps]
    );

    const setCustomCellProps = useCallback(
      (nextCellProps: EuiDataGridSetCellProps = {}) => {
        customCellProps.current = nextCellProps;
        applyCellProps();
      },
      [applyCellProps]
    );

    useEffect(() => {
      if (CustomCellRenderer && row) {
        return () => setCustomCellProps({});
      }

      setCustomCellProps({});
    }, [CustomCellRenderer, columnId, row, setCustomCellProps]);

    useEffect(() => {
      if (row?.isAnchor) {
        setInternalCellProps({ className: 'unifiedDataTable__cell--highlight' });
      } else if (ctx.expanded && row && ctx.expanded.id === row.id) {
        setInternalCellProps({ className: 'unifiedDataTable__cell--expanded' });
      } else {
        setInternalCellProps({});
      }
      // re-apply styles if `columnId` changes, e.g. when reordering columns in the grid
    }, [ctx, row, setInternalCellProps, columnId]);

    if (typeof row === 'undefined') {
      return <span className={CELL_CLASS}>-</span>;
    }

    const isSourceColumn =
      field?.type === '_source' || (dataSource?.kind === 'esql' && columnId === '_source');

    if (isSourceColumn && documentsDisplayMode === 'json') {
      return (
        <SourceDocumentJsonMode
          row={row}
          dataView={dataView}
          dataSource={dataSource}
          shouldShowFieldHandler={shouldShowFieldHandler}
          fieldFormats={fieldFormats}
          jsonModeSettings={jsonModeSettings}
          selectedColumns={selectedColumns}
        />
      );
    }

    if (CustomCellRenderer) {
      const content = (
        <span className={CELL_CLASS}>
          <CustomCellRenderer
            rowIndex={rowIndex}
            columnId={columnId}
            isDetails={isDetails}
            setCellProps={setCustomCellProps}
            isExpandable={isExpandable}
            isExpanded={isExpanded}
            colIndex={colIndex}
            row={row}
            dataView={dataView}
            fieldFormats={fieldFormats}
            closePopover={closePopover}
            isCompressed={isCompressed}
            dataSource={dataSource}
          />
        </span>
      );

      return isDetails && isSourceColumn ? (
        <CellPopover closePopover={closePopover}>{content}</CellPopover>
      ) : (
        content
      );
    }

    /**
     * when using the fields api this code is used to show top level objects
     * this is used for legacy stuff like displaying products of our ecommerce dataset
     */
    const useTopLevelObjectColumns = Boolean(
      !field && row?.raw.fields && !(row.raw.fields as Record<string, unknown[]>)[columnId]
    );

    if (isDetails) {
      return renderPopoverContent({
        row,
        field,
        columnId,
        dataView,
        useTopLevelObjectColumns,
        fieldFormats,
        closePopover,
        dataSource,
        isInteractive,
      });
    }

    if (isSourceColumn || useTopLevelObjectColumns) {
      return (
        <SourceDocument
          useTopLevelObjectColumns={useTopLevelObjectColumns}
          row={row}
          dataView={dataView}
          columnId={columnId}
          fieldFormats={fieldFormats}
          shouldShowFieldHandler={shouldShowFieldHandler}
          maxEntries={maxEntries}
          isCompressed={isCompressed}
          dataSource={dataSource}
          isInteractive={isInteractive}
        />
      );
    }

    return (
      <span className={CELL_CLASS}>
        {formatFieldValueReact({
          value: row.flattened[columnId],
          hit: row.raw,
          fieldFormats,
          dataView,
          field,
          options: { isInteractive },
          maxDisplayLength: MAX_RENDERED_FIELD_VALUE_LENGTH,
        })}
      </span>
    );
  };

  // When memoizing renderCellValue, the following warning is logged in Jest tests:
  // Failed prop type: Invalid prop `renderCellValue` supplied to `EuiDataGridCellContent`, expected one of type [function].
  // This is due to incorrect prop type validation that EUI generates for testing components in Jest,
  // but is not an actual issue encountered outside of tests
  return IS_JEST_ENVIRONMENT
    ? UnifiedDataTableRenderCellValue
    : memo(UnifiedDataTableRenderCellValue);
};

/**
 * Helper function for the cell popover
 */
function renderPopoverContent({
  row,
  field,
  columnId,
  dataView,
  useTopLevelObjectColumns,
  fieldFormats,
  closePopover,
  dataSource,
  isInteractive = true,
}: {
  row: DataTableRecord;
  field: DataViewField | undefined;
  columnId: string;
  dataView: DataView;
  useTopLevelObjectColumns: boolean;
  fieldFormats: FieldFormatsStart;
  closePopover: () => void;
  dataSource: DataSource | undefined;
  isInteractive?: boolean;
}) {
  if (
    useTopLevelObjectColumns ||
    field?.type === '_source' ||
    (dataSource?.kind === 'esql' && columnId === '_source')
  ) {
    return (
      <SourcePopoverContent
        row={row}
        columnId={columnId}
        useTopLevelObjectColumns={useTopLevelObjectColumns}
        closeButton={<PopoverCloseButton closePopover={closePopover} />}
      />
    );
  }

  const value = row.flattened[columnId];

  const formattedValue =
    field?.type === 'string' && typeof value === 'string'
      ? (tryPrettyPrintJsonBlocks(value) ?? value)
      : value;

  return (
    <CellPopover closePopover={closePopover}>
      <DataTablePopoverCellValue>
        <div
          data-test-subj="dataTableExpandCellActionPopoverValue"
          css={css`
            white-space: pre-wrap;
            max-height: 350px;
            overflow: auto;
          `}
          tabIndex={0}
        >
          {formatFieldValueReact({
            value: formattedValue,
            hit: row.raw,
            fieldFormats,
            dataView,
            field,
            options: { isInteractive },
          })}
        </div>
      </DataTablePopoverCellValue>
    </CellPopover>
  );
}

function PopoverCloseButton({ closePopover }: { closePopover: () => void }) {
  const label = i18n.translate('unifiedDataTable.grid.closePopover', {
    defaultMessage: 'Close popover',
  });

  return (
    <EuiToolTip content={label} disableScreenReaderOutput>
      <EuiButtonIcon
        aria-label={label}
        data-test-subj="docTableClosePopover"
        iconSize="s"
        iconType="cross"
        size="xs"
        onClick={closePopover}
      />
    </EuiToolTip>
  );
}

function CellPopover({
  children,
  closePopover,
}: React.PropsWithChildren<{ closePopover: () => void }>) {
  return (
    <EuiFlexGroup
      gutterSize="none"
      direction="row"
      responsive={false}
      data-test-subj="dataTableExpandCellActionPopover"
      css={{ position: 'relative' }}
    >
      <EuiFlexItem
        css={{
          minWidth: 0,
          // Opted-in content reserves room for the adjacent close button in its first row.
          '&:has([data-details-layout="overlay"]) + *': {
            position: 'absolute',
            insetBlockStart: 0,
            insetInlineEnd: 0,
          },
        }}
      >
        {children}
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <PopoverCloseButton closePopover={closePopover} />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}
