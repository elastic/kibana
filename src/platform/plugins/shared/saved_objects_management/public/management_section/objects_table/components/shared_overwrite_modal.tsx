/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import {
  EuiConfirmModal,
  EUI_MODAL_CANCEL_BUTTON,
  EuiText,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { SavedObjectManagementTypeInfo } from '../../../../common/types';
import type { FailedImportConflict } from '../../../lib/resolve_import_errors';
import { getDefaultTitle } from '../../../lib';

const MAX_LISTED_OBJECTS = 10;

export interface SharedOverwriteModalProps {
  conflicts: FailedImportConflict[];
  onFinish: (overwrite: boolean) => void;
  allowedTypes: SavedObjectManagementTypeInfo[];
}

export const SharedOverwriteModal = ({
  conflicts,
  onFinish,
  allowedTypes,
}: SharedOverwriteModalProps) => {
  const confirmModalTitleId = useGeneratedHtmlId();
  const count = conflicts.length;
  const listedConflicts = conflicts.slice(0, MAX_LISTED_OBJECTS);
  const unlistedCount = count - listedConflicts.length;

  const getTypeDisplayName = (type: string) =>
    allowedTypes.find(({ name }) => name === type)?.displayName ?? type;

  return (
    <EuiConfirmModal
      aria-labelledby={confirmModalTitleId}
      titleProps={{ id: confirmModalTitleId }}
      title={i18n.translate('savedObjectsManagement.objectsTable.sharedOverwriteModal.title', {
        defaultMessage:
          '{count, plural, one {Overwrite shared object?} other {Overwrite # shared objects?}}',
        values: { count },
      })}
      cancelButtonText={i18n.translate(
        'savedObjectsManagement.objectsTable.sharedOverwriteModal.cancelButtonText',
        {
          defaultMessage: '{count, plural, one {Skip this object} other {Skip these objects}}',
          values: { count },
        }
      )}
      confirmButtonText={i18n.translate(
        'savedObjectsManagement.objectsTable.sharedOverwriteModal.overwriteButtonText',
        { defaultMessage: 'Overwrite' }
      )}
      buttonColor="danger"
      onCancel={() => onFinish(false)}
      onConfirm={() => onFinish(true)}
      defaultFocusedButton={EUI_MODAL_CANCEL_BUTTON}
      maxWidth="500px"
      data-test-subj="importSavedObjectsSharedOverwriteModal"
    >
      <p>
        {i18n.translate('savedObjectsManagement.objectsTable.sharedOverwriteModal.body', {
          defaultMessage:
            '{count, plural, one {This object has been shared to other spaces. Overwriting it will affect all spaces where it was shared.} other {These objects have been shared to other spaces. Overwriting them will affect all spaces where they were shared.}}',
          values: { count },
        })}
      </p>
      <EuiText size="s">
        <ul>
          {listedConflicts.map(({ obj }) => (
            <li key={`${obj.type}:${obj.id}`}>
              {obj.meta.title || getDefaultTitle(obj)} ({getTypeDisplayName(obj.type)})
            </li>
          ))}
        </ul>
        {unlistedCount > 0 && (
          <p>
            {i18n.translate(
              'savedObjectsManagement.objectsTable.sharedOverwriteModal.moreObjects',
              {
                defaultMessage:
                  'And {unlistedCount, plural, one {# more object} other {# more objects}}.',
                values: { unlistedCount },
              }
            )}
          </p>
        )}
      </EuiText>
    </EuiConfirmModal>
  );
};
