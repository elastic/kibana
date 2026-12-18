/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlyout } from '@elastic/eui';
import type { LocatorParams } from '@kbn/reporting-common/types';
import type { ReportTypeData, ScheduledReport } from '../../types';
import { ScheduledReportForm } from './scheduled_report_form';

export interface ScheduledReportFlyoutProps {
  scheduledReport: Partial<ScheduledReport>;
  availableReportTypes?: ReportTypeData[];
  locatorParams?: LocatorParams[];
  openInApp?: () => void;
  onClose: () => void;
}

export const ViewScheduledReportFlyout = ({
  scheduledReport,
  availableReportTypes,
  locatorParams,
  openInApp,
  onClose,
}: ScheduledReportFlyoutProps) => {
  return (
    <EuiFlyout
      size="m"
      maxWidth={500}
      paddingSize="l"
      ownFocus={true}
      onClose={onClose}
      data-test-subj="viewScheduledReportFlyout"
      aria-label="viewScheduledReportFlyout"
    >
      <ScheduledReportForm
        scheduledReport={scheduledReport}
        locatorParams={locatorParams}
        openInApp={openInApp}
        onClose={onClose}
        availableReportTypes={availableReportTypes}
        readOnly
      />
    </EuiFlyout>
  );
};
