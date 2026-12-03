/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactElement } from 'react';
import React, { useState } from 'react';
import { EuiButton, EuiContextMenuItem, EuiContextMenuPanel, EuiPopover } from '@elastic/eui';

import type { ResourceState, ResourceStateAction } from '../common';

interface StatefulItem {
  state?: ResourceState;
}

export interface BulkActionsMenuTranslations {
  manageButtonLabel: (count: number) => string;
  menuAriaLabel: string;
  panelTitle: (count: number) => string;
  open: (count: number) => string;
  close: (count: number) => string;
  delete: (count: number) => string;
}

export const isClosed = ({ state }: StatefulItem): boolean => state === 'closed';

export interface BulkActionsMenuProps<T extends StatefulItem> {
  selectedItems: readonly T[];
  translations: BulkActionsMenuTranslations;
  /** Prefix of the `data-test-subj` of the button and each menu item. */
  testSubjPrefix: string;
  isLoading?: boolean;
  /** When set, the delete item is disabled and shows this reason as a tooltip. */
  deleteDisabledReason?: string;
  onSetState: (items: T[], action: ResourceStateAction) => void;
  onDelete: (items: T[]) => void;
}

/** Button that opens the open, close, and delete actions available for the selected items. */
export const BulkActionsMenu = <T extends StatefulItem>({
  selectedItems,
  translations,
  testSubjPrefix,
  isLoading = false,
  deleteDisabledReason,
  onSetState,
  onDelete,
}: BulkActionsMenuProps<T>): ReactElement => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const closeMenu = () => setIsMenuOpen(false);

  const count = selectedItems.length;
  const closedItems = selectedItems.filter(isClosed);
  const openItems = selectedItems.filter((item) => !isClosed(item));

  const runAndClose = (action: () => void) => () => {
    closeMenu();
    action();
  };

  const items = [
    ...(openItems.length > 0
      ? [
          <EuiContextMenuItem
            key="close"
            icon="eyeSlash"
            onClick={runAndClose(() => onSetState(openItems, 'close'))}
            data-test-subj={`${testSubjPrefix}BulkCloseButton`}
          >
            {translations.close(count)}
          </EuiContextMenuItem>,
        ]
      : []),
    ...(closedItems.length > 0
      ? [
          <EuiContextMenuItem
            key="open"
            icon="eye"
            onClick={runAndClose(() => onSetState(closedItems, 'open'))}
            data-test-subj={`${testSubjPrefix}BulkOpenButton`}
          >
            {translations.open(count)}
          </EuiContextMenuItem>,
        ]
      : []),
    <EuiContextMenuItem
      key="delete"
      icon="trash"
      color="danger"
      disabled={deleteDisabledReason !== undefined}
      toolTipContent={deleteDisabledReason}
      onClick={runAndClose(() => onDelete([...selectedItems]))}
      data-test-subj={`${testSubjPrefix}DeleteButton`}
    >
      {translations.delete(count)}
    </EuiContextMenuItem>,
  ];

  return (
    <EuiPopover
      aria-label={translations.menuAriaLabel}
      button={
        <EuiButton
          fill
          iconType="chevronSingleDown"
          iconSide="right"
          isLoading={isLoading}
          onClick={() => setIsMenuOpen((open) => !open)}
          data-test-subj={`${testSubjPrefix}BulkActionsButton`}
        >
          {translations.manageButtonLabel(count)}
        </EuiButton>
      }
      isOpen={isMenuOpen}
      closePopover={closeMenu}
      panelPaddingSize="none"
      anchorPosition="downLeft"
    >
      <EuiContextMenuPanel
        title={translations.panelTitle(count)}
        items={items}
        data-test-subj={`${testSubjPrefix}BulkActionsMenu`}
      />
    </EuiPopover>
  );
};
