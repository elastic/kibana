/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useState } from 'react';
import {
  EuiButtonIcon,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPopover,
  EuiToolTip,
} from '@elastic/eui';

import { mainTranslations } from './main_i18n';

const translations = mainTranslations.columns.dataSets;

export interface DatasetRowActionsProps {
  disabled?: boolean;
  /** Whether the dataset is open, which decides if the menu offers to close or to open it. */
  isOpen: boolean;
  /** Why the dataset can't be opened, such as its data source being closed. */
  openDisabledReason?: string;
  onToggleOpen: () => void;
  onOpenInDiscover?: () => void;
  onEdit: () => void;
  onClone: () => void;
  onDelete: () => void;
}

export const DatasetRowActions: FunctionComponent<DatasetRowActionsProps> = ({
  disabled = false,
  isOpen,
  openDisabledReason,
  onToggleOpen,
  onOpenInDiscover,
  onEdit,
  onClone,
  onDelete,
}) => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const closeMenu = () => setIsMenuOpen(false);

  return (
    <EuiFlexGroup gutterSize="none" responsive={false} alignItems="center" justifyContent="flexEnd">
      {onOpenInDiscover && (
        <EuiFlexItem grow={false}>
          <EuiToolTip content={translations.discoverAction} disableScreenReaderOutput>
            <EuiButtonIcon
              onClick={onOpenInDiscover}
              isDisabled={disabled}
              hasAriaDisabled
              iconType="productDiscover"
              color="text"
              aria-label={translations.discoverAction}
              data-test-subj="dataSetsSetsDiscoverButton"
            />
          </EuiToolTip>
        </EuiFlexItem>
      )}
      <EuiFlexItem grow={false}>
        <EuiPopover
          aria-label={translations.moreActions}
          button={
            <EuiToolTip content={translations.moreActions} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="ellipsis"
                color="text"
                isDisabled={disabled}
                hasAriaDisabled
                aria-label={translations.moreActions}
                onClick={() => setIsMenuOpen((open) => !open)}
                data-test-subj="dataSetsSetsActionsButton"
              />
            </EuiToolTip>
          }
          isOpen={isMenuOpen}
          closePopover={closeMenu}
          panelPaddingSize="none"
          anchorPosition="leftCenter"
        >
          <EuiContextMenuPanel
            items={[
              <EuiContextMenuItem
                key="edit"
                icon="pencil"
                onClick={() => {
                  closeMenu();
                  onEdit();
                }}
                data-test-subj="dataSetsSetsEditButton"
              >
                {translations.editAction}
              </EuiContextMenuItem>,
              <EuiContextMenuItem
                key="clone"
                icon="copy"
                onClick={() => {
                  closeMenu();
                  onClone();
                }}
                data-test-subj="dataSetsSetsCloneButton"
              >
                {translations.cloneAction}
              </EuiContextMenuItem>,
              <EuiContextMenuItem
                key="toggleOpen"
                icon={isOpen ? 'lock' : 'lockOpen'}
                disabled={!isOpen && Boolean(openDisabledReason)}
                toolTipContent={!isOpen ? openDisabledReason : undefined}
                onClick={() => {
                  closeMenu();
                  onToggleOpen();
                }}
                data-test-subj="dataSetsSetsToggleOpenButton"
              >
                {isOpen ? translations.closeAction : translations.openAction}
              </EuiContextMenuItem>,
              <EuiContextMenuItem
                key="delete"
                icon="trash"
                color="danger"
                onClick={() => {
                  closeMenu();
                  onDelete();
                }}
                data-test-subj="dataSetsSetsDeleteIconButton"
              >
                {translations.deleteAction}
              </EuiContextMenuItem>,
            ]}
          />
        </EuiPopover>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
