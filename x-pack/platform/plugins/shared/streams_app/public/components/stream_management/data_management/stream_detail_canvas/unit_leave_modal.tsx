/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSpacer,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { getNewSourcesDeletionText } from './unit_discard_modal';
import { SAVE_BLOCKED_BY_DISCARD_MESSAGE } from './canvas_save_area';

export const UNIT_LEAVE_MODAL_TITLE_ID = 'streamsCanvasLeaveModalTitle';

export interface UnitLeaveModalProps {
  changeCount: number;
  newSourceNames: readonly string[];
  isSaveBlocked: boolean;
  onStay: () => void;
  onSave: () => void;
  /** Resolves why the Discard failed, or nothing once it went through. */
  onDiscard: () => Promise<Error | undefined>;
  onDiscarded: () => void;
}

/** Core's `openModal` provides the frame. */
export function UnitLeaveModal({
  changeCount,
  newSourceNames,
  isSaveBlocked,
  onStay,
  onSave,
  onDiscard,
  onDiscarded,
}: UnitLeaveModalProps) {
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [error, setError] = useState<Error>();

  const discard = async () => {
    setIsDiscarding(true);
    setError(undefined);
    const failure = await onDiscard();
    if (failure) {
      setError(failure);
      setIsDiscarding(false);
      return;
    }
    onDiscarded();
  };

  return (
    <>
      <EuiModalHeader>
        <EuiModalHeaderTitle id={UNIT_LEAVE_MODAL_TITLE_ID}>
          {i18n.translate('xpack.streams.canvas.leaveModal.title', {
            defaultMessage:
              'You have {count, plural, one {# unsaved change} other {# unsaved changes}}',
            values: { count: changeCount },
          })}
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiText size="s">
          <p>
            {i18n.translate('xpack.streams.canvas.leaveModal.body', {
              defaultMessage:
                'Review and save to apply {count, plural, one {it} other {them}} to your ingest, or discard {count, plural, one {it} other {them}} to keep the map as it was last saved.',
              values: { count: changeCount },
            })}
          </p>
          {newSourceNames.length > 0 ? (
            <p data-test-subj="streamsCanvasLeaveNewSources">
              {getNewSourcesDeletionText(newSourceNames.length)}
            </p>
          ) : null}
        </EuiText>
        {error ? (
          <>
            <EuiSpacer size="m" />
            <KbnDangerCallout
              announceOnMount
              size="s"
              title={i18n.translate('xpack.streams.canvas.leaveModal.discardFailedTitle', {
                defaultMessage: "Couldn't discard the changes",
              })}
              text={error.message}
              data-test-subj="streamsCanvasLeaveDiscardError"
            />
          </>
        ) : null}
      </EuiModalBody>
      <EuiModalFooter>
        <EuiFlexGroup
          justifyContent="spaceBetween"
          alignItems="center"
          gutterSize="s"
          responsive={false}
        >
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              flush="left"
              onClick={onStay}
              isDisabled={isDiscarding}
              data-test-subj="streamsCanvasLeaveStay"
            >
              {i18n.translate('xpack.streams.canvas.leaveModal.stay', {
                defaultMessage: 'Stay on map',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFlexGroup gutterSize="s" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiButton
                  color="danger"
                  onClick={discard}
                  isLoading={isDiscarding}
                  data-test-subj="streamsCanvasLeaveDiscard"
                >
                  {i18n.translate('xpack.streams.canvas.leaveModal.discard', {
                    defaultMessage: 'Discard changes',
                  })}
                </EuiButton>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiToolTip content={isSaveBlocked ? SAVE_BLOCKED_BY_DISCARD_MESSAGE : undefined}>
                  <EuiButton
                    fill
                    onClick={onSave}
                    isDisabled={isDiscarding || isSaveBlocked}
                    hasAriaDisabled={isSaveBlocked}
                    data-test-subj="streamsCanvasLeaveSave"
                  >
                    {i18n.translate('xpack.streams.canvas.leaveModal.save', {
                      defaultMessage: 'Save changes',
                    })}
                  </EuiButton>
                </EuiToolTip>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiModalFooter>
    </>
  );
}
