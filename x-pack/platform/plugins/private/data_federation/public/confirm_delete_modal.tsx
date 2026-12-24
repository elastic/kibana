/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiConfirmModal,
  EuiOverlayMask,
  EuiSpacer,
  EuiText,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { KbnDangerCallout } from '@kbn/ui-callout';

/** The text of a confirm delete modal, worded for the kind of item being deleted. */
export interface ConfirmDeleteModalTranslations {
  readonly title: (count: number) => string;
  readonly prompt: (count: number) => string;
  readonly warning: string;
  readonly cancelButton: string;
  readonly confirmButton: string;
  readonly errorTitle: string;
}

export interface ConfirmDeleteModalProps {
  names: readonly string[];
  translations: ConfirmDeleteModalTranslations;
  isDeleting: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Asks to confirm deleting one or more items, naming each. */
export const ConfirmDeleteModal = ({
  names,
  translations,
  isDeleting,
  error,
  onCancel,
  onConfirm,
}: ConfirmDeleteModalProps) => {
  const titleId = useGeneratedHtmlId({ prefix: 'confirmDeleteTitle' });
  const count = names.length;

  return (
    <EuiOverlayMask>
      <EuiConfirmModal
        title={translations.title(count)}
        titleProps={{ id: titleId }}
        aria-labelledby={titleId}
        buttonColor="danger"
        confirmButtonText={translations.confirmButton}
        cancelButtonText={translations.cancelButton}
        defaultFocusedButton="cancel"
        onConfirm={onConfirm}
        onCancel={onCancel}
        confirmButtonDisabled={isDeleting || count === 0}
      >
        <EuiText size="s">
          <p>{translations.prompt(count)}</p>
          {count === 1 ? (
            <p>
              <strong>{names[0]}</strong>
            </p>
          ) : (
            <ul>
              {names.map((name) => (
                <li key={name}>
                  <strong>{name}</strong>
                </li>
              ))}
            </ul>
          )}
          <p>{translations.warning}</p>
        </EuiText>
        {error ? (
          <>
            <EuiSpacer size="m" />
            <KbnDangerCallout
              title={translations.errorTitle}
              size="s"
              announceOnMount
              text={error}
            />
          </>
        ) : null}
      </EuiConfirmModal>
    </EuiOverlayMask>
  );
};
