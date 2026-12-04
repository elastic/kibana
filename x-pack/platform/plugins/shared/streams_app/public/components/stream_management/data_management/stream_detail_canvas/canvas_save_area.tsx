/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';

/** Why Save waits after a Discard whose outcome is unknown. */
export const SAVE_BLOCKED_BY_DISCARD_MESSAGE = i18n.translate(
  'xpack.streams.canvas.saveArea.discardUnconfirmed',
  {
    defaultMessage: "Couldn't confirm the last discard. Discard the changes again first.",
  }
);

export interface CanvasSaveAreaProps {
  changeCount: number;
  isBusy: boolean;
  isSaving: boolean;
  /** The last Discard is unconfirmed, so only another Discard can go on. */
  isSaveBlocked?: boolean;
  onDiscard: () => void;
  onSave: () => void;
}

export function CanvasSaveArea({
  changeCount,
  isBusy,
  isSaving,
  isSaveBlocked = false,
  onDiscard,
  onSave,
}: CanvasSaveAreaProps) {
  const hasChanges = changeCount > 0;
  const saveTooltip = !hasChanges
    ? i18n.translate('xpack.streams.canvas.saveArea.noChanges', {
        defaultMessage: 'No unsaved changes',
      })
    : isSaveBlocked
      ? SAVE_BLOCKED_BY_DISCARD_MESSAGE
      : undefined;
  return (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap={false}>
      <EuiFlexItem grow={false}>
        <EuiText
          size="s"
          color="subdued"
          aria-live="polite"
          data-test-subj="streamsCanvasUnsavedCount"
        >
          {hasChanges
            ? i18n.translate('xpack.streams.canvas.saveArea.unsavedCount', {
                defaultMessage: '{count, plural, one {# unsaved change} other {# unsaved changes}}',
                values: { count: changeCount },
              })
            : null}
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiButtonEmpty
          size="s"
          onClick={onDiscard}
          isDisabled={!hasChanges || isBusy}
          data-test-subj="streamsCanvasDiscardChanges"
        >
          {i18n.translate('xpack.streams.canvas.saveArea.discard', {
            defaultMessage: 'Discard',
          })}
        </EuiButtonEmpty>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiToolTip content={saveTooltip}>
          <EuiButton
            size="s"
            fill
            onClick={onSave}
            isDisabled={!hasChanges || isBusy || isSaveBlocked}
            // Keeps the button focusable, so the tooltip is reachable by keyboard.
            hasAriaDisabled={saveTooltip !== undefined}
            isLoading={isSaving}
            data-test-subj="streamsCanvasSaveChanges"
          >
            {i18n.translate('xpack.streams.canvas.saveChangesButtonLabel', {
              defaultMessage: 'Save changes',
            })}
          </EuiButton>
        </EuiToolTip>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}
