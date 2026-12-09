/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useState, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { zipObject, isEqual, isUndefined, omit, omitBy } from 'lodash';
import type {
  UnifiedDataTableRenderCustomToolbarProps,
  UnifiedDataTableRestorableState,
} from '@kbn/unified-data-table';
import {
  UnifiedDataTable,
  DataLoadingState,
  type SortOrder,
  renderCustomToolbar,
} from '@kbn/unified-data-table';
import { i18n } from '@kbn/i18n';
import { EuiFlexGroup, EuiFlexItem, EuiLink, EuiText, EuiIcon } from '@elastic/eui';
import { css } from '@emotion/react';
import { Storage } from '@kbn/kibana-utils-plugin/public';
import type { ESQLRow } from '@kbn/es-types';
import type { DatatableColumn } from '@kbn/expressions-plugin/common';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import type { AggregateQuery } from '@kbn/es-query';
import type { DataTableRecord } from '@kbn/discover-utils/types';
import { EsqlSource } from '@kbn/data-source';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { CoreStart } from '@kbn/core/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { FieldFormatsStart } from '@kbn/field-formats-plugin/public';
import type { UiActionsStart } from '@kbn/ui-actions-plugin/public';
import { RowViewer } from './row_viewer_lazy';
import type { ESQLDataGridState } from './types';

interface ESQLDataGridProps {
  core: CoreStart;
  data: DataPublicPluginStart;
  uiActions: UiActionsStart;
  fieldFormats: FieldFormatsStart;
  share?: SharePluginStart;
  rows: ESQLRow[];
  dataView: DataView;
  columns: DatatableColumn[];
  query: AggregateQuery;
  flyoutType?: 'overlay' | 'push';
  isTableView?: boolean;
  initialColumns?: DatatableColumn[];
  initialRowHeight?: number;
  controlColumnIds?: string[];
  isApproximate: boolean;
  showColumnTokens?: boolean;
  showColumnTokenTooltips?: boolean;
  additionalToolbarControls?: ReactNode;
  isPaginationEnabled?: boolean;
  isColumnActionsEnabled?: boolean;
  showDefaultToolbarControls?: boolean;
  fitColumnsToHeaders?: boolean;
  showOpenInDiscoverLink?: boolean;
  initialState?: ESQLDataGridState;
  onStateChange?: (state: ESQLDataGridState) => void;
}

const sortOrder: SortOrder[] = [];
const DEFAULT_INITIAL_ROW_HEIGHT = 5;
const DEFAULT_ROWS_PER_PAGE = 10;
const ROWS_PER_PAGE_OPTIONS = [10, 25];
// Rough header sizing: average bold character width, plus cell padding and the column token.
const HEADER_CHAR_WIDTH = 8;
const HEADER_EXTRA_WIDTH = 56;
const MIN_COLUMN_WIDTH = 100;

const getHeaderFitWidth = (columnName: string): number =>
  Math.max(MIN_COLUMN_WIDTH, columnName.length * HEADER_CHAR_WIDTH + HEADER_EXTRA_WIDTH);

const DataGrid: React.FC<ESQLDataGridProps> = (props) => {
  const [expandedDoc, setExpandedDoc] = useState<DataTableRecord | undefined>(undefined);
  const columnsIdentity = useMemo(
    () => (props.initialColumns || (props.isTableView ? props.columns : [])).map((c) => c.name),
    [props.initialColumns, props.isTableView, props.columns]
  );
  const [prevColumnsIdentity, setPrevColumnsIdentity] = useState(columnsIdentity);
  const [activeColumns, setActiveColumns] = useState<string[]>(() => {
    const availableColumns = new Set(props.columns.map(({ name }) => name));
    const restoredColumns = props.initialState?.columns?.filter((name) =>
      availableColumns.has(name)
    );
    return restoredColumns?.length ? restoredColumns : columnsIdentity;
  });
  if (!isEqual(columnsIdentity, prevColumnsIdentity)) {
    setPrevColumnsIdentity(columnsIdentity);
    setActiveColumns(columnsIdentity);
  }
  const [rowHeight, setRowHeight] = useState<number>(
    props.initialState?.rowHeight ?? props.initialRowHeight ?? DEFAULT_INITIAL_ROW_HEIGHT
  );
  const [rowsPerPage, setRowsPerPage] = useState(
    props.initialState?.rowsPerPage ?? DEFAULT_ROWS_PER_PAGE
  );
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>(
    props.initialState?.columnWidths ?? {}
  );

  const onSetColumns = useCallback((columns: string[]) => {
    setActiveColumns(columns);
  }, []);

  const onResize = useCallback(
    ({ columnId, width }: { columnId: string; width: number | undefined }) => {
      setColumnWidths((widths) =>
        width === undefined ? omit(widths, columnId) : { ...widths, [columnId]: width }
      );
    },
    []
  );

  const { fitColumnsToHeaders } = props;
  const settings = useMemo(() => {
    const fitWidths = fitColumnsToHeaders
      ? Object.fromEntries(activeColumns.map((name) => [name, getHeaderFitWidth(name)]))
      : {};
    return {
      columns: Object.fromEntries(
        Object.entries({ ...fitWidths, ...columnWidths }).map(([columnId, width]) => [
          columnId,
          { width },
        ])
      ),
    };
  }, [activeColumns, columnWidths, fitColumnsToHeaders]);

  const { onStateChange } = props;
  const latestStateRef = useRef<ESQLDataGridState>(props.initialState ?? {});
  const reportStateChange = useCallback(
    (changes: ESQLDataGridState) => {
      latestStateRef.current = { ...latestStateRef.current, ...changes };
      onStateChange?.(latestStateRef.current);
    },
    [onStateChange]
  );

  useEffect(() => {
    reportStateChange({ columns: activeColumns, columnWidths, rowHeight, rowsPerPage });
  }, [reportStateChange, activeColumns, columnWidths, rowHeight, rowsPerPage]);

  // Page and horizontal scroll position live in the table's restorable state; scroll is only
  // reported when the table unmounts.
  const [tableInitialState] = useState<Partial<UnifiedDataTableRestorableState>>(() =>
    omitBy(
      { pageIndex: props.initialState?.pageIndex, scrollLeft: props.initialState?.scrollLeft },
      isUndefined
    )
  );
  const onTableInitialStateChange = useCallback(
    ({ pageIndex, scrollLeft }: Partial<UnifiedDataTableRestorableState>) => {
      reportStateChange(omitBy({ pageIndex, scrollLeft }, isUndefined));
    },
    [reportStateChange]
  );

  const [esqlSource, setEsqlSource] = useState<EsqlSource>();
  useEffect(() => {
    let cancelled = false;
    EsqlSource.create({ query: props.query.esql }).then((source) => {
      if (!cancelled) {
        setEsqlSource(source);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [props.query.esql]);
  const dataSource = useMemo(
    () => esqlSource?.withColumns(props.columns),
    [esqlSource, props.columns]
  );

  const renderDocumentView = useCallback(
    (hit: DataTableRecord, displayedRows: DataTableRecord[], displayedColumns: string[]) => (
      <RowViewer
        dataView={props.dataView}
        notifications={props.core.notifications}
        chrome={props.core.chrome}
        hit={hit}
        hits={displayedRows}
        columns={displayedColumns}
        dataSource={dataSource}
        flyoutType={props.flyoutType ?? 'push'}
        onRemoveColumn={(column) => {
          setActiveColumns(activeColumns.filter((c) => c !== column));
        }}
        onAddColumn={(column) => {
          setActiveColumns([...activeColumns, column]);
        }}
        onClose={() => setExpandedDoc(undefined)}
        setExpandedDoc={setExpandedDoc}
      />
    ),
    [
      activeColumns,
      dataSource,
      props.core.notifications,
      props.core.chrome,
      props.dataView,
      props.flyoutType,
    ]
  );

  const rows: DataTableRecord[] = useMemo(() => {
    const columnNames = props.columns?.filter(({ isNull }) => !isNull).map(({ name }) => name);
    return props.rows
      .map((row) => zipObject(columnNames, row))
      .map((row, idx: number) => {
        return {
          id: String(idx),
          raw: row,
          flattened: row,
        } as unknown as DataTableRecord;
      });
  }, [props.columns, props.rows]);

  const services = useMemo(() => {
    const storage = new Storage(localStorage);

    return {
      data: props.data,
      theme: props.core.theme,
      uiSettings: props.core.uiSettings,
      toastNotifications: props.core.notifications.toasts,
      fieldFormats: props.fieldFormats,
      storage,
      uiActions: props.uiActions,
    };
  }, [
    props.core.notifications.toasts,
    props.core.theme,
    props.core.uiSettings,
    props.data,
    props.fieldFormats,
    props.uiActions,
  ]);

  const showDefaultToolbarControls = props.showDefaultToolbarControls ?? true;
  const showOpenInDiscoverLink = props.showOpenInDiscoverLink ?? true;
  const discoverLocator = useMemo(() => {
    if (!showOpenInDiscoverLink) {
      return undefined;
    }
    return props.share?.url.locators.get('DISCOVER_APP_LOCATOR');
  }, [props.share?.url.locators, showOpenInDiscoverLink]);

  const renderToolbar = useCallback(
    (customToolbarProps: UnifiedDataTableRenderCustomToolbarProps) => {
      const discoverLink = discoverLocator?.getRedirectUrl({
        dataViewSpec: props.dataView.toSpec(),
        timeRange: props.data.query.timefilter.timefilter.getTime(),
        query: props.query,
        columns: activeColumns,
        esqlApproximation: props.isApproximate,
      });
      return renderCustomToolbar({
        ...customToolbarProps,
        toolbarProps: {
          ...customToolbarProps.toolbarProps,
          hasRoomForGridControls: true,
        },
        gridProps: {
          inTableSearchButton: customToolbarProps.gridProps.inTableSearchButton,
          inTableSearchInput: customToolbarProps.gridProps.inTableSearchInput,
          additionalControls: (
            <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiLink
                  href={discoverLink}
                  target="_blank"
                  color="primary"
                  css={css`
                    display: flex;
                    align-items: center;
                  `}
                  external={false}
                >
                  <EuiIcon
                    type="discoverApp"
                    size="s"
                    color="primary"
                    aria-hidden={true}
                    css={css`
                      margin-right: 4px;
                    `}
                  />
                  <EuiText size="xs">
                    {i18n.translate('esqlDataGrid.openInDiscoverLabel', {
                      defaultMessage: 'Open in Discover',
                    })}
                  </EuiText>
                </EuiLink>
              </EuiFlexItem>
              {props.additionalToolbarControls && (
                <EuiFlexItem grow={false}>{props.additionalToolbarControls}</EuiFlexItem>
              )}
            </EuiFlexGroup>
          ),
        },
      });
    },
    [
      activeColumns,
      discoverLocator,
      props.data.query.timefilter.timefilter,
      props.dataView,
      props.query,
      props.isApproximate,
      props.additionalToolbarControls,
    ]
  );

  if (!dataSource) {
    return null;
  }

  return (
    <UnifiedDataTable
      columns={activeColumns}
      css={css`
        .unifiedDataTableToolbar {
          padding: 4px 0px;
        }
      `}
      rows={rows}
      dataSource={dataSource}
      services={services}
      enableInTableSearch={showDefaultToolbarControls}
      isSortEnabled={false}
      loadingState={DataLoadingState.loaded}
      dataView={props.dataView}
      sampleSizeState={rows.length}
      rowsPerPageState={rowsPerPage}
      rowsPerPageOptions={ROWS_PER_PAGE_OPTIONS}
      onSetColumns={onSetColumns}
      onUpdateRowsPerPage={setRowsPerPage}
      expandedDoc={expandedDoc}
      setExpandedDoc={setExpandedDoc}
      showTimeCol
      enableComparisonMode
      sort={sortOrder}
      ariaLabelledBy="esqlDataGrid"
      maxDocFieldsDisplayed={100}
      renderDocumentView={renderDocumentView}
      showFullScreenButton={false}
      configRowHeight={DEFAULT_INITIAL_ROW_HEIGHT}
      rowHeightState={rowHeight}
      onUpdateRowHeight={setRowHeight}
      settings={settings}
      onResize={onResize}
      initialState={tableInitialState}
      onInitialStateChange={onTableInitialStateChange}
      controlColumnIds={props.controlColumnIds}
      showColumnTokens={props.showColumnTokens}
      showColumnTokenTooltips={props.showColumnTokenTooltips}
      isPaginationEnabled={props.isPaginationEnabled}
      isColumnActionsEnabled={props.isColumnActionsEnabled}
      isColumnSelectorEnabled={showDefaultToolbarControls}
      showDisplaySelector={showDefaultToolbarControls}
      showKeyboardShortcuts={showDefaultToolbarControls}
      externalAdditionalRightControls={props.additionalToolbarControls}
      renderCustomToolbar={discoverLocator ? renderToolbar : undefined}
    />
  );
};

// eslint-disable-next-line import/no-default-export
export default DataGrid;
