/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButton, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

const finishEditingFirst = i18n.translate('xpack.streams.processingFlyout.saveBlockedByEditor', {
  defaultMessage: 'Create, update or cancel the processor you are editing first.',
});

interface ApplyToMapButtonProps {
  isApplying: boolean;
  /** There are no changes, editing is restricted, or a processor is still being edited. */
  isDisabled: boolean;
  /** A processor is open in the editor, which is why the button is disabled. */
  isEditing: boolean;
  onClick: () => void;
}

/** The flyout's apply button, which explains why it is disabled while a processor is being edited. */
export function ApplyToMapButton({
  isApplying,
  isDisabled,
  isEditing,
  onClick,
}: ApplyToMapButtonProps) {
  return (
    <EuiToolTip content={isEditing ? finishEditingFirst : undefined}>
      <EuiButton
        fill
        isLoading={isApplying}
        isDisabled={isDisabled}
        // Keeps the button focusable, so the tooltip is reachable by keyboard.
        hasAriaDisabled={isEditing}
        onClick={onClick}
        data-test-subj="streamsProcessingFlyoutSave"
      >
        {i18n.translate('xpack.streams.processingFlyout.applyToMapButtonLabel', {
          defaultMessage: 'Apply to map',
        })}
      </EuiButton>
    </EuiToolTip>
  );
}
