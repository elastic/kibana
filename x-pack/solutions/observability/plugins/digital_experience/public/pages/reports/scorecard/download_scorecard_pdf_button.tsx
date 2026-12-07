/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButton } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, REPORTS_EBT_ELEMENTS } from '../../../ebt_constants';
import { useDownloadScorecardPdf } from './use_download_scorecard_pdf';

const DOWNLOAD_LABEL = i18n.translate('xpack.digitalExperience.reports.scorecard.downloadPdf', {
  defaultMessage: 'Download PDF',
});

/** Downloads the scorecard on the page as a PDF, once it has loaded. */
export function DownloadScorecardPdfButton({
  serviceName,
  isDisabled,
}: {
  serviceName: string;
  isDisabled: boolean;
}) {
  const { download, isDownloading } = useDownloadScorecardPdf(serviceName);

  return (
    <EuiButton
      size="s"
      iconType="download"
      data-test-subj="digitalExperienceScorecardDownloadPdf"
      {...getEbtProps({
        action: DIGITAL_EXPERIENCE_EBT_ACTIONS.DOWNLOAD_REPORT_PDF,
        element: REPORTS_EBT_ELEMENTS.SCORECARD_DOWNLOAD_PDF,
      })}
      isLoading={isDownloading}
      isDisabled={isDisabled}
      onClick={download}
    >
      {DOWNLOAD_LABEL}
    </EuiButton>
  );
}
