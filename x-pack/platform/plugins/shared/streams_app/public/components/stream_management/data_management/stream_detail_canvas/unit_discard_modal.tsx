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
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSpacer,
  EuiText,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';

export const DiscardErrorCallout = ({
  error,
  'data-test-subj': dataTestSubj,
}: {
  error: Error;
  'data-test-subj': string;
}) => (
  <>
    <EuiSpacer size="m" />
    <KbnDangerCallout
      announceOnMount
      size="s"
      title={i18n.translate('xpack.streams.canvas.discardModal.failedTitle', {
        defaultMessage: "Couldn't discard the changes",
      })}
      text={error.message}
      data-test-subj={dataTestSubj}
    />
  </>
);

export interface UnitDiscardModalProps {
  /** `reload` confirms a Reload, which drops the changes and loads the latest saved Map. */
  mode?: 'discard' | 'reload';
  changeCount: number;
  isDiscarding: boolean;
  error?: Error;
  onCancel: () => void;
  onDiscard: () => void;
}

export function UnitDiscardModal({
  mode = 'discard',
  changeCount,
  isDiscarding,
  error,
  onCancel,
  onDiscard,
}: UnitDiscardModalProps) {
  const titleId = useGeneratedHtmlId({ prefix: 'streamsCanvasDiscardTitle' });
  return (
    <EuiModal
      aria-labelledby={titleId}
      onClose={isDiscarding ? () => {} : onCancel}
      data-test-subj="streamsCanvasDiscardModal"
    >
      <EuiModalHeader>
        <EuiModalHeaderTitle id={titleId}>
          {i18n.translate('xpack.streams.canvas.discardModal.title', {
            defaultMessage:
              'Discard {count, plural, one {# unsaved change} other {# unsaved changes}}?',
            values: { count: changeCount },
          })}
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiText size="s">
          <p>
            {mode === 'reload'
              ? i18n.translate('xpack.streams.canvas.discardModal.reloadBody', {
                  defaultMessage:
                    'Reloading the Map discards your unsaved changes and loads the latest saved Map.',
                })
              : i18n.translate('xpack.streams.canvas.discardModal.body', {
                  defaultMessage: 'The map goes back to how it was last saved.',
                })}
          </p>
        </EuiText>
        {error ? (
          <DiscardErrorCallout error={error} data-test-subj="streamsCanvasDiscardError" />
        ) : null}
      </EuiModalBody>
      <EuiModalFooter>
        <EuiButtonEmpty
          onClick={onCancel}
          isDisabled={isDiscarding}
          data-test-subj="streamsCanvasDiscardCancel"
        >
          {i18n.translate('xpack.streams.canvas.discardModal.keepEditing', {
            defaultMessage: 'Keep editing',
          })}
        </EuiButtonEmpty>
        <EuiButton
          fill
          color="danger"
          onClick={onDiscard}
          isLoading={isDiscarding}
          data-test-subj="streamsCanvasDiscardConfirm"
        >
          {error
            ? i18n.translate('xpack.streams.canvas.discardModal.tryAgain', {
                defaultMessage: 'Try again',
              })
            : mode === 'reload'
              ? i18n.translate('xpack.streams.canvas.discardModal.reloadConfirm', {
                  defaultMessage: 'Discard and reload',
                })
              : i18n.translate('xpack.streams.canvas.discardModal.confirm', {
                  defaultMessage: 'Discard changes',
                })}
        </EuiButton>
      </EuiModalFooter>
    </EuiModal>
  );
}
