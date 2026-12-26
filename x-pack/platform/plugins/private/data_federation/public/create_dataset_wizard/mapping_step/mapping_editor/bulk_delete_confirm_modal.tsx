/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiConfirmModal, EuiOverlayMask, EuiText, useGeneratedHtmlId } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { createDatasetWizardStrings } from '../../create_dataset_wizard_i18n';

export interface BulkDeleteConfirmModalProps {
  fieldNames: readonly string[];
  /** A fixed schema exposes only the mapped fields, so deleting a mapping removes the field from queries. */
  isFixedSchema: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Confirms removing mapped fields; names the field for a single one and only counts several. */
export const BulkDeleteConfirmModal = ({
  fieldNames,
  isFixedSchema,
  onCancel,
  onConfirm,
}: BulkDeleteConfirmModalProps) => {
  const titleId = useGeneratedHtmlId({ prefix: 'confirmBulkRemoveFieldsTitle' });
  const count = fieldNames.length;

  return (
    <EuiOverlayMask>
      <EuiConfirmModal
        title={i18n.translate('xpack.dataFederation.mappingEditor.confirmBulkRemoveTitle', {
          defaultMessage: 'Delete fields',
        })}
        titleProps={{ id: titleId }}
        aria-labelledby={titleId}
        onCancel={onCancel}
        onConfirm={onConfirm}
        cancelButtonText={i18n.translate(
          'xpack.dataFederation.mappingEditor.confirmBulkRemoveCancelButtonText',
          { defaultMessage: 'Cancel' }
        )}
        confirmButtonText={i18n.translate(
          'xpack.dataFederation.mappingEditor.confirmBulkRemoveConfirmButtonText',
          { defaultMessage: 'Delete' }
        )}
        confirmButtonDisabled={count === 0}
        buttonColor="danger"
        defaultFocusedButton="cancel"
        data-test-subj="dataFederationMappingEditorConfirmBulkRemoveModal"
      >
        <EuiText size="s">
          <p data-test-subj="dataFederationMappingEditorConfirmBulkRemovePrompt">
            {count === 1
              ? createDatasetWizardStrings.confirmBulkRemoveSingleFieldPrompt(fieldNames[0])
              : createDatasetWizardStrings.confirmBulkRemovePrompt(count)}
          </p>
          <p data-test-subj="dataFederationMappingEditorConfirmBulkRemoveNote">
            {isFixedSchema
              ? createDatasetWizardStrings.confirmBulkRemoveNoteFixed
              : createDatasetWizardStrings.confirmBulkRemoveNoteInferred}
          </p>
        </EuiText>
      </EuiConfirmModal>
    </EuiOverlayMask>
  );
};
