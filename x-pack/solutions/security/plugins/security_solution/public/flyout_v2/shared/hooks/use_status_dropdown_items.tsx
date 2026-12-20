/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import type { EuiContextMenuPanelItemDescriptor } from '@elastic/eui';
import { EuiBadge, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';

export type StatusBadgeColor = 'primary' | 'warning' | 'default';

export interface StatusDropdownOption {
  /** Workflow status this option stands for, e.g. `open`. */
  status: string;
  /** Keys of the action items that set this status. The first one found is used. */
  actionIds: readonly string[];
  label: string;
  color: StatusBadgeColor;
}

export const OPEN_STATUS_LABEL = i18n.translate(
  'xpack.securitySolution.flyout.shared.statusDropdown.openLabel',
  { defaultMessage: 'Open' }
);
export const ACKNOWLEDGED_STATUS_LABEL = i18n.translate(
  'xpack.securitySolution.flyout.shared.statusDropdown.acknowledgedLabel',
  { defaultMessage: 'Acknowledged' }
);
export const CLOSED_STATUS_LABEL = i18n.translate(
  'xpack.securitySolution.flyout.shared.statusDropdown.closedLabel',
  { defaultMessage: 'Closed' }
);

export interface UseStatusDropdownItemsParams {
  /** The statuses to list, in order. */
  options: readonly StatusDropdownOption[];
  /** Workflow status the document has now. */
  currentStatus: string;
  /** Action items that set a status. Their `name` is replaced by the status badge. */
  items: readonly EuiContextMenuPanelItemDescriptor[];
  /** Closes the popover, which is all clicking the current status does. */
  closePopover: () => void;
  /** Prefix of the test ids of the options: `${prefix}Option-<status>`, `${prefix}Current-<status>`. */
  testIdPrefix: string;
}

/**
 * Items of the status dropdown of a flyout header: every status as a badge, with a checkmark and a
 * highlighted row on the current one. Picking another status runs the action that sets it, so
 * permissions, telemetry and any extra step (such as a closing reason) stay the action's own.
 * Items that do not set a status are kept as they are, after the statuses. Without any action
 * items, there is nothing to pick and the list is empty.
 */
export const useStatusDropdownItems = ({
  options,
  currentStatus,
  items,
  closePopover,
  testIdPrefix,
}: UseStatusDropdownItemsParams): EuiContextMenuPanelItemDescriptor[] => {
  const { euiTheme } = useEuiTheme();
  const selectedBackground = euiTheme.colors.backgroundBaseInteractiveSelect;

  return useMemo(() => {
    if (items.length === 0) {
      return [];
    }

    const statusActionIds = new Set<string>(options.flatMap(({ actionIds }) => actionIds));
    const otherItems = items.filter(
      (item) => !(typeof item.key === 'string' && statusActionIds.has(item.key))
    );

    const statusItems = options.flatMap(({ status, actionIds, label, color }) => {
      const name = (
        <EuiBadge color={color} data-test-subj={`${testIdPrefix}Option-${status}`}>
          {label}
        </EuiBadge>
      );

      if (status === currentStatus) {
        return [
          {
            key: actionIds[0],
            name,
            icon: 'check',
            onClick: closePopover,
            'aria-current': true,
            css: css`
              background-color: ${selectedBackground};
            `,
            'data-test-subj': `${testIdPrefix}Current-${status}`,
          } as EuiContextMenuPanelItemDescriptor,
        ];
      }

      const item = items.find(
        (candidate) => typeof candidate.key === 'string' && actionIds.includes(candidate.key)
      );
      return item ? [{ ...item, name, icon: 'empty' } as EuiContextMenuPanelItemDescriptor] : [];
    });

    return [...statusItems, ...otherItems];
  }, [items, options, currentStatus, closePopover, testIdPrefix, selectedBackground]);
};
