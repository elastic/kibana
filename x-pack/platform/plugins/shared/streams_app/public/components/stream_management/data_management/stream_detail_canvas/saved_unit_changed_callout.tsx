/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';

interface SavedUnitChangedCalloutProps {
  hasUnsavedChanges: boolean;
  isBusy: boolean;
  onReload: () => void;
}

export function SavedUnitChangedCallout({
  hasUnsavedChanges,
  isBusy,
  onReload,
}: SavedUnitChangedCalloutProps) {
  return (
    <KbnWarningCallout
      announceOnMount
      size="s"
      title={i18n.translate('xpack.streams.canvas.savedUnitChangedCallout.title', {
        defaultMessage: 'The saved Map has changed',
      })}
      text={
        hasUnsavedChanges
          ? i18n.translate('xpack.streams.canvas.savedUnitChangedCallout.unsavedText', {
              defaultMessage:
                'Your changes are based on an older version. Reloading discards them.',
            })
          : i18n.translate('xpack.streams.canvas.savedUnitChangedCallout.text', {
              defaultMessage: 'Reload the Map to see the latest saved version.',
            })
      }
      actionProps={{
        primary: {
          children: i18n.translate('xpack.streams.canvas.savedUnitChangedCallout.reloadButton', {
            defaultMessage: 'Reload Map',
          }),
          onClick: () => onReload(),
          isDisabled: isBusy,
          'data-test-subj': 'streamsCanvasSavedUnitChangedReload',
        },
      }}
      data-test-subj="streamsCanvasSavedUnitChanged"
    />
  );
}
