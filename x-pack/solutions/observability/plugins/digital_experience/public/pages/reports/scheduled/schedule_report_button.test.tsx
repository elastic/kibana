/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { ReportType } from '../../../../common/types/scheduled_reports';
import { ScheduleReportButton } from './schedule_report_button';

jest.mock('./schedule_report_flyout', () => ({
  ScheduleReportFlyout: ({
    serviceName,
    reportType,
    defaultEnvironment,
    environments,
    onClose,
  }: {
    serviceName: string;
    reportType?: ReportType;
    defaultEnvironment?: string;
    environments?: string[];
    onClose: () => void;
  }) => (
    <div data-test-subj="mockFlyout">
      <span>{`${serviceName}|${reportType ?? ''}|${defaultEnvironment ?? ''}|${(environments ?? []).join(',')}`}</span>
      <button onClick={onClose}>close</button>
    </div>
  ),
}));

describe('ScheduleReportButton', () => {
  it('opens and closes the schedule report flyout with report context', () => {
    render(
      <I18nProvider>
        <EuiProvider>
          <ScheduleReportButton
            serviceName="shop"
            reportType="scorecard"
            environment="production"
            environments={['production', 'staging']}
            dataTestSubj="digitalExperienceScorecardSchedule"
          />
        </EuiProvider>
      </I18nProvider>
    );

    expect(screen.queryByTestId('mockFlyout')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('digitalExperienceScorecardSchedule'));
    expect(screen.getByTestId('mockFlyout')).toHaveTextContent(
      'shop|scorecard|production|production,staging'
    );

    fireEvent.click(screen.getByText('close'));
    expect(screen.queryByTestId('mockFlyout')).not.toBeInTheDocument();
  });
});
