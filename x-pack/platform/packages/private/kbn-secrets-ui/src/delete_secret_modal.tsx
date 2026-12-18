/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiConfirmModal, EuiText, useGeneratedHtmlId } from '@elastic/eui';
import React from 'react';
import { i18n } from '@kbn/i18n';
import type { SecretMetadata } from '@kbn/secrets';
import { useDeleteSecret } from './hooks';

interface DeleteSecretModalProps {
  secret: SecretMetadata;
  onClose: () => void;
}

/** Asks for confirmation, then deletes the secret. */
export const DeleteSecretModal = ({ secret, onClose }: DeleteSecretModalProps) => {
  const titleId = useGeneratedHtmlId({ prefix: 'deleteSecretModalTitle' });
  const deleteSecret = useDeleteSecret();

  return (
    <EuiConfirmModal
      aria-labelledby={titleId}
      titleProps={{ id: titleId }}
      title={i18n.translate('xpack.secretsUi.deleteModal.title', {
        defaultMessage: 'Delete secret "{name}"?',
        values: { name: secret.name },
      })}
      onCancel={onClose}
      // A failure is reported in a toast, so the modal closes either way.
      onConfirm={() => deleteSecret.mutate({ name: secret.name }, { onSettled: onClose })}
      cancelButtonText={i18n.translate('xpack.secretsUi.deleteModal.cancelButtonLabel', {
        defaultMessage: 'Cancel',
      })}
      confirmButtonText={i18n.translate('xpack.secretsUi.deleteModal.confirmButtonLabel', {
        defaultMessage: 'Delete',
      })}
      buttonColor="danger"
      defaultFocusedButton="cancel"
      isLoading={deleteSecret.isLoading}
      data-test-subj="deleteSecretModal"
    >
      <EuiText size="s">
        {i18n.translate('xpack.secretsUi.deleteModal.description', {
          defaultMessage:
            'The secret and its value are deleted for good. Anything that uses this secret may start failing.',
        })}
      </EuiText>
    </EuiConfirmModal>
  );
};
