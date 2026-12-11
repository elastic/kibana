/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiConfirmModal, EuiOverlayMask, EuiText, useGeneratedHtmlId } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';

export interface BulkDeleteConfirmModalProps {
  fieldNames: readonly string[];
  onCancel: () => void;
  onConfirm: () => void;
}

// Long selections, such as after importing a whole schema, scroll instead of growing the modal.
const fieldListStyles = css`
  max-block-size: 200px;
  overflow-y: auto;
`;

/** Confirms removing several mapped fields at once, like the delete confirmation of the tables. */
export const BulkDeleteConfirmModal = ({
  fieldNames,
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
          <p>
            {i18n.translate('xpack.dataFederation.mappingEditor.confirmBulkRemovePrompt', {
              defaultMessage:
                'Are you sure you want to delete the mappings for {count, plural, one {# field} other {# fields}}?',
              values: { count },
            })}
          </p>
          <div css={fieldListStyles}>
            <ul>
              {fieldNames.map((name) => (
                <li key={name}>
                  <strong>{name}</strong>
                </li>
              ))}
            </ul>
          </div>
          <p>
            {i18n.translate('xpack.dataFederation.mappingEditor.confirmBulkRemoveNote', {
              defaultMessage: 'Fields without a mapping are still inferred at query time.',
            })}
          </p>
        </EuiText>
      </EuiConfirmModal>
    </EuiOverlayMask>
  );
};
