/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCheckbox, EuiSpacer, useGeneratedHtmlId } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';

interface DiscardDestinationWarningProps {
  sourceNames: readonly string[];
  isAcknowledged: boolean;
  onAcknowledgedChange: (isAcknowledged: boolean) => void;
  calloutTestSubj: string;
  checkboxTestSubj: string;
}

/** Tells the user which sources may lose records to Discard and asks them to confirm it. */
export const DiscardDestinationWarning = ({
  sourceNames,
  isAcknowledged,
  onAcknowledgedChange,
  calloutTestSubj,
  checkboxTestSubj,
}: DiscardDestinationWarningProps) => {
  const checkboxId = useGeneratedHtmlId({ prefix: 'streamsDiscardAcknowledge' });

  return (
    <KbnWarningCallout
      size="s"
      title={i18n.translate('xpack.streams.discardWarning.title', {
        defaultMessage: 'Records sent to Discard are permanently dropped',
      })}
      text={i18n.translate('xpack.streams.discardWarning.description', {
        defaultMessage:
          'These sources have a path to Discard. Other copies may still reach their destinations.',
      })}
      data-test-subj={calloutTestSubj}
    >
      <ul>
        {sourceNames.map((name) => (
          <li key={name}>{name}</li>
        ))}
      </ul>
      <EuiSpacer size="s" />
      <EuiCheckbox
        id={checkboxId}
        checked={isAcknowledged}
        onChange={(event) => onAcknowledgedChange(event.target.checked)}
        label={i18n.translate('xpack.streams.discardWarning.acknowledge', {
          defaultMessage: 'I understand that Discard permanently drops the records it receives.',
        })}
        data-test-subj={checkboxTestSubj}
      />
    </KbnWarningCallout>
  );
};
