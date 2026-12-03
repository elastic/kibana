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

export const getNewSourcesDeletionText = (newSourceNames: readonly string[]): string =>
  i18n.translate('xpack.streams.canvas.discardModal.newSources', {
    defaultMessage:
      "This also deletes {count, plural, one {the source} other {the # sources}} you created since then: {names}. {count, plural, one {Its API key stops} other {Their API keys stop}} working, so collectors that use {count, plural, one {it} other {them}} can't send data.",
    values: { count: newSourceNames.length, names: newSourceNames.join(', ') },
  });

export interface UnitDiscardModalProps {
  changeCount: number;
  newSourceNames: readonly string[];
  isDiscarding: boolean;
  error?: Error;
  onCancel: () => void;
  onDiscard: () => void;
}

export function UnitDiscardModal({
  changeCount,
  newSourceNames,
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
            {i18n.translate('xpack.streams.canvas.discardModal.body', {
              defaultMessage: 'The map goes back to how it was last saved.',
            })}
          </p>
          {newSourceNames.length > 0 ? (
            <p data-test-subj="streamsCanvasDiscardNewSources">
              {getNewSourcesDeletionText(newSourceNames)}
            </p>
          ) : null}
        </EuiText>
        {error ? (
          <>
            <EuiSpacer size="m" />
            <KbnDangerCallout
              announceOnMount
              size="s"
              title={i18n.translate('xpack.streams.canvas.discardModal.failedTitle', {
                defaultMessage: "Couldn't discard the changes",
              })}
              text={error.message}
              data-test-subj="streamsCanvasDiscardError"
            />
          </>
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
            : i18n.translate('xpack.streams.canvas.discardModal.confirm', {
                defaultMessage: 'Discard changes',
              })}
        </EuiButton>
      </EuiModalFooter>
    </EuiModal>
  );
}
