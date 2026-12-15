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
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { DiscardErrorCallout } from './unit_discard_modal';
import {
  SAVED_UNIT_CHANGED,
  getSavedUnitChangedText,
  getSavedUnitChangedTitle,
  type LeaveDiscardResult,
} from './state_management/saved_unit_changed';

export const UNIT_LEAVE_MODAL_TITLE_ID = 'streamsCanvasLeaveModalTitle';

export interface UnitLeaveModalProps {
  changeCount: number;
  onStay: () => void;
  onSave: () => void;
  onDiscard: () => Promise<LeaveDiscardResult>;
  /** Leaves the page once the Discard went through. */
  onDiscarded: () => void;
}

const StayButton = ({ onStay, isDisabled }: { onStay: () => void; isDisabled?: boolean }) => (
  <EuiButtonEmpty
    flush="left"
    onClick={onStay}
    isDisabled={isDisabled}
    data-test-subj="streamsCanvasLeaveStay"
  >
    {i18n.translate('xpack.streams.canvas.leaveModal.stay', {
      defaultMessage: 'Stay on map',
    })}
  </EuiButtonEmpty>
);

/** Core's `openModal` provides the frame. */
export function UnitLeaveModal({
  changeCount,
  onStay,
  onSave,
  onDiscard,
  onDiscarded,
}: UnitLeaveModalProps) {
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [error, setError] = useState<Error>();
  const [isSavedUnitChanged, setIsSavedUnitChanged] = useState(false);

  const discard = async () => {
    setIsDiscarding(true);
    setError(undefined);
    const result = await onDiscard();
    if (result === SAVED_UNIT_CHANGED) {
      setIsSavedUnitChanged(true);
      setIsDiscarding(false);
      return;
    }
    if (result) {
      setError(result);
      setIsDiscarding(false);
      return;
    }
    onDiscarded();
  };

  if (isSavedUnitChanged) {
    return (
      <>
        <EuiModalHeader>
          <EuiModalHeaderTitle id={UNIT_LEAVE_MODAL_TITLE_ID}>
            {getSavedUnitChangedTitle()}
          </EuiModalHeaderTitle>
        </EuiModalHeader>
        <EuiModalBody>
          <EuiText size="s">
            <p>{getSavedUnitChangedText()}</p>
          </EuiText>
        </EuiModalBody>
        <EuiModalFooter>
          <EuiFlexGroup
            justifyContent="spaceBetween"
            alignItems="center"
            gutterSize="s"
            responsive={false}
          >
            <EuiFlexItem grow={false}>
              <StayButton onStay={onStay} />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton fill onClick={onDiscarded} data-test-subj="streamsCanvasLeaveConfirm">
                {i18n.translate('xpack.streams.canvas.leaveModal.leave', {
                  defaultMessage: 'Leave',
                })}
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiModalFooter>
      </>
    );
  }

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
        </EuiText>
        {error ? (
          <DiscardErrorCallout error={error} data-test-subj="streamsCanvasLeaveDiscardError" />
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
            <StayButton onStay={onStay} isDisabled={isDiscarding} />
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
                <EuiButton
                  fill
                  onClick={onSave}
                  isDisabled={isDiscarding}
                  data-test-subj="streamsCanvasLeaveSave"
                >
                  {i18n.translate('xpack.streams.canvas.leaveModal.save', {
                    defaultMessage: 'Save changes',
                  })}
                </EuiButton>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiModalFooter>
    </>
  );
}
