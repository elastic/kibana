/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useState } from 'react';
import { EuiConfirmModal, useGeneratedHtmlId } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';

interface DeleteDiscoverSessionModalProps {
  title: string;
  onDelete: () => Promise<void>;
  onClose: () => void;
}

/** Asks for confirmation before permanently deleting the open Discover session. */
export const DeleteDiscoverSessionModal = ({
  title,
  onDelete,
  onClose,
}: DeleteDiscoverSessionModalProps) => {
  const { toastNotifications } = useDiscoverServices();
  const [isDeleting, setIsDeleting] = useState(false);
  const modalTitleId = useGeneratedHtmlId();

  const confirmDelete = async () => {
    setIsDeleting(true);

    try {
      await onDelete();
    } catch (error) {
      setIsDeleting(false);
      toastNotifications.addDanger({
        title: i18n.translate('discover.notifications.notDeletedDiscoverSessionTitle', {
          defaultMessage: `Discover session ''{title}'' was not deleted`,
          values: { title },
        }),
        text: error.message,
      });
      return;
    }

    toastNotifications.addSuccess({
      title: i18n.translate('discover.notifications.deletedDiscoverSessionTitle', {
        defaultMessage: `Discover session ''{title}'' was deleted`,
        values: { title },
      }),
      'data-test-subj': 'deleteDiscoverSessionSuccess',
    });
    onClose();
  };

  return (
    <EuiConfirmModal
      aria-labelledby={modalTitleId}
      titleProps={{ id: modalTitleId }}
      title={i18n.translate('discover.deleteDiscoverSessionModal.title', {
        defaultMessage: `Delete ''{title}''?`,
        values: { title },
      })}
      onCancel={onClose}
      onConfirm={confirmDelete}
      cancelButtonText={i18n.translate('discover.deleteDiscoverSessionModal.cancelButtonLabel', {
        defaultMessage: 'Cancel',
      })}
      confirmButtonText={
        isDeleting
          ? i18n.translate('discover.deleteDiscoverSessionModal.deletingButtonLabel', {
              defaultMessage: 'Deleting',
            })
          : i18n.translate('discover.deleteDiscoverSessionModal.confirmButtonLabel', {
              defaultMessage: 'Delete',
            })
      }
      isLoading={isDeleting}
      buttonColor="danger"
      defaultFocusedButton="cancel"
      data-test-subj="deleteDiscoverSessionModal"
    >
      <p>
        {i18n.translate('discover.deleteDiscoverSessionModal.description', {
          defaultMessage: "You can't recover deleted Discover sessions.",
        })}
      </p>
    </EuiConfirmModal>
  );
};
