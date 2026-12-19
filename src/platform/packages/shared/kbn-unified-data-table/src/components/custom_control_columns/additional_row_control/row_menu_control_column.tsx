/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { Fragment, useCallback, useMemo, useState } from 'react';
import type { EuiDataGridCellValueElementProps } from '@elastic/eui';
import {
  EuiButtonIcon,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiPopover,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type {
  DataTableRecord,
  RowControlColumn,
  RowControlProps,
  RowControlRowProps,
} from '@kbn/discover-utils';
import { useControlColumn } from '../../../hooks/use_control_column';

/**
 * Menu button under which all other additional row controls would be placed
 */
export const RowMenuControlCell = ({
  getAvailableControls,
  startIndex = 0,
  ...props
}: EuiDataGridCellValueElementProps & {
  getAvailableControls: (rowProps: RowControlRowProps) => RowControlColumn[];
  /** Index into the available controls list from which menu items start. */
  startIndex?: number;
}) => {
  const { record, rowIndex } = useControlColumn(props);
  // The menu closes when a different record moves into this row, so its actions never retarget.
  const [openRecord, setOpenRecord] = useState<DataTableRecord | undefined>();
  const isMoreActionsPopoverOpen = record !== undefined && openRecord === record;

  const buttonLabel = i18n.translate('unifiedDataTable.grid.additionalRowActions', {
    defaultMessage: 'Additional actions',
  });

  const getControlComponent: (id: string) => React.FC<RowControlProps> = useCallback(
    (id) =>
      ({ 'data-test-subj': dataTestSubj, color, disabled, label, iconType, onClick }) => {
        return (
          <EuiContextMenuItem
            data-test-subj={dataTestSubj ?? `unifiedDataTable_rowMenu_${id}`}
            disabled={disabled}
            icon={iconType}
            color={color}
            onClick={() => {
              if (record) {
                onClick?.({ record, rowIndex });
              }
              setOpenRecord(undefined);
            }}
          >
            {label}
          </EuiContextMenuItem>
        );
      },
    [record, rowIndex]
  );

  const popoverMenuItems = useMemo(() => {
    if (!record) return [];
    const rowProps = { record, rowIndex };
    const visibleColumns = getAvailableControls(rowProps).slice(startIndex);
    return visibleColumns.map((rowControlColumn) => {
      const Control = getControlComponent(rowControlColumn.id);
      return (
        <Fragment key={rowControlColumn.id}>{rowControlColumn.render(Control, rowProps)}</Fragment>
      );
    });
  }, [getAvailableControls, startIndex, getControlComponent, record, rowIndex]);

  if (!popoverMenuItems.length) return null;

  return (
    <EuiPopover
      id={`rowMenuActionsPopover_${props.rowIndex}`}
      className="unifiedDataTable__rowControl"
      aria-label={buttonLabel}
      button={
        <EuiToolTip content={buttonLabel} disableScreenReaderOutput>
          <EuiButtonIcon
            data-test-subj={`unifiedDataTable_additionalRowControl_${props.columnId}Menu`}
            iconSize="s"
            iconType="boxesVertical"
            color="text"
            aria-label={buttonLabel}
            onClick={() => {
              setOpenRecord(isMoreActionsPopoverOpen ? undefined : record);
            }}
          />
        </EuiToolTip>
      }
      isOpen={isMoreActionsPopoverOpen}
      closePopover={() => setOpenRecord(undefined)}
      panelPaddingSize="none"
      anchorPosition="downLeft"
    >
      <EuiContextMenuPanel items={popoverMenuItems} />
    </EuiPopover>
  );
};
