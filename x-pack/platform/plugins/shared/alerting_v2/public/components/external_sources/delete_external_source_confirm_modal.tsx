/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiConfirmModal, useGeneratedHtmlId } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';

interface DeleteExternalSourceConfirmModalProps {
  sourceName: string;
  onCancel: () => void;
  onConfirm: () => void;
  isLoading?: boolean;
}

/** Asks for confirmation before an external source is deleted. Its connector is kept. */
export const DeleteExternalSourceConfirmModal = ({
  sourceName,
  onCancel,
  onConfirm,
  isLoading = false,
}: DeleteExternalSourceConfirmModalProps) => {
  const titleId = useGeneratedHtmlId();

  return (
    <EuiConfirmModal
      aria-labelledby={titleId}
      titleProps={{ id: titleId }}
      title={i18n.translate('xpack.alertingV2.externalSources.deleteModal.title', {
        defaultMessage: 'Delete external source',
      })}
      onCancel={onCancel}
      onConfirm={onConfirm}
      cancelButtonText={i18n.translate(
        'xpack.alertingV2.externalSources.deleteModal.cancelButton',
        { defaultMessage: 'Cancel' }
      )}
      confirmButtonText={i18n.translate(
        'xpack.alertingV2.externalSources.deleteModal.confirmButton',
        { defaultMessage: 'Delete' }
      )}
      buttonColor="danger"
      isLoading={isLoading}
      data-test-subj="deleteExternalSourceConfirmModal"
    >
      <p>
        <FormattedMessage
          id="xpack.alertingV2.externalSources.deleteModal.body"
          defaultMessage="Are you sure you want to delete {sourceName}? This action cannot be undone."
          values={{ sourceName: <strong>{sourceName}</strong> }}
        />
      </p>
    </EuiConfirmModal>
  );
};
