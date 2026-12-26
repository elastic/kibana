/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactElement } from 'react';
import React, { useCallback, useState } from 'react';
import { useKibana } from '@kbn/kibana-react-plugin/public';

import { ConfirmDeleteModal, type ConfirmDeleteModalTranslations } from './confirm_delete_modal';
import { getFlyoutSaveErrorMessage } from './get_flyout_save_error_message';
import { mainTranslations } from './main_i18n';
import type { DataFederationKibanaServices } from './types';
import type { UiCounterEvent } from './ui_counters';

interface ConfirmDeleteOptions<TItem extends { readonly name: string }> {
  /** Deletes the items with the given names. */
  deleteItems: (names: readonly string[]) => Promise<void>;
  /** Counted once per deleted item. */
  uiCounterEvent: UiCounterEvent;
  translations: ConfirmDeleteModalTranslations;
  /** Called after a successful delete, e.g. to clear the selection and reload the list. */
  onDeleted: () => void;
  /** An error that stops the pending items from being deleted, shown in the modal instead. */
  getBlockingError?: (items: readonly TItem[]) => string | undefined;
}

interface ConfirmDeleteResult<TItem> {
  /** Asks to confirm deleting one item. */
  requestDeleteItem: (item: TItem) => void;
  /** Asks to confirm deleting the given items. */
  requestDeleteItems: (items: readonly TItem[]) => void;
  /** The confirm modal while a delete is pending, otherwise `null`. */
  confirmDeleteModal: ReactElement | null;
}

/** Confirms, then deletes, items picked from a list, reporting failures in the modal and a toast. */
export const useConfirmDelete = <TItem extends { readonly name: string }>({
  deleteItems,
  uiCounterEvent,
  translations,
  onDeleted,
  getBlockingError,
}: ConfirmDeleteOptions<TItem>): ConfirmDeleteResult<TItem> => {
  const {
    services: { toasts, reportUiCounter },
  } = useKibana<DataFederationKibanaServices>();
  const [pendingItems, setPendingItems] = useState<readonly TItem[] | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestDeleteItems = useCallback((items: readonly TItem[]) => {
    setPendingItems(items);
    setError(null);
  }, []);

  const requestDeleteItem = useCallback(
    (item: TItem) => requestDeleteItems([item]),
    [requestDeleteItems]
  );

  const cancel = useCallback(() => {
    if (isDeleting) return;
    setPendingItems(null);
    setError(null);
  }, [isDeleting]);

  const confirm = useCallback(async () => {
    if (!pendingItems || pendingItems.length === 0) return;

    const blockingError = getBlockingError?.(pendingItems);
    if (blockingError) {
      setError(blockingError);
      return;
    }

    setIsDeleting(true);
    setError(null);
    try {
      await deleteItems(pendingItems.map(({ name }) => name));
      reportUiCounter?.(uiCounterEvent, pendingItems.length);
      setPendingItems(null);
      onDeleted();
    } catch (e) {
      const message = getFlyoutSaveErrorMessage(e);
      setError(message);
      toasts.addDanger({ title: mainTranslations.confirmDelete.errorTitle, text: message });
    } finally {
      setIsDeleting(false);
    }
  }, [
    deleteItems,
    getBlockingError,
    onDeleted,
    pendingItems,
    reportUiCounter,
    toasts,
    uiCounterEvent,
  ]);

  const confirmDeleteModal = pendingItems ? (
    <ConfirmDeleteModal
      names={pendingItems.map(({ name }) => name)}
      translations={translations}
      isDeleting={isDeleting}
      error={error}
      onConfirm={() => void confirm()}
      onCancel={cancel}
    />
  ) : null;

  return { requestDeleteItem, requestDeleteItems, confirmDeleteModal };
};
