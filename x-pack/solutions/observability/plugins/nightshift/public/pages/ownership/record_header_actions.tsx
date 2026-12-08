/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiButtonIcon,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPopover,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';

/** A suggested record's one decision in its header: Confirm, with Dismiss in a menu beside it. */
export const ConfirmButton = ({
  label,
  onConfirm,
  onDismiss,
  testSubject,
}: {
  label: string;
  onConfirm: () => void;
  onDismiss: () => void;
  testSubject: string;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiButton
          size="s"
          fill
          iconType="check"
          onClick={onConfirm}
          data-test-subj={`${testSubject}Confirm`}
        >
          {label}
        </EuiButton>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiPopover
          isOpen={isOpen}
          closePopover={() => setIsOpen(false)}
          panelPaddingSize="none"
          anchorPosition="downRight"
          button={
            <EuiButtonIcon
              iconType="boxesVertical"
              aria-label={i18n.translate('xpack.nightshift.recordHeader.more', {
                defaultMessage: 'More actions',
              })}
              onClick={() => setIsOpen((open) => !open)}
              data-test-subj={`${testSubject}More`}
            />
          }
        >
          <EuiContextMenuPanel
            items={[
              <EuiContextMenuItem
                key="dismiss"
                icon="cross"
                onClick={() => {
                  setIsOpen(false);
                  onDismiss();
                }}
                data-test-subj={`${testSubject}Dismiss`}
              >
                {i18n.translate('xpack.nightshift.recordHeader.dismiss', {
                  defaultMessage: 'Dismiss',
                })}
              </EuiContextMenuItem>,
            ]}
          />
        </EuiPopover>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
