/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButton, EuiToolTip } from '@elastic/eui';
import React from 'react';
import { i18n } from '@kbn/i18n';
import type { OnDeviceModel } from './use_on_device_model';

/**
 * Starts the on-device model's one-time download. It is the click the browser asks for, and
 * it shows only while there is something to download.
 */
export const SemanticZoomEnableButton = ({ model }: { model: OnDeviceModel }) => {
  const { availability, progress, enable } = model;
  if (availability !== 'downloadable' && availability !== 'downloading') return null;
  const isDownloading = availability === 'downloading';

  return (
    <EuiToolTip
      content={i18n.translate('workflows.semanticZoom.enableTooltip', {
        defaultMessage:
          'Downloads the browser’s on-device model once. It tags steps on this device, so no workflow data leaves it. Until then, steps are tagged by simple rules.',
      })}
    >
      <EuiButton
        size="s"
        iconType="sparkles"
        isLoading={isDownloading}
        isDisabled={isDownloading}
        onClick={enable}
        data-test-subj="workflowSemanticZoomEnable"
      >
        {isDownloading
          ? i18n.translate('workflows.semanticZoom.downloading', {
              defaultMessage: 'Downloading model… {percent}%',
              values: { percent: Math.round((progress ?? 0) * 100) },
            })
          : i18n.translate('workflows.semanticZoom.enable', {
              defaultMessage: 'Enable smart zoom',
            })}
      </EuiButton>
    </EuiToolTip>
  );
};
