/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiButton } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { OverviewFilterOptions } from '../../../../common/overview_filters';
import type { ReportType } from '../../../../common/types/scheduled_reports';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, REPORTS_EBT_ELEMENTS } from '../../../ebt_constants';
import { ScheduleReportFlyout } from './schedule_report_flyout';

const SCHEDULE_LABEL = i18n.translate('xpack.digitalExperience.reports.scheduleReportButton', {
  defaultMessage: 'Schedule report',
});

/** Opens the schedule report flyout prefilled for this report, environment, and filters. */
export function ScheduleReportButton({
  serviceName,
  reportType,
  environment,
  environments,
  filters,
  kuery,
  filterOptions,
  dataTestSubj = 'digitalExperienceScheduleReport',
  ebtElement = REPORTS_EBT_ELEMENTS.SCHEDULED_REPORT_CREATE,
}: {
  serviceName: string;
  reportType: ReportType;
  environment?: string;
  environments?: string[];
  filters?: string;
  kuery?: string;
  filterOptions?: OverviewFilterOptions;
  dataTestSubj?: string;
  ebtElement?: string;
}) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <EuiButton
        size="s"
        iconType="calendar"
        data-test-subj={dataTestSubj}
        {...getEbtProps({
          action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SCHEDULE_REPORT,
          element: ebtElement,
        })}
        onClick={() => setIsOpen(true)}
      >
        {SCHEDULE_LABEL}
      </EuiButton>
      {isOpen && (
        <ScheduleReportFlyout
          serviceName={serviceName}
          reportType={reportType}
          defaultEnvironment={environment}
          environments={environments}
          defaultFilters={filters}
          defaultKuery={kuery}
          filterOptions={filterOptions}
          onClose={() => setIsOpen(false)}
        />
      )}
    </>
  );
}
