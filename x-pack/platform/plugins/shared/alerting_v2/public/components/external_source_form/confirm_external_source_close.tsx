/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiConfirmModal, EuiText, useGeneratedHtmlId } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

const MODAL_TITLE = i18n.translate('xpack.alertingV2.externalSources.cancelModal.title', {
  defaultMessage: 'Discard unsaved changes to source?',
});

const MODAL_DESCRIPTION = i18n.translate(
  'xpack.alertingV2.externalSources.cancelModal.description',
  { defaultMessage: "You can't recover unsaved changes." }
);

const CONFIRM_BUTTON = i18n.translate('xpack.alertingV2.externalSources.cancelModal.confirm', {
  defaultMessage: 'Discard changes',
});

const CANCEL_BUTTON = i18n.translate('xpack.alertingV2.externalSources.cancelModal.cancel', {
  defaultMessage: 'Continue editing',
});

interface ConfirmExternalSourceCloseProps {
  onCancel: () => void;
  onConfirm: () => void;
}

/** Asks before closing the external source flyout with unsaved changes. */
export const ConfirmExternalSourceClose = ({
  onCancel,
  onConfirm,
}: ConfirmExternalSourceCloseProps) => {
  const titleId = useGeneratedHtmlId();

  return (
    <EuiConfirmModal
      aria-labelledby={titleId}
      onCancel={onCancel}
      onConfirm={onConfirm}
      data-test-subj="confirmExternalSourceCloseModal"
      buttonColor="danger"
      defaultFocusedButton="cancel"
      title={MODAL_TITLE}
      titleProps={{ id: titleId }}
      confirmButtonText={CONFIRM_BUTTON}
      cancelButtonText={CANCEL_BUTTON}
    >
      <EuiText>
        <p>{MODAL_DESCRIPTION}</p>
      </EuiText>
    </EuiConfirmModal>
  );
};
