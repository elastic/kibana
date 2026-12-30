/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { SessionsStatus } from '../../../../common/sessions';
import { useSessionsStatus } from '../../../application/sessions_status_provider';
import { createFormatters, useFormatters } from '../../../hooks/use_formatters';
import type { SessionsStatusState } from '../../sessions/hooks/use_sessions_status';
import { createUiSettingsMock } from '../../../test_utils/ui_settings_mock';
import { MobileSummariesCallout } from './mobile_summaries_callout';

jest.mock('../../../application/sessions_status_provider');
jest.mock('../../../hooks/use_formatters', () => ({
  ...jest.requireActual('../../../hooks/use_formatters'),
  useFormatters: jest.fn(),
}));

const DAY_MS = 24 * 60 * 60 * 1000;

const HEALTHY: SessionsStatus = {
  installed: true,
  disabled: false,
  health: 'healthy',
  installedVersion: 2,
  currentVersion: 2,
  rebuilding: false,
  apiKeyInvalid: false,
  lagSeconds: 30,
  summarizedUntil: '2026-10-20T10:05:00.000Z',
  lastRunAt: '2026-10-20T10:06:00.000Z',
  lastSuccessAt: '2026-10-20T10:06:00.000Z',
  lastWriteAt: '2026-10-20T10:05:30.000Z',
  lastError: null,
  retentionError: null,
  enabledBy: null,
  retentionDays: 30,
  canEnable: false,
  autoEnable: false,
  canManage: false,
  setUpBlocker: null,
};

const NOT_SET_UP: SessionsStatus = {
  ...HEALTHY,
  installed: false,
  health: 'missing',
  installedVersion: null,
  lagSeconds: null,
  summarizedUntil: null,
};

const enable = jest.fn();

const renderCallout = (
  status: SessionsStatus | undefined,
  { rangeStart = Date.now() - 7 * DAY_MS, hasNoComparison = false } = {}
) =>
  render(
    <MobileSummariesCallout
      status={status}
      rangeStart={rangeStart}
      hasNoComparison={hasNoComparison}
    />,
    {
      wrapper: ({ children }) => (
        <I18nProvider>
          <EuiProvider>{children}</EuiProvider>
        </I18nProvider>
      ),
    }
  );

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useFormatters).mockReturnValue(createFormatters(createUiSettingsMock()));
  jest.mocked(useSessionsStatus).mockReturnValue({
    enable,
    enabling: false,
    enableError: undefined,
  } as unknown as SessionsStatusState);
});

describe('MobileSummariesCallout', () => {
  it('shows nothing before the status is known', () => {
    const { container } = renderCallout(undefined);

    expect(container).toBeEmptyDOMElement();
  });

  it('says who sets the summaries up when they are not set up and the user cannot', () => {
    renderCallout({ ...NOT_SET_UP, setUpBlocker: 'taskManager' });

    expect(screen.getByTestId('digitalExperienceMobileSummariesNotSetUp')).toHaveTextContent(
      'Kibana needs the Task Manager plugin'
    );
    expect(screen.queryByTestId('digitalExperienceSessionsNotEnabled')).not.toBeInTheDocument();
  });

  it('offers to set the summaries up when the user can and the app does not do it by itself', () => {
    renderCallout({ ...NOT_SET_UP, canEnable: true });

    expect(screen.getByTestId('digitalExperienceSessionsEnable')).toBeVisible();
  });

  it('shows nothing while the app sets the summaries up by itself', () => {
    const { container } = renderCallout({ ...NOT_SET_UP, canEnable: true, autoEnable: true });

    expect(container).toBeEmptyDOMElement();
  });

  it('offers to set the summaries up again, with why, when setting them up by itself failed', () => {
    jest.mocked(useSessionsStatus).mockReturnValue({
      enable,
      enabling: false,
      enableError: new Error('Could not create the API key'),
    } as unknown as SessionsStatusState);
    renderCallout({ ...NOT_SET_UP, canEnable: true, autoEnable: true });

    expect(screen.getByTestId('digitalExperienceSessionsNotEnabled')).toBeVisible();
    expect(screen.getByTestId('digitalExperienceSessionsEnableError')).toHaveTextContent(
      'Could not create the API key'
    );
  });

  it('says the summaries are being built, whatever else is wrong', () => {
    renderCallout({ ...HEALTHY, rebuilding: true, health: 'lagging', lagSeconds: 900 });

    expect(screen.getByTestId('digitalExperienceMobileSummariesRebuilding')).toBeVisible();
    expect(screen.queryByTestId('digitalExperienceSessionsLagging')).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceSessionsFreshness')).not.toBeInTheDocument();
  });

  it.each([
    ['its API key is invalid', { apiKeyInvalid: true }, 'digitalExperienceSessionsApiKeyInvalid'],
    [
      'its runs fail',
      {
        health: 'degraded' as const,
        lastError: { message: 'esql timed out', at: '2026-10-20T10:06:00.000Z' },
      },
      'digitalExperienceSessionsDegraded',
    ],
  ])('says why and how to recover when the build fails because %s', (_, failure, testId) => {
    renderCallout({ ...HEALTHY, rebuilding: true, ...failure });

    expect(screen.getByTestId(testId)).toBeVisible();
    expect(
      screen.queryByTestId('digitalExperienceMobileSummariesRebuilding')
    ).not.toBeInTheDocument();
  });

  it('leaves why there is no comparison to the failure warning while the runs fail', () => {
    renderCallout(
      {
        ...HEALTHY,
        health: 'degraded',
        lastError: { message: 'esql timed out', at: '2026-10-20T10:06:00.000Z' },
      },
      { hasNoComparison: true }
    );

    expect(
      screen.queryByTestId('digitalExperienceMobileSummariesNoComparison')
    ).not.toBeInTheDocument();
  });

  it.each([
    [
      'disabled',
      { disabled: true, health: 'disabled' as const },
      'digitalExperienceSessionsDisabled',
    ],
    [
      'lagging',
      { health: 'lagging' as const, lagSeconds: 900 },
      'digitalExperienceSessionsLagging',
    ],
    ['degraded', { health: 'degraded' as const }, 'digitalExperienceSessionsDegraded'],
  ])('shows the status callout when the summaries are %s', (_, overrides, testSubj) => {
    renderCallout({ ...HEALTHY, ...overrides });

    expect(screen.getByTestId(testSubj)).toBeVisible();
    expect(screen.queryByTestId('digitalExperienceSessionsFreshness')).not.toBeInTheDocument();
  });

  it('says the sessions before the retention are missing when the range reaches back past it', () => {
    renderCallout(HEALTHY, { rangeStart: Date.now() - 60 * DAY_MS });

    expect(screen.getByTestId('digitalExperienceSessionsRetention')).toHaveTextContent(
      'missing sessions before'
    );
    expect(
      screen.queryByTestId('digitalExperienceMobileSummariesNoComparison')
    ).not.toBeInTheDocument();
  });

  it('gives the cutoff without milliseconds', () => {
    renderCallout(HEALTHY, { rangeStart: Date.now() - 60 * DAY_MS });

    expect(screen.getByTestId('digitalExperienceSessionsRetention').textContent).not.toMatch(
      /\d:\d\d:\d\d|\.\d{3}/
    );
  });

  it('keeps the retention and the missing comparison in one note when both are the case', () => {
    // The previous period of a range that reaches back past the summaries does too: one block,
    // with the second said in a few words.
    renderCallout(HEALTHY, { rangeStart: Date.now() - 60 * DAY_MS, hasNoComparison: true });

    const retention = screen.getByTestId('digitalExperienceSessionsRetention');
    const comparison = screen.getByTestId('digitalExperienceMobileSummariesNoComparison');
    expect(retention.parentElement).toBe(comparison.parentElement);
    expect(comparison).toHaveTextContent('There is nothing to compare with.');
    expect(comparison).not.toHaveTextContent('Mobile sessions cover the last');
  });

  it('says the previous period starts before the days the summaries cover when the KPIs compared nothing', () => {
    // 8 days of summaries: a 7 day range's previous period starts 14 days back.
    renderCallout({ ...HEALTHY, retentionDays: 8 }, { hasNoComparison: true });

    const callout = screen.getByTestId('digitalExperienceMobileSummariesNoComparison');
    expect(callout).toHaveTextContent('No comparison available');
    expect(callout).toHaveTextContent('Mobile sessions cover the last 8 days');
  });

  it('leaves why there is no comparison to the lag warning while the summaries lag', () => {
    renderCallout({ ...HEALTHY, health: 'lagging', lagSeconds: 900 }, { hasNoComparison: true });

    expect(
      screen.queryByTestId('digitalExperienceMobileSummariesNoComparison')
    ).not.toBeInTheDocument();
  });

  it('leaves the retention and the comparison to the building callout while the summaries build', () => {
    renderCallout(
      { ...HEALTHY, rebuilding: true },
      { rangeStart: Date.now() - 60 * DAY_MS, hasNoComparison: true }
    );

    expect(screen.getByTestId('digitalExperienceMobileSummariesRebuilding')).toBeVisible();
    expect(screen.queryByTestId('digitalExperienceSessionsRetention')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('digitalExperienceMobileSummariesNoComparison')
    ).not.toBeInTheDocument();
  });

  it('says nothing about a comparison before the summaries are set up', () => {
    renderCallout(NOT_SET_UP, { hasNoComparison: true });

    expect(
      screen.queryByTestId('digitalExperienceMobileSummariesNoComparison')
    ).not.toBeInTheDocument();
  });

  it('shows up to when events are in the summaries when they are healthy', () => {
    renderCallout(HEALTHY);

    expect(screen.getByTestId('digitalExperienceSessionsFreshness')).toHaveTextContent(
      'Includes events up to'
    );
  });
});
