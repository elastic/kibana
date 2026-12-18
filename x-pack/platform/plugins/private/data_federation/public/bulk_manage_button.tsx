/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useState } from 'react';
import { EuiButton, EuiContextMenuItem, EuiContextMenuPanel, EuiPopover } from '@elastic/eui';

export interface BulkManageButtonLabels {
  manage: string;
  open: string;
  close: string;
  delete: string;
}

export interface BulkManageButtonProps {
  labels: BulkManageButtonLabels;
  /** Offered when at least one selected item is closed and can be opened. */
  canOpen: boolean;
  /** Offered when at least one selected item is open. */
  canClose: boolean;
  /** Enabled only when every selected item can be deleted. */
  canDelete: boolean;
  /** When delete isn't allowed, show it disabled with this tooltip instead of hiding it. */
  deleteDisabledReason?: string;
  onOpen: () => void;
  onClose: () => void;
  onDelete: () => void;
  'data-test-subj': string;
  deleteTelemetryId?: string;
}

/** Menu button for acting on the selected rows, like "Manage 3 indices" in Index Management. */
export const BulkManageButton: FunctionComponent<BulkManageButtonProps> = ({
  labels,
  canOpen,
  canClose,
  canDelete,
  deleteDisabledReason,
  onOpen,
  onClose,
  onDelete,
  'data-test-subj': dataTestSubj,
  deleteTelemetryId,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const closeMenu = () => setIsOpen(false);

  const runAndClose = (action: () => void) => () => {
    closeMenu();
    action();
  };

  return (
    <EuiPopover
      aria-label={labels.manage}
      isOpen={isOpen}
      closePopover={closeMenu}
      panelPaddingSize="none"
      anchorPosition="downLeft"
      button={
        <EuiButton
          iconType="chevronSingleDown"
          iconSide="right"
          onClick={() => setIsOpen((open) => !open)}
          data-test-subj={dataTestSubj}
        >
          {labels.manage}
        </EuiButton>
      }
    >
      <EuiContextMenuPanel
        items={[
          ...(canClose
            ? [
                <EuiContextMenuItem
                  key="close"
                  icon="lock"
                  onClick={runAndClose(onClose)}
                  data-test-subj={`${dataTestSubj}Close`}
                >
                  {labels.close}
                </EuiContextMenuItem>,
              ]
            : []),
          ...(canOpen
            ? [
                <EuiContextMenuItem
                  key="open"
                  icon="lockOpen"
                  onClick={runAndClose(onOpen)}
                  data-test-subj={`${dataTestSubj}Open`}
                >
                  {labels.open}
                </EuiContextMenuItem>,
              ]
            : []),
          ...(canDelete || deleteDisabledReason
            ? [
                <EuiContextMenuItem
                  key="delete"
                  icon="trash"
                  color="danger"
                  disabled={!canDelete}
                  toolTipContent={canDelete ? undefined : deleteDisabledReason}
                  onClick={runAndClose(onDelete)}
                  data-test-subj={`${dataTestSubj}Delete`}
                  data-telemetry-id={deleteTelemetryId}
                >
                  {labels.delete}
                </EuiContextMenuItem>,
              ]
            : []),
        ]}
      />
    </EuiPopover>
  );
};
