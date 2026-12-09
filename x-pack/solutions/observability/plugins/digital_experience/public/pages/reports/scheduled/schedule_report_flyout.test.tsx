/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { InvalidEmailReason } from '@kbn/actions-plugin/common';
import { ENVIRONMENT_NOT_DEFINED_VALUE } from '@kbn/apm-types';
import { I18nProvider } from '@kbn/i18n-react';
import {
  SCHEDULED_REPORTS_CREATE_ENDPOINT,
  SCHEDULED_REPORT_UPDATE_ENDPOINT,
  type DeliveryChannelConnectors,
  type ReportDeliveryChannel,
  type ScheduledReport,
} from '../../../../common/types/scheduled_reports';
import { useApiClient } from '../../../hooks/use_api_client';
import { useFormatters } from '../../../hooks/use_formatters';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { ScheduleReportFlyout, type ScheduleReportFlyoutProps } from './schedule_report_flyout';
import { useDeliveryConnectors } from './use_delivery_connectors';

jest.mock('../../../hooks/use_api_client');
jest.mock('../../../hooks/use_formatters');
jest.mock('../../../hooks/use_kibana_services');
jest.mock('./use_delivery_connectors');

const fetchMock = jest.fn();
const addSuccess = jest.fn();
const refreshConnectors = jest.fn();

const EXISTING_REPORT: ScheduledReport = {
  id: 'system-digital-experience-scorecard-report-1',
  reportType: 'scorecard',
  serviceName: 'shop',
  name: 'Monday checkout scorecard',
  environment: 'production',
  lookbackDays: 7,
  schedule: {
    frequency: 'WEEKLY',
    weekday: 'MO',
    hour: 9,
    minute: 0,
    timeZone: 'UTC',
  },
  connectorId: 'email-1',
  version: 3,
  connectorName: 'SMTP Primary',
  recipients: ['team@example.com'],
  enabled: true,
};

const noConnectors = (...connectorTypeIds: string[]): DeliveryChannelConnectors => ({
  enabled: connectorTypeIds.length > 0,
  connectorTypeIds,
  connectors: [],
});

// No channel has a connector, so a new schedule stays on email, its default channel.
const NO_CONNECTORS_ANYWHERE = {
  email: noConnectors('.email'),
  slack: noConnectors('.slack2'),
  teams: noConnectors('.teams'),
};

const mockConnectors = (
  overrides: {
    available?: boolean;
    isLoading?: boolean;
    error?: Error;
    channels?: Partial<Record<ReportDeliveryChannel, DeliveryChannelConnectors>>;
  } = {}
) => {
  const { channels, ...rest } = overrides;
  jest.mocked(useDeliveryConnectors).mockReturnValue({
    available: true,
    channels: {
      email: {
        enabled: true,
        connectorTypeIds: ['.email'],
        connectors: [
          { id: 'email-1', name: 'SMTP Primary', connectorTypeId: '.email' },
          { id: 'email-2', name: 'SMTP Backup', connectorTypeId: '.email' },
        ],
      },
      slack: {
        enabled: true,
        connectorTypeIds: ['.slack2', '.slack_api', '.slack'],
        connectors: [
          { id: 'slack2-1', name: 'Slack workspace', connectorTypeId: '.slack2' },
          { id: 'slack-api-1', name: 'Slack bot', connectorTypeId: '.slack_api' },
          { id: 'slack-1', name: 'Slack hook', connectorTypeId: '.slack' },
        ],
      },
      teams: {
        enabled: true,
        connectorTypeIds: ['.teams'],
        connectors: [{ id: 'teams-1', name: 'Ops Teams', connectorTypeId: '.teams' }],
      },
      ...channels,
    },
    isLoading: false,
    error: undefined,
    refresh: refreshConnectors,
    ...rest,
  });
};

const flyoutElement = (props: Partial<ScheduleReportFlyoutProps> = {}) => (
  <I18nProvider>
    <EuiProvider>
      <ScheduleReportFlyout
        serviceName="shop"
        environments={['production', 'staging']}
        onClose={jest.fn()}
        {...props}
      />
    </EuiProvider>
  </I18nProvider>
);

const renderFlyout = (props: Partial<ScheduleReportFlyoutProps> = {}) =>
  render(flyoutElement(props));

// A connector select is a super select: its control opens a list, whose options carry the test
// subject of the control and a suffix, `option-<connector id>` or `create-<connector type>`.
// The list closes after the pick, which the helpers wait for so the popover settles inside the test.
const chooseConnector = async (selectTestSubj: string, optionSuffix: string) => {
  const optionTestSubj = `${selectTestSubj}-${optionSuffix}`;
  fireEvent.click(screen.getByTestId(selectTestSubj));
  fireEvent.click(await screen.findByTestId(optionTestSubj));
  await waitFor(() => expect(screen.queryByTestId(optionTestSubj)).toBeNull());
};

/** What a connector select shows as chosen: its connector, or the prompt to pick one. */
const chosenConnectorLabel = (selectTestSubj: string) =>
  screen.getByTestId(selectTestSubj).textContent;

/** The labels of the options of a connector select, read from its open list. */
const connectorOptionLabels = async (selectTestSubj: string) => {
  const optionTestSubjs = new RegExp(`^${selectTestSubj}-(option|create)-`);
  fireEvent.click(screen.getByTestId(selectTestSubj));
  const options = await screen.findAllByTestId(optionTestSubjs);
  const labels = options.map(({ textContent }) => (textContent ?? '').replace(/ /g, ' ').trim());
  fireEvent.click(screen.getByTestId(selectTestSubj));
  await waitFor(() => expect(screen.queryAllByTestId(optionTestSubjs)).toHaveLength(0));
  return labels;
};

describe('ScheduleReportFlyout', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useApiClient).mockReturnValue({ fetch: fetchMock } as never);
    jest.mocked(useFormatters).mockReturnValue({ timeZone: 'Europe/Berlin' } as never);
    jest.mocked(useKibanaServices).mockReturnValue({
      application: {
        capabilities: {},
        getUrlForApp: jest.fn(
          (_appId: string, options?: { path?: string }) => `/app/management${options?.path ?? ''}`
        ),
      },
      notifications: { toasts: { addSuccess, addError: jest.fn() } },
    } as never);
    mockConnectors();
  });

  it('creates a scheduled report with selected cadence, connector, and recipients', async () => {
    const onClose = jest.fn();
    const onSaved = jest.fn();
    fetchMock.mockResolvedValue({
      ...EXISTING_REPORT,
      name: 'Weekly Scorecard: shop (production)',
    });

    renderFlyout({ defaultEnvironment: 'production', onClose, onSaved });

    const recipientsBox = screen.getByTestId('digitalExperienceScheduleReportRecipients');
    const recipientInput = within(recipientsBox).getByRole('combobox');
    fireEvent.change(recipientInput, { target: { value: 'alerts@example.com' } });
    fireEvent.keyDown(recipientInput, { key: 'Enter', code: 'Enter' });

    fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(SCHEDULED_REPORTS_CREATE_ENDPOINT, {
      params: {
        path: { serviceName: 'shop' },
        body: expect.objectContaining({
          reportType: 'scorecard',
          name: 'Weekly Scorecard: shop (production)',
          environment: 'production',
          lookbackDays: 7,
          connectorId: 'email-1',
          recipients: ['alerts@example.com'],
          enabled: true,
          schedule: expect.objectContaining({
            frequency: 'WEEKLY',
            weekday: 'MO',
            hour: 9,
            minute: 0,
            timeZone: 'Europe/Berlin',
          }),
        }),
      },
    });
    expect(addSuccess).toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('edits an existing scheduled report and switches frequency to monthly', async () => {
    const onClose = jest.fn();
    const onSaved = jest.fn();
    fetchMock.mockResolvedValue({ ...EXISTING_REPORT, name: 'Monthly summary' });

    renderFlyout({ report: EXISTING_REPORT, onClose, onSaved });

    fireEvent.change(screen.getByTestId('digitalExperienceScheduleReportName'), {
      target: { value: 'Monthly summary' },
    });
    fireEvent.change(screen.getByTestId('digitalExperienceScheduleReportFrequency'), {
      target: { value: 'MONTHLY' },
    });
    fireEvent.change(screen.getByTestId('digitalExperienceScheduleReportMonthday'), {
      target: { value: '15' },
    });
    fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(SCHEDULED_REPORT_UPDATE_ENDPOINT, {
      params: {
        path: { serviceName: 'shop', scheduleId: EXISTING_REPORT.id },
        body: expect.objectContaining({
          reportType: 'scorecard',
          name: 'Monthly summary',
          expectedVersion: 3,
          schedule: expect.objectContaining({
            frequency: 'MONTHLY',
            monthday: 15,
            hour: 9,
            minute: 0,
            timeZone: 'UTC',
          }),
        }),
      },
    });
    expect(onSaved).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('shows a warning callout and disables Save when no email connectors exist', () => {
    mockConnectors({ channels: NO_CONNECTORS_ANYWHERE });

    renderFlyout();

    expect(screen.getByTestId('digitalExperienceScheduleReportNoConnectors')).toBeInTheDocument();
    expect(
      screen.getByTestId('digitalExperienceScheduleReportFlyoutOpenConnectorsLink')
    ).toHaveAttribute('href', '/app/management/insightsAndAlerting/triggersActionsConnectors');
    expect(screen.getByTestId('digitalExperienceScheduleReportSave')).toBeDisabled();
  });

  it('shows a disabled-type warning without the Connectors link when .email is disabled', () => {
    mockConnectors({
      channels: { email: noConnectors(), slack: noConnectors(), teams: noConnectors() },
    });

    renderFlyout();

    expect(screen.getByTestId('digitalExperienceScheduleReportEmailDisabled')).toBeInTheDocument();
    expect(
      screen.queryByTestId('digitalExperienceScheduleReportFlyoutOpenConnectorsLink')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceScheduleReportSave')).toBeDisabled();
  });

  it('shows an unavailable warning and disables Save when Workflows is unavailable', () => {
    mockConnectors({
      available: false,
      channels: {
        email: noConnectors(),
        slack: noConnectors(),
        teams: noConnectors(),
      },
    });

    renderFlyout();

    expect(screen.getByTestId('digitalExperienceScheduleReportUnavailable')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceScheduleReportSave')).toBeDisabled();
  });

  it('keeps the flyout open and surfaces the HTTP response body message when saving fails', async () => {
    const onClose = jest.fn();
    const httpError = Object.assign(new Error('Bad Request'), {
      body: { message: 'This application already has 20 scheduled reports.' },
    });
    fetchMock.mockRejectedValue(httpError);

    renderFlyout({ report: EXISTING_REPORT, onClose });
    fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

    await waitFor(() =>
      expect(screen.getByTestId('digitalExperienceScheduleReportError')).toHaveTextContent(
        'This application already has 20 scheduled reports.'
      )
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps the environment text field editable when no known environments are passed', async () => {
    fetchMock.mockResolvedValue({ ...EXISTING_REPORT, environment: 'staging' });

    renderFlyout({ environments: undefined });

    const envInput = screen.getByTestId('digitalExperienceScheduleReportEnvironment');
    expect(envInput.tagName).toBe('INPUT');
    fireEvent.change(envInput, { target: { value: 's' } });
    expect(screen.getByTestId('digitalExperienceScheduleReportEnvironment').tagName).toBe('INPUT');
    fireEvent.change(envInput, { target: { value: 'staging' } });

    const recipientsBox = screen.getByTestId('digitalExperienceScheduleReportRecipients');
    const recipientInput = within(recipientsBox).getByRole('combobox');
    fireEvent.change(recipientInput, { target: { value: 'team@example.com' } });
    fireEvent.keyDown(recipientInput, { key: 'Enter', code: 'Enter' });

    fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      SCHEDULED_REPORTS_CREATE_ENDPOINT,
      expect.objectContaining({
        params: expect.objectContaining({
          body: expect.objectContaining({ environment: 'staging' }),
        }),
      })
    );
  });

  it('deduplicates recipients case-insensitively and preserves invalid input for correction', async () => {
    fetchMock.mockResolvedValue(EXISTING_REPORT);

    renderFlyout();

    const recipientsBox = screen.getByTestId('digitalExperienceScheduleReportRecipients');
    const recipientInput = within(recipientsBox).getByRole('combobox');

    fireEvent.change(recipientInput, { target: { value: 'not-an-email' } });
    fireEvent.keyDown(recipientInput, { key: 'Enter', code: 'Enter' });
    expect(screen.getByText('"not-an-email" is not a valid email address.')).toBeInTheDocument();
    expect(recipientInput).toHaveValue('not-an-email');

    fireEvent.change(recipientInput, { target: { value: 'Team@example.com, team@example.com' } });
    expect(
      screen.queryByText('"not-an-email" is not a valid email address.')
    ).not.toBeInTheDocument();
    fireEvent.keyDown(recipientInput, { key: 'Enter', code: 'Enter' });

    fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      SCHEDULED_REPORTS_CREATE_ENDPOINT,
      expect.objectContaining({
        params: expect.objectContaining({
          body: expect.objectContaining({ recipients: ['Team@example.com'] }),
        }),
      })
    );
  });

  it('keeps a typed environment selected when known environments load later', () => {
    const { rerender } = renderFlyout({ environments: undefined });

    fireEvent.change(screen.getByTestId('digitalExperienceScheduleReportEnvironment'), {
      target: { value: 'qa' },
    });

    rerender(
      <I18nProvider>
        <EuiProvider>
          <ScheduleReportFlyout
            serviceName="shop"
            environments={['production', 'staging']}
            onClose={jest.fn()}
          />
        </EuiProvider>
      </I18nProvider>
    );

    const envSelect = screen.getByTestId('digitalExperienceScheduleReportEnvironment');
    expect(envSelect.tagName).toBe('SELECT');
    expect(envSelect).toHaveValue('qa');
  });

  it('validates empty recipients before calling the API', () => {
    renderFlyout();

    fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText('Add at least one recipient email address.')).toBeInTheDocument();
  });

  it('sorts deprecated connectors last, marks them, and auto-selects a non-deprecated one', async () => {
    mockConnectors({
      channels: {
        email: {
          enabled: true,
          connectorTypeIds: ['.email'],
          connectors: [
            { id: 'old-1', name: 'Legacy SMTP', connectorTypeId: '.email', isDeprecated: true },
            { id: 'new-1', name: 'Active SMTP', connectorTypeId: '.email', isDeprecated: false },
          ],
        },
      },
    });

    renderFlyout();

    expect(chosenConnectorLabel('digitalExperienceScheduleReportConnector')).toBe('Active SMTP');
    expect(await connectorOptionLabels('digitalExperienceScheduleReportConnector')).toEqual([
      'Active SMTP',
      'Legacy SMTP (deprecated)',
    ]);
  });

  it('updates default name and lookback on frequency/environment changes until edited by the user', () => {
    renderFlyout({
      environments: ['production', ENVIRONMENT_NOT_DEFINED_VALUE],
    });

    const nameInput = screen.getByTestId('digitalExperienceScheduleReportName');
    const envSelect = screen.getByTestId(
      'digitalExperienceScheduleReportEnvironment'
    ) as HTMLSelectElement;
    const lookbackSelect = screen.getByTestId('digitalExperienceScheduleReportLookback');
    const frequencySelect = screen.getByTestId('digitalExperienceScheduleReportFrequency');

    expect(Array.from(envSelect.options).map((option) => option.text)).toContain('Not defined');

    fireEvent.change(frequencySelect, { target: { value: 'DAILY' } });
    expect(lookbackSelect).toHaveValue('1');
    expect(nameInput).toHaveValue('Daily Scorecard: shop');

    fireEvent.change(envSelect, { target: { value: ENVIRONMENT_NOT_DEFINED_VALUE } });
    expect(nameInput).toHaveValue('Daily Scorecard: shop (Not defined)');

    // Once customized, changing frequency leaves the custom name and lookback intact.
    fireEvent.change(nameInput, { target: { value: 'Custom scorecard' } });
    fireEvent.change(lookbackSelect, { target: { value: '14' } });
    fireEvent.change(frequencySelect, { target: { value: 'MONTHLY' } });
    expect(nameInput).toHaveValue('Custom scorecard');
    expect(lookbackSelect).toHaveValue('14');
  });

  it('surfaces email domain allowlist rejections from Actions validateEmailAddresses', () => {
    jest.mocked(useKibanaServices).mockReturnValue({
      application: {
        capabilities: {},
        getUrlForApp: jest.fn(() => '/app/management'),
      },
      notifications: { toasts: { addSuccess, addError: jest.fn() } },
      validateEmailAddresses: jest.fn((emails: string[]) =>
        emails.map((address) => ({
          address,
          valid: false,
          reason: InvalidEmailReason.notAllowed,
        }))
      ),
    } as never);

    renderFlyout();

    const recipientsBox = screen.getByTestId('digitalExperienceScheduleReportRecipients');
    const recipientInput = within(recipientsBox).getByRole('combobox');
    fireEvent.change(recipientInput, { target: { value: 'outside@blocked.test' } });
    fireEvent.keyDown(recipientInput, { key: 'Enter', code: 'Enter' });

    expect(
      screen.getByText('"outside@blocked.test" is not allowed by the email domain allowlist.')
    ).toBeInTheDocument();
  });

  it('disables Cancel and prevents closing while a save is in flight', async () => {
    const onClose = jest.fn();
    let resolveSave!: (report: ScheduledReport) => void;
    fetchMock.mockReturnValue(
      new Promise<ScheduledReport>((resolve) => {
        resolveSave = resolve;
      })
    );

    renderFlyout({ report: EXISTING_REPORT, onClose });

    fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

    const cancelButton = screen.getByTestId('digitalExperienceScheduleReportFlyoutCancelButton');
    expect(cancelButton).toBeDisabled();
    fireEvent.click(cancelButton);
    expect(onClose).not.toHaveBeenCalled();

    resolveSave(EXISTING_REPORT);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('adds attribute filters and KQL and validates invalid KQL before saving', async () => {
    fetchMock.mockResolvedValue(EXISTING_REPORT);
    renderFlyout({
      defaultKuery: 'user_agent.name : "Chrome"',
    });

    const filterValueBox = screen.getByTestId('digitalExperienceScheduleReportFilterValue');
    const filterInput = within(filterValueBox).getByRole('combobox');
    fireEvent.change(filterInput, { target: { value: 'Mobile' } });
    fireEvent.keyDown(filterInput, { key: 'Enter', code: 'Enter' });

    expect(screen.getByTestId('digitalExperienceOverviewPill-device-Mobile')).toHaveTextContent(
      'Device: Mobile'
    );

    const recipientsBox = screen.getByTestId('digitalExperienceScheduleReportRecipients');
    const recipientInput = within(recipientsBox).getByRole('combobox');
    fireEvent.change(recipientInput, { target: { value: 'team@example.com' } });
    fireEvent.keyDown(recipientInput, { key: 'Enter', code: 'Enter' });

    // Invalid KQL with wildcard field blocks submission.
    const kueryInput = screen.getByTestId('digitalExperienceScheduleReportKuery');
    fireEvent.change(kueryInput, { target: { value: 'browser.* : "Chrome"' } });
    fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));
    expect(fetchMock).not.toHaveBeenCalled();

    // Valid KQL submits both filters and kuery.
    fireEvent.change(kueryInput, { target: { value: 'user_agent.name : "Chrome"' } });
    fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      SCHEDULED_REPORTS_CREATE_ENDPOINT,
      expect.objectContaining({
        params: expect.objectContaining({
          body: expect.objectContaining({
            filters:
              '!((meta:(alias:!n,disabled:!f,key:device,negate:!f,params:(query:Mobile),type:phrase)))',
            kuery: 'user_agent.name : "Chrome"',
          }),
        }),
      })
    );
  });
  describe('delivery channels', () => {
    const channelButton = (channel: 'email' | 'slack' | 'teams') =>
      screen.getByTestId(`digitalExperienceScheduleReportChannel-${channel}`);

    it('starts with email chosen and opens the fields of a channel when it is chosen', () => {
      renderFlyout();

      expect(channelButton('email')).toHaveAttribute('aria-pressed', 'true');
      expect(channelButton('slack')).toHaveAttribute('aria-pressed', 'false');
      expect(screen.queryByTestId('digitalExperienceScheduleReportSlackConnector')).toBeNull();

      fireEvent.click(channelButton('slack'));
      fireEvent.click(channelButton('teams'));

      expect(screen.getByTestId('digitalExperienceScheduleReportSlackConnector')).toBeVisible();
      expect(screen.getByTestId('digitalExperienceScheduleReportTeamsConnector')).toBeVisible();
      expect(screen.getByTestId('digitalExperienceScheduleReportRecipients')).toBeVisible();

      fireEvent.click(channelButton('email'));
      expect(screen.queryByTestId('digitalExperienceScheduleReportRecipients')).toBeNull();
    });

    describe('the channel a new schedule starts on', () => {
      it('is the first channel with a connector when email has none, so Save is not held back', () => {
        mockConnectors({ channels: { email: noConnectors('.email') } });

        renderFlyout();

        expect(channelButton('email')).toHaveAttribute('aria-pressed', 'false');
        expect(channelButton('slack')).toHaveAttribute('aria-pressed', 'true');
        expect(channelButton('teams')).toHaveAttribute('aria-pressed', 'false');
        expect(
          screen.queryByTestId('digitalExperienceScheduleReportNoConnectors')
        ).not.toBeInTheDocument();
        expect(screen.getByTestId('digitalExperienceScheduleReportSave')).toBeEnabled();
      });

      it('is Teams when it is the only channel with a connector', () => {
        mockConnectors({
          channels: { email: noConnectors('.email'), slack: noConnectors('.slack2') },
        });

        renderFlyout();

        expect(channelButton('email')).toHaveAttribute('aria-pressed', 'false');
        expect(channelButton('slack')).toHaveAttribute('aria-pressed', 'false');
        expect(channelButton('teams')).toHaveAttribute('aria-pressed', 'true');
      });

      it('stays email when email has a connector', () => {
        renderFlyout();

        expect(channelButton('email')).toHaveAttribute('aria-pressed', 'true');
        expect(channelButton('slack')).toHaveAttribute('aria-pressed', 'false');
      });

      it('does not undo a choice made before the connectors loaded', () => {
        mockConnectors({ isLoading: true, channels: NO_CONNECTORS_ANYWHERE });
        const { rerender } = renderFlyout();
        fireEvent.click(channelButton('teams'));

        mockConnectors({ channels: { email: noConnectors('.email') } });
        rerender(flyoutElement());

        expect(channelButton('email')).toHaveAttribute('aria-pressed', 'true');
        expect(channelButton('teams')).toHaveAttribute('aria-pressed', 'true');
        expect(channelButton('slack')).toHaveAttribute('aria-pressed', 'false');
      });

      it('is left as it was when an existing schedule is edited', () => {
        mockConnectors({ channels: { email: noConnectors('.email') } });

        renderFlyout({ report: EXISTING_REPORT });

        expect(channelButton('email')).toHaveAttribute('aria-pressed', 'true');
        expect(channelButton('slack')).toHaveAttribute('aria-pressed', 'false');
      });
    });

    it('schedules a report to Slack (v2) by channel ID, which attaches the PDF', async () => {
      fetchMock.mockResolvedValue(EXISTING_REPORT);
      renderFlyout();

      fireEvent.click(channelButton('email'));
      fireEvent.click(channelButton('slack'));

      expect(screen.getByText('Posts the summary and attaches the PDF.')).toBeInTheDocument();
      fireEvent.change(screen.getByTestId('digitalExperienceScheduleReportSlackChannel'), {
        target: { value: ' C0123456789 ' },
      });
      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      const { body } = fetchMock.mock.calls[0][1].params;
      expect(body).toEqual(
        expect.objectContaining({
          slack: { connectorId: 'slack2-1', channel: 'C0123456789' },
        })
      );
      expect(body).not.toHaveProperty('recipients');
      expect(body).not.toHaveProperty('connectorId');
      expect(body).not.toHaveProperty('teams');
    });

    it('explains that a legacy Slack connector cannot attach the PDF and takes a channel name', async () => {
      fetchMock.mockResolvedValue(EXISTING_REPORT);
      renderFlyout();
      fireEvent.click(channelButton('email'));
      fireEvent.click(channelButton('slack'));

      await chooseConnector('digitalExperienceScheduleReportSlackConnector', 'option-slack-api-1');

      expect(screen.getByText(/This connector cannot attach the PDF/)).toBeInTheDocument();
      fireEvent.change(screen.getByTestId('digitalExperienceScheduleReportSlackChannel'), {
        target: { value: '#web-performance' },
      });
      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(fetchMock.mock.calls[0][1].params.body.slack).toEqual({
        connectorId: 'slack-api-1',
        channel: '#web-performance',
      });
    });

    it('asks for no channel with a Slack webhook connector, which posts where its webhook does', async () => {
      fetchMock.mockResolvedValue(EXISTING_REPORT);
      renderFlyout();
      fireEvent.click(channelButton('email'));
      fireEvent.click(channelButton('slack'));

      await chooseConnector('digitalExperienceScheduleReportSlackConnector', 'option-slack-1');

      expect(screen.queryByTestId('digitalExperienceScheduleReportSlackChannel')).toBeNull();
      expect(screen.getByTestId('digitalExperienceScheduleReportSlackWebhook')).toBeVisible();
      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(fetchMock.mock.calls[0][1].params.body.slack).toEqual({ connectorId: 'slack-1' });
    });

    describe('a Slack (v2) connector of the Elastic Slack app', () => {
      const withAppConnector = () =>
        mockConnectors({
          channels: {
            slack: {
              enabled: true,
              connectorTypeIds: ['.slack2'],
              connectors: [
                {
                  id: 'slack2-app-1',
                  name: 'Workspace app',
                  connectorTypeId: '.slack2',
                  canAttachFiles: false,
                },
                { id: 'slack2-1', name: 'Slack workspace', connectorTypeId: '.slack2' },
              ],
            },
          },
        });

      it('is labelled, and says it cannot attach the PDF', async () => {
        withAppConnector();
        renderFlyout();
        fireEvent.click(channelButton('email'));
        fireEvent.click(channelButton('slack'));

        expect(
          await connectorOptionLabels('digitalExperienceScheduleReportSlackConnector')
        ).toEqual(['Workspace app (Slack v2, Elastic Slack app)', 'Slack workspace (Slack v2)']);
        expect(
          screen.getByText(/uses the Elastic Slack app cannot attach the PDF/)
        ).toBeInTheDocument();

        // A Slack (v2) connector with a token of its own still attaches it.
        await chooseConnector('digitalExperienceScheduleReportSlackConnector', 'option-slack2-1');
        expect(screen.getByText('Posts the summary and attaches the PDF.')).toBeInTheDocument();
      });

      it('takes the name of a connected channel, which a connector that uploads the PDF does not', async () => {
        withAppConnector();
        fetchMock.mockResolvedValue(EXISTING_REPORT);
        renderFlyout();
        fireEvent.click(channelButton('email'));
        fireEvent.click(channelButton('slack'));

        fireEvent.change(screen.getByTestId('digitalExperienceScheduleReportSlackChannel'), {
          target: { value: '#web-performance' },
        });
        expect(
          screen.queryByText('Use the ID of the channel, like C0123456789, instead of its name.')
        ).not.toBeInTheDocument();
        fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        expect(fetchMock.mock.calls[0][1].params.body.slack).toEqual({
          connectorId: 'slack2-app-1',
          channel: '#web-performance',
        });
      });
    });

    it('requires the ID of a Slack (v2) channel, not its name, before calling the API', () => {
      renderFlyout();
      fireEvent.click(channelButton('email'));
      fireEvent.click(channelButton('slack'));

      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));
      expect(screen.getByText('Enter the Slack channel to post to.')).toBeInTheDocument();

      fireEvent.change(screen.getByTestId('digitalExperienceScheduleReportSlackChannel'), {
        target: { value: '#general' },
      });
      expect(
        screen.getByText('Use the ID of the channel, like C0123456789, instead of its name.')
      ).toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('requires a Slack (v2) channel to be an ID, whatever else it looks like', () => {
      renderFlyout();
      fireEvent.click(channelButton('email'));
      fireEvent.click(channelButton('slack'));

      fireEvent.change(screen.getByTestId('digitalExperienceScheduleReportSlackChannel'), {
        target: { value: 'web-performance' },
      });
      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

      expect(
        screen.getByText('Use the ID of the channel, like C0123456789, instead of its name.')
      ).toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('requires a Slack API channel to be an ID or a #name, which are sent differently', async () => {
      fetchMock.mockResolvedValue(EXISTING_REPORT);
      renderFlyout();
      fireEvent.click(channelButton('email'));
      fireEvent.click(channelButton('slack'));
      await chooseConnector('digitalExperienceScheduleReportSlackConnector', 'option-slack-api-1');

      fireEvent.change(screen.getByTestId('digitalExperienceScheduleReportSlackChannel'), {
        target: { value: 'web-performance' },
      });
      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

      expect(
        screen.getByText(
          'Use the ID of the channel, like C0123456789, or its name starting with #, like #web-performance.'
        )
      ).toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalled();

      fireEvent.change(screen.getByTestId('digitalExperienceScheduleReportSlackChannel'), {
        target: { value: 'C0123456789' },
      });
      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(fetchMock.mock.calls[0][1].params.body.slack).toEqual({
        connectorId: 'slack-api-1',
        channel: 'C0123456789',
      });
    });

    describe('a Slack API connector with an allowed list', () => {
      const ALLOWED_CHANNELS = [{ id: 'C0123456789', name: 'web-performance' }, { name: 'ops' }];
      const withAllowedList = () =>
        mockConnectors({
          channels: {
            slack: {
              enabled: true,
              connectorTypeIds: ['.slack_api'],
              connectors: [
                {
                  id: 'slack-api-limited',
                  name: 'Limited bot',
                  connectorTypeId: '.slack_api',
                  allowedChannels: ALLOWED_CHANNELS,
                },
                { id: 'slack-api-open', name: 'Open bot', connectorTypeId: '.slack_api' },
              ],
            },
          },
        });
      const channelOptions = () =>
        Array.from(
          (screen.getByTestId('digitalExperienceScheduleReportSlackChannel') as HTMLSelectElement)
            .options
        ).map(({ text, value }) => [text, value]);

      it('offers its channels in place of a text field, and posts to the one picked', async () => {
        withAllowedList();
        fetchMock.mockResolvedValue(EXISTING_REPORT);
        renderFlyout();
        fireEvent.click(channelButton('email'));
        fireEvent.click(channelButton('slack'));

        expect(channelOptions()).toEqual([
          ['Select a channel', ''],
          ['#web-performance', 'C0123456789'],
          ['#ops', '#ops'],
        ]);
        expect(
          screen.getByText('The channels this connector is allowed to post to.')
        ).toBeVisible();

        fireEvent.change(screen.getByTestId('digitalExperienceScheduleReportSlackChannel'), {
          target: { value: '#ops' },
        });
        fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        expect(fetchMock.mock.calls[0][1].params.body.slack).toEqual({
          connectorId: 'slack-api-limited',
          channel: '#ops',
        });
      });

      it('asks for one of them before saving', () => {
        withAllowedList();
        renderFlyout();
        fireEvent.click(channelButton('email'));
        fireEvent.click(channelButton('slack'));

        fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

        expect(
          screen.getByText('Choose one of the channels this connector is allowed to post to.')
        ).toBeInTheDocument();
        // The error says what the help would, so it takes the help's place.
        expect(screen.queryByText('The channels this connector is allowed to post to.')).toBeNull();
        expect(fetchMock).not.toHaveBeenCalled();
      });

      it('does not accept a channel left from a connector that has no list', async () => {
        withAllowedList();
        renderFlyout();
        fireEvent.click(channelButton('email'));
        fireEvent.click(channelButton('slack'));
        await chooseConnector(
          'digitalExperienceScheduleReportSlackConnector',
          'option-slack-api-open'
        );
        fireEvent.change(screen.getByTestId('digitalExperienceScheduleReportSlackChannel'), {
          target: { value: '#general' },
        });

        await chooseConnector(
          'digitalExperienceScheduleReportSlackConnector',
          'option-slack-api-limited'
        );
        fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

        expect(screen.getByTestId('digitalExperienceScheduleReportSlackChannel')).toHaveValue('');
        expect(
          screen.getByText('Choose one of the channels this connector is allowed to post to.')
        ).toBeInTheDocument();
        expect(fetchMock).not.toHaveBeenCalled();
      });

      it('shows a channel saved by its name as the allowed channel with that name', () => {
        withAllowedList();
        renderFlyout({
          report: {
            ...EXISTING_REPORT,
            slack: {
              connectorId: 'slack-api-limited',
              connectorTypeId: '.slack_api',
              channel: '#web-performance',
            },
          },
        });

        expect(screen.getByTestId('digitalExperienceScheduleReportSlackChannel')).toHaveValue(
          'C0123456789'
        );
      });

      it('keeps a text field for a connector without a list', async () => {
        withAllowedList();
        renderFlyout();
        fireEvent.click(channelButton('email'));
        fireEvent.click(channelButton('slack'));

        await chooseConnector(
          'digitalExperienceScheduleReportSlackConnector',
          'option-slack-api-open'
        );

        expect(screen.getByTestId('digitalExperienceScheduleReportSlackChannel').tagName).toBe(
          'INPUT'
        );
      });
    });

    it('schedules a report to Microsoft Teams, which gets a link and no file', async () => {
      fetchMock.mockResolvedValue(EXISTING_REPORT);
      renderFlyout();
      fireEvent.click(channelButton('email'));
      fireEvent.click(channelButton('teams'));

      expect(
        screen.getByText(/Microsoft Teams connectors cannot attach files/)
      ).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      const { body } = fetchMock.mock.calls[0][1].params;
      expect(body).toEqual(expect.objectContaining({ teams: { connectorId: 'teams-1' } }));
      expect(body).not.toHaveProperty('recipients');
    });

    it('schedules a report to email, Slack and Teams together', async () => {
      fetchMock.mockResolvedValue(EXISTING_REPORT);
      renderFlyout();

      const recipientInput = within(
        screen.getByTestId('digitalExperienceScheduleReportRecipients')
      ).getByRole('combobox');
      fireEvent.change(recipientInput, { target: { value: 'team@example.com' } });
      fireEvent.keyDown(recipientInput, { key: 'Enter', code: 'Enter' });
      fireEvent.click(channelButton('slack'));
      fireEvent.click(channelButton('teams'));
      fireEvent.change(screen.getByTestId('digitalExperienceScheduleReportSlackChannel'), {
        target: { value: 'C0123456789' },
      });
      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(fetchMock.mock.calls[0][1].params.body).toEqual(
        expect.objectContaining({
          connectorId: 'email-1',
          recipients: ['team@example.com'],
          slack: { connectorId: 'slack2-1', channel: 'C0123456789' },
          teams: { connectorId: 'teams-1' },
        })
      );
    });

    it('requires at least one channel', () => {
      renderFlyout();
      fireEvent.click(channelButton('email'));

      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

      expect(
        screen.getByText('Choose at least one way to deliver the report.')
      ).toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('opens an existing report with the channels it is delivered to, and drops one that is unchosen', async () => {
      fetchMock.mockResolvedValue(EXISTING_REPORT);
      renderFlyout({
        report: {
          ...EXISTING_REPORT,
          slack: { connectorId: 'slack2-1', connectorTypeId: '.slack2', channel: 'C0123456789' },
          teams: { connectorId: 'teams-1' },
        },
      });

      expect(channelButton('email')).toHaveAttribute('aria-pressed', 'true');
      expect(channelButton('slack')).toHaveAttribute('aria-pressed', 'true');
      expect(channelButton('teams')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('digitalExperienceScheduleReportSlackChannel')).toHaveValue(
        'C0123456789'
      );

      fireEvent.click(channelButton('teams'));
      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      const { body } = fetchMock.mock.calls[0][1].params;
      expect(body.slack).toEqual({ connectorId: 'slack2-1', channel: 'C0123456789' });
      expect(body).not.toHaveProperty('teams');
    });

    it('warns about a chosen channel that has no connector and keeps Save disabled until it is unchosen', () => {
      mockConnectors({ channels: { slack: noConnectors('.slack2') } });
      renderFlyout();

      fireEvent.click(channelButton('slack'));

      expect(
        screen.getByTestId('digitalExperienceScheduleReportNoSlackConnectors')
      ).toBeInTheDocument();
      expect(screen.getByTestId('digitalExperienceScheduleReportSave')).toBeDisabled();

      fireEvent.click(channelButton('slack'));
      expect(screen.getByTestId('digitalExperienceScheduleReportSave')).toBeEnabled();
    });

    it('warns about a channel whose connector types are disabled', () => {
      mockConnectors({ channels: { teams: noConnectors() } });
      renderFlyout();

      fireEvent.click(channelButton('teams'));

      expect(
        screen.getByTestId('digitalExperienceScheduleReportTeamsDisabled')
      ).toBeInTheDocument();
      expect(screen.getByTestId('digitalExperienceScheduleReportSave')).toBeDisabled();
    });
  });
  describe('creating a connector', () => {
    const getAddConnectorFlyout = jest.fn();

    // The Triggers Actions UI flyout, reduced to a button that creates a connector of the type asked for.
    const mockCreateFlyout = (created: { id: string; name: string; actionTypeId: string }) =>
      getAddConnectorFlyout.mockImplementation(
        ({ onConnectorCreated, onClose }: Record<string, () => void>) => (
          <div data-test-subj="mockCreateConnectorFlyout">
            <button
              data-test-subj="mockCreateConnectorSubmit"
              onClick={() => (onConnectorCreated as unknown as (c: object) => void)(created)}
            >
              {'Create'}
            </button>
            <button data-test-subj="mockCreateConnectorClose" onClick={onClose}>
              {'Close'}
            </button>
          </div>
        )
      );

    const mockServices = (options: { canCreate?: boolean; withPlugin?: boolean } = {}) => {
      const { canCreate = true, withPlugin = true } = options;
      jest.mocked(useKibanaServices).mockReturnValue({
        application: {
          capabilities: { actions: { save: canCreate } },
          getUrlForApp: jest.fn(
            (_appId: string, appOptions?: { path?: string }) =>
              `/app/management${appOptions?.path ?? ''}`
          ),
        },
        notifications: { toasts: { addSuccess, addError: jest.fn() } },
        ...(withPlugin ? { triggersActionsUi: { getAddConnectorFlyout } } : {}),
      } as never);
    };

    beforeEach(() => {
      getAddConnectorFlyout.mockReset();
      mockServices();
    });

    it('offers to create a connector of each enabled type after the existing ones', async () => {
      renderFlyout();
      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportChannel-slack'));
      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportChannel-teams'));

      expect(await connectorOptionLabels('digitalExperienceScheduleReportConnector')).toEqual([
        'SMTP Primary',
        'SMTP Backup',
        'Create a new email connector',
      ]);
      expect(await connectorOptionLabels('digitalExperienceScheduleReportSlackConnector')).toEqual([
        'Slack workspace (Slack v2)',
        'Slack bot (Slack API)',
        'Slack hook (Slack webhook)',
        'Create a new Slack v2 connector',
        'Create a new Slack API connector',
        'Create a new Slack webhook connector',
      ]);
      expect(await connectorOptionLabels('digitalExperienceScheduleReportTeamsConnector')).toEqual([
        'Ops Teams',
        'Create a new Microsoft Teams connector',
      ]);
    });

    it('gives each connector select the id and description of its form row', () => {
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
      renderFlyout();
      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportChannel-slack'));
      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportChannel-teams'));

      // The form row hands its generated id, which its label points to, and the id of its help text to
      // its only child. A fragment around the select would take them instead.
      for (const testSubj of [
        'digitalExperienceScheduleReportConnector',
        'digitalExperienceScheduleReportSlackConnector',
        'digitalExperienceScheduleReportTeamsConnector',
      ]) {
        expect(screen.getByTestId(testSubj)).toHaveAttribute('id');
      }
      for (const testSubj of [
        'digitalExperienceScheduleReportSlackConnector',
        'digitalExperienceScheduleReportTeamsConnector',
      ]) {
        expect(screen.getByTestId(testSubj)).toHaveAttribute('aria-describedby');
      }
      expect(consoleError).not.toHaveBeenCalled();
      consoleError.mockRestore();
    });

    it('creates an email connector in a flyout and selects it without leaving the form', async () => {
      mockCreateFlyout({ id: 'email-new', name: 'New SMTP', actionTypeId: '.email' });
      renderFlyout();
      const select = 'digitalExperienceScheduleReportConnector';

      await chooseConnector(select, 'create-.email');

      expect(getAddConnectorFlyout).toHaveBeenCalledWith(
        expect.objectContaining({ initialConnector: { actionTypeId: '.email' } })
      );
      expect(screen.getByTestId('mockCreateConnectorFlyout')).toBeInTheDocument();
      // Picking the entry does not select it as the connector.
      expect(chosenConnectorLabel(select)).toBe('SMTP Primary');

      fireEvent.click(screen.getByTestId('mockCreateConnectorSubmit'));

      expect(screen.queryByTestId('mockCreateConnectorFlyout')).toBeNull();
      expect(chosenConnectorLabel(select)).toBe('New SMTP');
      expect(await connectorOptionLabels(select)).toContain('New SMTP');
      expect(refreshConnectors).toHaveBeenCalledTimes(1);
    });

    it('keeps the selection when the flyout is closed without creating anything', async () => {
      mockCreateFlyout({ id: 'email-new', name: 'New SMTP', actionTypeId: '.email' });
      renderFlyout();
      const select = 'digitalExperienceScheduleReportConnector';

      await chooseConnector(select, 'create-.email');
      fireEvent.click(screen.getByTestId('mockCreateConnectorClose'));

      expect(screen.queryByTestId('mockCreateConnectorFlyout')).toBeNull();
      expect(chosenConnectorLabel(select)).toBe('SMTP Primary');
      expect(refreshConnectors).not.toHaveBeenCalled();
    });

    it('asks for the channel of a Slack (v2) connector it just created', async () => {
      mockCreateFlyout({ id: 'slack2-new', name: 'New Slack', actionTypeId: '.slack2' });
      fetchMock.mockResolvedValue(EXISTING_REPORT);
      mockConnectors({
        channels: {
          slack: { ...noConnectors('.slack2', '.slack') },
        },
      });
      renderFlyout();
      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportChannel-email'));
      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportChannel-slack'));

      // Nothing to pick yet, so the warning offers a button for each type that can be created.
      expect(
        screen.getByTestId('digitalExperienceScheduleReportNoSlackConnectors')
      ).toBeInTheDocument();
      expect(
        screen.queryByTestId('digitalExperienceScheduleReportFlyoutOpenSlackConnectorsLink')
      ).toBeNull();
      fireEvent.click(
        screen.getByTestId('digitalExperienceScheduleReportCreateSlackConnector-.slack2')
      );
      expect(getAddConnectorFlyout).toHaveBeenCalledWith(
        expect.objectContaining({ initialConnector: { actionTypeId: '.slack2' } })
      );
      fireEvent.click(screen.getByTestId('mockCreateConnectorSubmit'));

      expect(chosenConnectorLabel('digitalExperienceScheduleReportSlackConnector')).toBe(
        'New Slack (Slack v2)'
      );
      // The type of the new connector decides the form: a Slack (v2) connector takes a channel ID.
      fireEvent.change(screen.getByTestId('digitalExperienceScheduleReportSlackChannel'), {
        target: { value: 'C0123456789' },
      });
      expect(screen.getByTestId('digitalExperienceScheduleReportSave')).toBeEnabled();
      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(fetchMock.mock.calls[0][1].params.body.slack).toEqual({
        connectorId: 'slack2-new',
        channel: 'C0123456789',
      });
    });

    it('sends the user to Stack Management when it cannot create connectors', () => {
      mockServices({ canCreate: false });
      mockConnectors({ channels: NO_CONNECTORS_ANYWHERE });
      renderFlyout();

      expect(
        screen.getByTestId('digitalExperienceScheduleReportFlyoutOpenConnectorsLink')
      ).toBeInTheDocument();
      expect(
        screen.getByTestId('digitalExperienceScheduleReportFlyoutRefreshConnectorsButton')
      ).toBeInTheDocument();
      expect(
        screen.queryByTestId('digitalExperienceScheduleReportCreateConnector-.email')
      ).toBeNull();
    });

    it('does not offer to create a connector in the list when it cannot', async () => {
      mockServices({ canCreate: false });
      renderFlyout();

      expect(await connectorOptionLabels('digitalExperienceScheduleReportConnector')).toEqual([
        'SMTP Primary',
        'SMTP Backup',
      ]);
    });

    it('sends the user to Stack Management when the Triggers Actions UI plugin is missing', () => {
      mockServices({ withPlugin: false });
      mockConnectors({ channels: NO_CONNECTORS_ANYWHERE });
      renderFlyout();

      expect(
        screen.getByTestId('digitalExperienceScheduleReportFlyoutOpenConnectorsLink')
      ).toBeInTheDocument();
    });
  });
  describe('sending only on a regression', () => {
    it('sends every run by default and says what the switch does', async () => {
      fetchMock.mockResolvedValue(EXISTING_REPORT);
      renderFlyout();

      expect(
        screen.getByTestId('digitalExperienceScheduleReportOnlyOnRegression')
      ).not.toBeChecked();
      expect(screen.getByText(/A report you run yourself is always sent/)).toBeInTheDocument();

      const recipientInput = within(
        screen.getByTestId('digitalExperienceScheduleReportRecipients')
      ).getByRole('combobox');
      fireEvent.change(recipientInput, { target: { value: 'team@example.com' } });
      fireEvent.keyDown(recipientInput, { key: 'Enter', code: 'Enter' });
      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(fetchMock.mock.calls[0][1].params.body).not.toHaveProperty('onlyOnRegression');
    });

    it('saves the choice when it is on', async () => {
      fetchMock.mockResolvedValue(EXISTING_REPORT);
      renderFlyout();
      const recipientInput = within(
        screen.getByTestId('digitalExperienceScheduleReportRecipients')
      ).getByRole('combobox');
      fireEvent.change(recipientInput, { target: { value: 'team@example.com' } });
      fireEvent.keyDown(recipientInput, { key: 'Enter', code: 'Enter' });

      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportOnlyOnRegression'));
      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(fetchMock.mock.calls[0][1].params.body.onlyOnRegression).toBe(true);
    });

    it('opens a report that sends only on a regression with the switch on, and can turn it off', async () => {
      fetchMock.mockResolvedValue(EXISTING_REPORT);
      renderFlyout({ report: { ...EXISTING_REPORT, onlyOnRegression: true } });
      const regressionSwitch = screen.getByTestId(
        'digitalExperienceScheduleReportOnlyOnRegression'
      );
      expect(regressionSwitch).toBeChecked();

      fireEvent.click(regressionSwitch);
      fireEvent.click(screen.getByTestId('digitalExperienceScheduleReportSave'));

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(fetchMock.mock.calls[0][1].params.body).not.toHaveProperty('onlyOnRegression');
    });
  });
});
