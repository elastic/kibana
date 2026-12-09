/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { ENVIRONMENT_NOT_DEFINED_VALUE } from '@kbn/apm-types';
import { I18nProvider } from '@kbn/i18n-react';
import {
  DIGITAL_EXPERIENCE_FEATURE_ID,
  DIGITAL_EXPERIENCE_UI_PRIVILEGES,
} from '../../../../common/feature';
import type { ScheduledReport } from '../../../../common/types/scheduled_reports';
import { useFormatters } from '../../../hooks/use_formatters';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { useQueryParam } from '../../../hooks/use_query_param';
import { ScheduledReports } from './scheduled_reports_table';
import { useScheduledReportActions } from './use_scheduled_report_actions';
import { useScheduledReports } from './use_scheduled_reports';

jest.mock('./use_scheduled_reports');
jest.mock('./use_scheduled_report_actions');
jest.mock('../../../hooks/use_formatters');
jest.mock('../../../hooks/use_kibana_services');
jest.mock('../../../hooks/use_query_param');
jest.mock('./schedule_report_flyout', () => ({
  ScheduleReportFlyout: ({
    serviceName,
    report,
    onClose,
    onSaved,
  }: {
    serviceName: string;
    report?: ScheduledReport;
    onClose: () => void;
    onSaved?: () => void;
  }) => (
    <div data-test-subj="mockScheduleFlyout">
      <span>{report ? `edit:${report.id}` : `create:${serviceName}`}</span>
      <button onClick={() => onSaved?.()}>save</button>
      <button onClick={onClose}>close</button>
    </div>
  ),
}));

const REPORT: ScheduledReport = {
  id: 'system-digital-experience-scorecard-report-1',
  reportType: 'scorecard',
  serviceName: 'shop',
  name: 'Weekly scorecard: shop',
  environment: 'production',
  lookbackDays: 7,
  schedule: { frequency: 'WEEKLY', weekday: 'MO', hour: 9, minute: 0, timeZone: 'UTC' },
  connectorId: 'email-1',
  recipients: ['team@example.com'],
  enabled: true,
  lastRun: { status: 'completed', startedAt: '2026-11-23T09:00:00.000Z' },
};

const refresh = jest.fn();
const patchReport = jest.fn();
const removeReport = jest.fn();
const actions = { setEnabled: jest.fn(), run: jest.fn(), remove: jest.fn() };

const addWarningToast = jest.fn();

const setCapabilities = (canManage: boolean, canExecuteActions = canManage) => {
  jest.mocked(useKibanaServices).mockReturnValue({
    notifications: { toasts: { addWarning: addWarningToast } },
    application: {
      capabilities: {
        [DIGITAL_EXPERIENCE_FEATURE_ID]: {
          [DIGITAL_EXPERIENCE_UI_PRIVILEGES.show]: true,
          [DIGITAL_EXPERIENCE_UI_PRIVILEGES.save]: canManage,
        },
        actions: {
          show: canExecuteActions,
          execute: canExecuteActions,
        },
      },
    },
  } as never);
};

const mockScheduledReports = (overrides: Partial<ReturnType<typeof useScheduledReports>> = {}) => {
  jest.mocked(useScheduledReports).mockReturnValue({
    available: true,
    reports: [REPORT],
    isLoading: false,
    error: undefined,
    refresh,
    patchReport,
    removeReport,
    ...overrides,
  });
};

const renderTable = () =>
  render(
    <I18nProvider>
      <EuiProvider>
        <ScheduledReports serviceName="shop" />
      </EuiProvider>
    </I18nProvider>
  );

const setScheduleParam = jest.fn();

const mockScheduleParam = (value?: string) =>
  jest.mocked(useQueryParam).mockReturnValue({ value, setValue: setScheduleParam } as never);

describe('ScheduledReports', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockScheduleParam();
    setCapabilities(true);
    jest.mocked(useFormatters).mockReturnValue({
      formatDate: (value: string | number) => `date(${value})`,
    } as never);
    jest.mocked(useScheduledReportActions).mockReturnValue(actions);
    mockScheduledReports();
  });

  it('hides the section while availability is unknown or when Workflows is unavailable', () => {
    mockScheduledReports({ available: undefined, reports: undefined, isLoading: true });
    const { rerender } = renderTable();
    expect(screen.queryByTestId('digitalExperienceScheduledReports')).not.toBeInTheDocument();

    mockScheduledReports({ available: false, reports: [] });
    rerender(
      <I18nProvider>
        <EuiProvider>
          <ScheduledReports serviceName="shop" />
        </EuiProvider>
      </I18nProvider>
    );
    expect(screen.queryByTestId('digitalExperienceScheduledReports')).not.toBeInTheDocument();
  });

  it('shows the error prompt when loading fails before availability is known', () => {
    mockScheduledReports({
      available: undefined,
      reports: undefined,
      error: new Error('boom'),
    });

    renderTable();

    expect(screen.getByTestId('digitalExperienceScheduledReportsError')).toBeInTheDocument();
  });

  it('renders schedule details and opens the flyout to create or edit', () => {
    renderTable();

    expect(screen.getByTestId('digitalExperienceScheduledReportName')).toHaveTextContent(
      'Weekly scorecard: shop'
    );
    expect(screen.getByText('production')).toBeInTheDocument();
    expect(screen.getByText('Weekly on Mon at 09:00 UTC')).toBeInTheDocument();
    expect(screen.getByText('team@example.com')).toBeInTheDocument();
    expect(screen.getByText('Completed')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('digitalExperienceScheduledReportsCreate'));
    expect(screen.getByTestId('mockScheduleFlyout')).toHaveTextContent('create:shop');

    fireEvent.click(within(screen.getByTestId('mockScheduleFlyout')).getByText('close'));
    fireEvent.click(screen.getByTestId('digitalExperienceScheduledReportEdit'));
    expect(screen.getByTestId('mockScheduleFlyout')).toHaveTextContent(`edit:${REPORT.id}`);
  });

  it('runs, toggles, and deletes reports after confirmation', async () => {
    actions.run.mockResolvedValue(undefined);
    actions.setEnabled.mockResolvedValue(undefined);
    actions.remove.mockResolvedValue(undefined);
    renderTable();

    fireEvent.click(screen.getByTestId('digitalExperienceScheduledReportRun'));
    await waitFor(() => expect(actions.run).toHaveBeenCalledWith(REPORT));

    fireEvent.click(screen.getByTestId('euiCollapsedItemActionsButton'));
    fireEvent.click(screen.getByTestId('digitalExperienceScheduledReportToggle'));
    await waitFor(() => expect(actions.setEnabled).toHaveBeenCalledWith(REPORT, false));

    fireEvent.click(screen.getByTestId('euiCollapsedItemActionsButton'));
    fireEvent.click(screen.getByTestId('digitalExperienceScheduledReportDelete'));
    const modal = screen.getByTestId('digitalExperienceScheduledReportDeleteModal');
    fireEvent.click(within(modal).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(actions.remove).toHaveBeenCalledWith(REPORT));
    await waitFor(() =>
      expect(
        screen.queryByTestId('digitalExperienceScheduledReportDeleteModal')
      ).not.toBeInTheDocument()
    );
  });

  it('disables Run now for a disabled schedule', () => {
    mockScheduledReports({ reports: [{ ...REPORT, enabled: false }] });

    renderTable();

    expect(screen.getByTestId('digitalExperienceScheduledReportRun')).toHaveAttribute(
      'aria-disabled',
      'true'
    );
  });

  it('hides management buttons and row actions for read-only users', () => {
    setCapabilities(false);
    renderTable();

    expect(screen.queryByTestId('digitalExperienceScheduledReportsCreate')).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceScheduledReportEdit')).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceScheduledReportDelete')).not.toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceScheduledReportsRefresh')).toBeInTheDocument();
  });

  it('keeps Disable and Delete available for report managers without Actions privileges', () => {
    setCapabilities(true, false);
    renderTable();

    expect(screen.queryByTestId('digitalExperienceScheduledReportsCreate')).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceScheduledReportEdit')).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceScheduledReportRun')).not.toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceScheduledReportToggle')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceScheduledReportDelete')).toBeInTheDocument();
  });

  it('refreshes the scheduled reports list when Refresh is clicked', () => {
    renderTable();

    fireEvent.click(screen.getByTestId('digitalExperienceScheduledReportsRefresh'));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('does not open the edit flyout from the report name while a row action is pending', async () => {
    let resolveToggle!: () => void;
    actions.setEnabled.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveToggle = resolve;
      })
    );
    renderTable();

    fireEvent.click(screen.getByTestId('euiCollapsedItemActionsButton'));
    fireEvent.click(screen.getByTestId('digitalExperienceScheduledReportToggle'));

    const nameLink = screen.getByTestId('digitalExperienceScheduledReportName');
    expect(nameLink).toBeDisabled();
    fireEvent.click(nameLink);
    expect(screen.queryByTestId('mockScheduleFlyout')).not.toBeInTheDocument();

    resolveToggle();
    await waitFor(() => expect(nameLink).not.toBeDisabled());
  });

  it('omits the timestamp when a pending execution has no startedAt', () => {
    mockScheduledReports({
      reports: [{ ...REPORT, lastRun: { status: 'pending', startedAt: '' } }],
    });

    renderTable();

    expect(screen.getByText('Pending')).toBeInTheDocument();
    expect(screen.queryByText(/date\(/)).not.toBeInTheDocument();
  });

  it('formats APM environment sentinels, waiting statuses, and overflowing recipients', () => {
    mockScheduledReports({
      reports: [
        {
          ...REPORT,
          environment: ENVIRONMENT_NOT_DEFINED_VALUE,
          recipients: ['a@example.com', 'b@example.com', 'c@example.com'],
          lastRun: { status: 'waiting_for_input', startedAt: '2026-11-23T09:00:00.000Z' },
        },
      ],
    });

    renderTable();

    expect(screen.getByText('Not defined')).toBeInTheDocument();
    expect(screen.getByText('Waiting for input')).toBeInTheDocument();
    expect(screen.getByText('a@example.com (+2)')).toBeInTheDocument();
  });

  it('lists every channel of a report that is delivered to more than one', () => {
    mockScheduledReports({
      reports: [
        {
          ...REPORT,
          slack: {
            connectorId: 'slack2-1',
            connectorTypeId: '.slack2',
            channel: 'C0123456789',
            connectorName: 'Slack workspace',
          },
          teams: { connectorId: 'teams-1', connectorName: 'Ops Teams' },
        },
      ],
    });

    renderTable();

    const delivery = screen.getByTestId('scheduledReportDelivery');
    expect(delivery).toHaveTextContent('Email team@example.com');
    expect(delivery).toHaveTextContent('Slack C0123456789');
    expect(delivery).toHaveTextContent('Microsoft Teams Ops Teams');
  });

  it('shows a report that only posts to Slack by its channel, with no recipients', () => {
    mockScheduledReports({
      reports: [
        {
          ...REPORT,
          connectorId: undefined,
          recipients: [],
          slack: { connectorId: 'slack-1', connectorTypeId: '.slack', connectorName: 'Ops hook' },
        },
      ],
    });

    renderTable();

    expect(screen.getByTestId('scheduledReportDelivery')).toHaveTextContent('Slack Ops hook');
  });

  it('says when a report is sent only when something got worse', () => {
    mockScheduledReports({ reports: [{ ...REPORT, onlyOnRegression: true }] });

    renderTable();

    expect(screen.getByTestId('scheduledReportOnlyOnRegression')).toHaveTextContent(
      'Only when something got worse'
    );
  });

  it('does not add a note to a report that is sent every time', () => {
    renderTable();

    expect(screen.queryByTestId('scheduledReportOnlyOnRegression')).not.toBeInTheDocument();
  });

  describe('the link at the end of a report', () => {
    it('opens the flyout of the scheduled report it names, and drops the param', async () => {
      mockScheduleParam(REPORT.id);

      renderTable();

      expect(await screen.findByText(`edit:${REPORT.id}`)).toBeInTheDocument();
      expect(setScheduleParam).toHaveBeenCalledWith(undefined);
    });

    it('waits for the reports to load before it looks for the report', () => {
      mockScheduleParam(REPORT.id);
      mockScheduledReports({ reports: [], isLoading: true });

      renderTable();

      expect(screen.queryByTestId('mockScheduleFlyout')).not.toBeInTheDocument();
      expect(setScheduleParam).not.toHaveBeenCalled();
    });

    it('opens nothing for a report that is gone, says so, and still drops the param', () => {
      mockScheduleParam('system-digital-experience-scorecard-report-deleted');

      renderTable();

      expect(screen.queryByTestId('mockScheduleFlyout')).not.toBeInTheDocument();
      expect(addWarningToast).toHaveBeenCalledWith(expect.stringContaining('no longer exists'));
      expect(setScheduleParam).toHaveBeenCalledWith(undefined);
    });

    it('does not open the flyout for someone who cannot schedule reports, and says why', () => {
      setCapabilities(false);
      mockScheduleParam(REPORT.id);

      renderTable();

      expect(screen.queryByTestId('mockScheduleFlyout')).not.toBeInTheDocument();
      expect(addWarningToast).toHaveBeenCalledWith(
        expect.stringContaining('do not have permission')
      );
      expect(setScheduleParam).toHaveBeenCalledWith(undefined);
    });

    it('does not warn when the report opens', async () => {
      mockScheduleParam(REPORT.id);

      renderTable();

      expect(await screen.findByText(`edit:${REPORT.id}`)).toBeInTheDocument();
      expect(addWarningToast).not.toHaveBeenCalled();
    });

    it('leaves the table alone without the param', () => {
      renderTable();

      expect(screen.queryByTestId('mockScheduleFlyout')).not.toBeInTheDocument();
      expect(addWarningToast).not.toHaveBeenCalled();
      expect(setScheduleParam).not.toHaveBeenCalled();
    });
  });

  it('shows a read-only empty state without prompting to schedule a report', () => {
    setCapabilities(false);
    mockScheduledReports({ reports: [] });

    renderTable();

    expect(screen.getByText('No scheduled reports for this application.')).toBeInTheDocument();
    expect(screen.queryByText(/Select Schedule report/)).not.toBeInTheDocument();
  });

  it('guards version updates, skips newer snapshots, and refreshes when toggle omits versions', () => {
    renderTable();
    const callbacks = jest.mocked(useScheduledReportActions).mock.calls[0][1];

    callbacks.onToggle?.(REPORT.id, false, 3, 2);
    const matchingUpdater = patchReport.mock.calls[0][1] as (
      report: ScheduledReport
    ) => Partial<ScheduledReport>;
    expect(matchingUpdater({ ...REPORT, version: 2 })).toEqual({ enabled: false, version: 3 });
    expect(matchingUpdater({ ...REPORT, version: 1 })).toEqual({ enabled: false });
    expect(matchingUpdater({ ...REPORT, enabled: true, version: 4 })).toEqual({});

    callbacks.onToggle?.(REPORT.id, false, undefined, undefined);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(patchReport).toHaveBeenCalledTimes(1);
  });

  it('shows a filters badge when a scheduled report has attribute filters or KQL', () => {
    mockScheduledReports({
      reports: [
        {
          ...REPORT,
          filters:
            '!((meta:(alias:!n,disabled:!f,key:device,negate:!f,params:(query:Mobile),type:phrase)))',
          kuery: 'user_agent.name : "Chrome"',
        },
      ],
    });

    renderTable();

    expect(screen.getByTestId('digitalExperienceScheduledReportFilters')).toHaveTextContent(
      '2 filters'
    );
  });
});
