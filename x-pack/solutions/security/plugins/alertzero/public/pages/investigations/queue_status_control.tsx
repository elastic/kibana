/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import { EuiBadge, EuiContextMenuItem, EuiContextMenuPanel, EuiPopover } from '@elastic/eui';
import type { QueueStatus } from './queue_state';
import { STATUS_LABELS, TABLE } from './translations';

const STATUS_COLORS: Readonly<Record<QueueStatus, 'primary' | 'accent' | 'default'>> = {
  open: 'primary',
  in_progress: 'accent',
  closed: 'default',
};

/** Only these can be set: "In progress" is derived from a worker still running. */
const SETTABLE_STATUSES = ['open', 'closed'] as const;
type SettableStatus = (typeof SETTABLE_STATUSES)[number];

export interface QueueStatusControlProps {
  investigationId: string;
  status: QueueStatus;
  /** Called with the status the user picked. Not called for the current one. */
  onChange: (status: SettableStatus) => void;
  isLoading?: boolean;
  /** Renders a plain badge for a user who cannot manage investigations. */
  isDisabled?: boolean;
}

/** A row's status badge, opening a menu to close or reopen the investigation. */
export const QueueStatusControl: React.FC<QueueStatusControlProps> = ({
  investigationId,
  status,
  onChange,
  isLoading = false,
  isDisabled = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const toggle = useCallback(() => setIsOpen((open) => !open), []);
  const close = useCallback(() => setIsOpen(false), []);
  const dataTestSubj = `alertzeroInvestigationStatus-${investigationId}`;
  // An in-progress investigation is stored as open, so only closing it is a change.
  const stored: SettableStatus = status === 'closed' ? 'closed' : 'open';

  if (isDisabled) {
    return (
      <EuiBadge color={STATUS_COLORS[status]} data-test-subj={dataTestSubj}>
        {STATUS_LABELS[status]}
      </EuiBadge>
    );
  }

  return (
    <EuiPopover
      aria-label={TABLE.changeStatus}
      anchorPosition="downLeft"
      isOpen={isOpen && !isLoading}
      closePopover={close}
      panelPaddingSize="none"
      button={
        <EuiBadge
          color={STATUS_COLORS[status]}
          iconType="chevronSingleDown"
          iconSide="right"
          onClick={toggle}
          onClickAriaLabel={TABLE.changeStatus}
          isDisabled={isLoading}
          data-test-subj={dataTestSubj}
        >
          {STATUS_LABELS[status]}
        </EuiBadge>
      }
    >
      <EuiContextMenuPanel
        items={SETTABLE_STATUSES.map((option) => (
          <EuiContextMenuItem
            key={option}
            icon={option === stored ? 'check' : 'empty'}
            onClick={() => {
              close();
              if (option !== stored) {
                onChange(option);
              }
            }}
            data-test-subj={`${dataTestSubj}-${option}`}
          >
            {STATUS_LABELS[option]}
          </EuiContextMenuItem>
        ))}
      />
    </EuiPopover>
  );
};
