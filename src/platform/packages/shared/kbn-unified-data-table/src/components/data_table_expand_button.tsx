/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useContext, useEffect, useRef, useState } from 'react';
import type { EuiDataGridCellValueElementProps } from '@elastic/eui';
import { EuiButtonIcon, EuiToolTip, type EuiToolTipRef } from '@elastic/eui';
import type { DataTableRecord } from '@kbn/discover-utils/types';
import { i18n } from '@kbn/i18n';
import { UnifiedDataTableContext } from '../table_context';
import { useControlColumn } from '../hooks/use_control_column';

/**
 * Button to expand a given row
 */
export const ExpandButton = (props: EuiDataGridCellValueElementProps) => {
  const { record } = useControlColumn(props);
  return <DocumentExpandButton record={record} />;
};

export const DocumentExpandButton = ({
  record,
  rowNumber,
}: {
  record?: DataTableRecord;
  rowNumber?: number;
}) => {
  const toolTipRef = useRef<EuiToolTipRef>(null);
  const [pressed, setPressed] = useState<boolean>(false);
  const { expanded, setExpanded } = useContext(UnifiedDataTableContext);

  const isCurrentRowExpanded = record === expanded;
  const buttonLabel = isCurrentRowExpanded
    ? i18n.translate('unifiedDataTable.grid.closeDocDetails', {
        defaultMessage: 'Close details',
      })
    : i18n.translate('unifiedDataTable.grid.viewDocDetails', {
        defaultMessage: 'View details',
      });

  const testSubj = record?.isAnchor
    ? 'docTableExpandToggleColumnAnchor'
    : 'docTableExpandToggleColumn';

  useEffect(() => {
    if (!isCurrentRowExpanded && pressed) {
      setPressed(false);
      setTimeout(() => {
        toolTipRef.current?.hideToolTip();
      }, 100);
    }
  }, [isCurrentRowExpanded, setPressed, pressed]);

  if (!setExpanded || !record) {
    return null;
  }

  return (
    <EuiToolTip
      content={buttonLabel}
      ref={toolTipRef}
      anchorClassName="unifiedDataTable__rowControl"
      disableScreenReaderOutput
    >
      <EuiButtonIcon
        size="xs"
        iconSize="s"
        aria-label={
          rowNumber === undefined
            ? buttonLabel
            : i18n.translate('unifiedDataTable.grid.documentDetailsForRow', {
                defaultMessage: '{action} for document {rowNumber}',
                values: { action: buttonLabel, rowNumber },
              })
        }
        data-test-subj={testSubj}
        onClick={() => {
          const nextHit = isCurrentRowExpanded ? undefined : record;
          toolTipRef.current?.hideToolTip();
          setPressed(Boolean(nextHit));
          setExpanded?.(nextHit);
        }}
        color={isCurrentRowExpanded ? 'primary' : 'text'}
        iconType={isCurrentRowExpanded ? 'minimize' : 'maximize'}
        isSelected={isCurrentRowExpanded}
      />
    </EuiToolTip>
  );
};
