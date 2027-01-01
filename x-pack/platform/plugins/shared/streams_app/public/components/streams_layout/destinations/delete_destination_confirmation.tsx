/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiConfirmModal, EuiSpacer, useGeneratedHtmlId } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { DiscardDestinationWarning } from '../discard_destination_warning';

interface DeleteDestinationConfirmationProps {
  destinationName: string;
  mapRemovalName?: string;
  /** Sources that would send records to Discard once the destination is gone. */
  discardSources?: ReadonlyArray<{ id: string; name: string }>;
  onCancel: () => void;
  onConfirm: () => void;
}

export const DeleteDestinationConfirmation = ({
  destinationName,
  mapRemovalName,
  discardSources = [],
  onCancel,
  onConfirm,
}: DeleteDestinationConfirmationProps) => {
  const titleId = useGeneratedHtmlId({ prefix: 'streamsDeleteDestinationTitle' });
  const [isDiscardAcknowledged, setIsDiscardAcknowledged] = useState(false);
  const needsAcknowledgement = discardSources.length > 0 && !isDiscardAcknowledged;

  return (
    <EuiConfirmModal
      aria-labelledby={titleId}
      title={i18n.translate('xpack.streams.destinations.deleteDestinationConfirmTitle', {
        defaultMessage: 'Delete {destinationName}?',
        values: { destinationName },
      })}
      titleProps={{ id: titleId }}
      onCancel={onCancel}
      onConfirm={() => {
        if (!needsAcknowledgement) {
          onConfirm();
        }
      }}
      confirmButtonDisabled={needsAcknowledgement}
      cancelButtonText={i18n.translate('xpack.streams.destinations.deleteCancelButtonLabel', {
        defaultMessage: 'Cancel',
      })}
      confirmButtonText={i18n.translate(
        'xpack.streams.destinations.deleteDestinationConfirmButtonLabel',
        { defaultMessage: 'Delete destination' }
      )}
      buttonColor="danger"
    >
      {mapRemovalName !== undefined
        ? i18n.translate('xpack.streams.destinations.deleteDestinationMapConfirmDescription', {
            defaultMessage:
              'Removes {name} from the map. Changes take effect when you save the map.',
            values: { name: mapRemovalName },
          })
        : i18n.translate('xpack.streams.destinations.deleteDestinationConfirmDescription', {
            defaultMessage: 'This permanently removes the destination from the streams unit.',
          })}
      {discardSources.length > 0 && (
        <>
          <EuiSpacer size="m" />
          <DiscardDestinationWarning
            sources={discardSources}
            isAcknowledged={isDiscardAcknowledged}
            onAcknowledgedChange={setIsDiscardAcknowledged}
            calloutTestSubj="streamsDeleteDestinationDiscard"
            checkboxTestSubj="streamsDeleteDestinationDiscardAcknowledge"
          />
        </>
      )}
    </EuiConfirmModal>
  );
};
