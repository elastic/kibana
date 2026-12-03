/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useState, useMemo, useCallback, useRef } from 'react';
import { i18n } from '@kbn/i18n';
import type { EuiContextMenuPanelDescriptor } from '@elastic/eui';
import { EuiIcon, EuiPopover, EuiContextMenu } from '@elastic/eui';
import { useLegendAction } from '@elastic/charts';
import { FILTER_CELL_ACTION_TYPE } from '@kbn/cell-actions/constants';
import type { CellValueAction } from '../types';

const hasFilterCellAction = (actions: CellValueAction[]) =>
  actions.some(({ type }) => type === FILTER_CELL_ACTION_TYPE);

export type LegendCellValueActions = Array<
  Omit<CellValueAction, 'execute'> & { execute: () => void; disabled?: boolean }
>;

export const LegendActionPopover: React.FunctionComponent<{
  /** Determines the panels label. */
  label: string;
  /** Callback on filter value. */
  onFilter: (param?: { negate?: boolean }) => void;
  /** Compatible actions to be added to the popover actions. */
  legendCellValueActions?: LegendCellValueActions;
  /** When true, the built-in Filter for / Filter out items are not shown. */
  hideFilterActions?: boolean;
}> = ({ label, onFilter, legendCellValueActions = [], hideFilterActions = false }) => {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [ref, onClose] = useLegendAction<HTMLDivElement>();
  // `useLegendAction` returns a new `onClose` each render; keep the latest so `closePopover` stays stable
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // `onClose` refocuses `ref`, which by then points to the plain trigger button rendered while closed
  const closePopover = useCallback(() => {
    setPopoverOpen(false);
    onCloseRef.current();
  }, []);

  const panels: EuiContextMenuPanelDescriptor[] = useMemo(() => {
    const defaultFilterActions: LegendCellValueActions = [
      {
        id: 'filterIn',
        displayName: i18n.translate('expressionXY.legend.filterForValueButtonAriaLabel', {
          defaultMessage: 'Filter for',
        }),
        iconType: 'plusCircle',
        execute: () => onFilter(),
      },
      {
        id: 'filterOut',
        displayName: i18n.translate('expressionXY.legend.filterOutValueButtonAriaLabel', {
          defaultMessage: 'Filter out',
        }),
        iconType: 'minusCircle',
        execute: () => onFilter({ negate: true }),
      },
    ];

    const toMenuItem = (action: LegendCellValueActions[number]) => ({
      name: action.displayName,
      'data-test-subj': `legend-${label}-${action.id}`,
      icon: <EuiIcon type={action.iconType} size="m" aria-hidden={true} />,
      disabled: action.disabled ?? false,
      onClick: () => {
        action.execute();
        closePopover();
      },
    });

    const filterPanelItems = (
      !hideFilterActions && !hasFilterCellAction(legendCellValueActions) ? defaultFilterActions : []
    ).map(toMenuItem);

    const cellValuePanelItems = legendCellValueActions.map(toMenuItem);

    return [
      {
        id: 'main',
        title: label,
        items: [...filterPanelItems, ...cellValuePanelItems],
      },
    ];
  }, [label, legendCellValueActions, onFilter, hideFilterActions, closePopover]);

  if (!panels[0]?.items?.length) {
    return null;
  }

  const Button = (
    <div
      tabIndex={0}
      ref={ref}
      role="button"
      aria-pressed="false"
      css={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        height: '100%',
        marginLeft: 4,
        marginRight: 4,
      }}
      data-test-subj={`legend-${label}`}
      onKeyDown={() => setPopoverOpen(!popoverOpen)}
      onClick={() => setPopoverOpen(!popoverOpen)}
      aria-label={i18n.translate('expressionXY.legend.legendActionsAria', {
        defaultMessage: 'Legend actions',
      })}
    >
      <EuiIcon size="s" type="boxesVertical" aria-hidden={true} />
    </div>
  );

  // A legend can have thousands of items, so only mount the popover while it is open
  if (!popoverOpen) {
    return Button;
  }

  return (
    <EuiPopover
      aria-label={i18n.translate('expressionXY.legend.filterOptionsLegend', {
        defaultMessage: '{legendDataLabel}, filter options',
        values: { legendDataLabel: label },
      })}
      button={Button}
      isOpen={popoverOpen}
      closePopover={closePopover}
      panelPaddingSize="none"
      anchorPosition="upLeft"
      title={i18n.translate('expressionXY.legend.filterOptionsLegend', {
        defaultMessage: '{legendDataLabel}, filter options',
        values: { legendDataLabel: label },
      })}
    >
      <EuiContextMenu initialPanelId="main" panels={panels} />
    </EuiPopover>
  );
};
