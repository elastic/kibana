/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiCheckbox,
  EuiFieldText,
  EuiForm,
  EuiFormRow,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { VIEWS } from './translations';

const MAX_VIEW_NAME_LENGTH = 100;

export interface ViewModalProps {
  /** The view being edited. Absent when saving the current queue as a new view. */
  initialName?: string;
  isSaving: boolean;
  /** False when there is no current queue to point the view at, e.g. outside the queue page. */
  canReplaceState?: boolean;
  onCancel: () => void;
  /** `replaceState` is always true for a new view; for an edit it is the user's choice. */
  onSave: (values: { name: string; replaceState: boolean }) => void;
}

/** Names a new view, or renames one and optionally points it at the current queue. */
export const ViewModal: React.FC<ViewModalProps> = ({
  initialName,
  isSaving,
  canReplaceState = true,
  onCancel,
  onSave,
}) => {
  const isEdit = initialName !== undefined;
  const [name, setName] = useState(initialName ?? '');
  const [replaceState, setReplaceState] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const titleId = useGeneratedHtmlId();
  const checkboxId = useGeneratedHtmlId();
  const trimmedName = name.trim();
  const isInvalid = isSubmitted && trimmedName.length === 0;

  const save = useCallback(() => {
    setIsSubmitted(true);
    if (trimmedName.length > 0) {
      onSave({ name: trimmedName, replaceState: !isEdit || replaceState });
    }
  }, [isEdit, onSave, replaceState, trimmedName]);

  // Enter in the name field submits the form; the Save button calls `save` directly.
  const onSubmit = useCallback(
    (event: React.FormEvent) => {
      event.preventDefault();
      save();
    },
    [save]
  );

  return (
    <EuiModal onClose={onCancel} aria-labelledby={titleId} data-test-subj="alertzeroViewModal">
      <EuiModalHeader>
        <EuiModalHeaderTitle id={titleId}>
          {isEdit ? VIEWS.editModalTitle : VIEWS.saveModalTitle}
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiForm component="form" onSubmit={onSubmit}>
          <EuiFormRow
            label={VIEWS.nameLabel}
            helpText={isEdit ? undefined : VIEWS.saveHelp}
            isInvalid={isInvalid}
            error={isInvalid ? VIEWS.nameRequired : undefined}
            fullWidth
          >
            <EuiFieldText
              fullWidth
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={MAX_VIEW_NAME_LENGTH}
              isInvalid={isInvalid}
              data-test-subj="alertzeroViewModalName"
            />
          </EuiFormRow>
          {isEdit && canReplaceState && (
            <EuiFormRow fullWidth>
              <EuiCheckbox
                id={checkboxId}
                label={VIEWS.replaceState}
                checked={replaceState}
                onChange={(event) => setReplaceState(event.target.checked)}
                data-test-subj="alertzeroViewModalReplaceState"
              />
            </EuiFormRow>
          )}
        </EuiForm>
      </EuiModalBody>
      <EuiModalFooter>
        <EuiButtonEmpty onClick={onCancel}>{VIEWS.cancel}</EuiButtonEmpty>
        <EuiButton onClick={save} fill isLoading={isSaving} data-test-subj="alertzeroViewModalSave">
          {VIEWS.save}
        </EuiButton>
      </EuiModalFooter>
    </EuiModal>
  );
};
