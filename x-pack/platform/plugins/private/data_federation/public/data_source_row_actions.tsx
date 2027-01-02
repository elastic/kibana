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
  EuiPopover,
  EuiToolTip,
} from '@elastic/eui';

import { mainTranslations } from './main_i18n';

const translations = mainTranslations.columns.dataSources;

export interface DataSourceRowActionsProps {
  /** Whether the data source is open, which decides if the menu offers to close or to open it. */
  isOpen: boolean;
  /** Whether the data source type can be edited in this view. */
  canEdit: boolean;
  /** Whether datasets still read from the data source, which blocks deleting it. */
  hasDataSets: boolean;
  onEdit: () => void;
  onToggleOpen: () => void;
  onDelete: () => void;
}

export const DataSourceRowActions: FunctionComponent<DataSourceRowActionsProps> = ({
  isOpen,
  canEdit,
  hasDataSets,
  onEdit,
  onToggleOpen,
  onDelete,
}) => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const closeMenu = () => setIsMenuOpen(false);

  return (
    <EuiPopover
      aria-label={translations.moreActions}
      button={
        <EuiToolTip content={translations.moreActions} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="ellipsis"
            color="text"
            aria-label={translations.moreActions}
            onClick={() => setIsMenuOpen((open) => !open)}
            data-test-subj="dataSetsActionsButton"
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
            disabled={!canEdit}
            toolTipContent={canEdit ? undefined : translations.editActionUnsupportedTypeDescription}
            onClick={() => {
              closeMenu();
              onEdit();
            }}
            data-test-subj="dataSetsEditButton"
            data-telemetry-id="dataFederation-dataSources-editButton"
          >
            {translations.editAction}
          </EuiContextMenuItem>,
          <EuiContextMenuItem
            key="toggleOpen"
            icon={isOpen ? 'lock' : 'lockOpen'}
            onClick={() => {
              closeMenu();
              onToggleOpen();
            }}
            data-test-subj="dataSetsToggleOpenButton"
          >
            {isOpen ? translations.closeAction : translations.openAction}
          </EuiContextMenuItem>,
          <EuiContextMenuItem
            key="delete"
            icon="trash"
            color="danger"
            disabled={hasDataSets}
            toolTipContent={
              hasDataSets ? translations.deleteActionHasDataSetsDescription : undefined
            }
            onClick={() => {
              closeMenu();
              onDelete();
            }}
            data-test-subj="dataSetsDeleteIconButton"
            data-telemetry-id="dataFederation-dataSources-deleteButton"
          >
            {translations.deleteAction}
          </EuiContextMenuItem>,
        ]}
      />
    </EuiPopover>
  );
};
