/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { JsErrorSummary } from '../../../../common/types/errors';
import { createUiSettingsMock } from '../../../test_utils/ui_settings_mock';
import { JsErrorSummaryPanel } from './js_error_summary';

const mockUiSettings = createUiSettingsMock();
jest.mock('../../../hooks/use_kibana_services', () => ({
  useKibanaServices: () => ({ uiSettings: mockUiSettings }),
}));
jest.mock('@elastic/charts', () => ({
  ...jest.requireActual('@elastic/charts'),
  Chart: () => null,
}));

const range = { start: '2026-12-13T20:00:00Z', end: '2026-12-13T21:00:00Z' };
const summary: JsErrorSummary = {
  current: { total: 30, groups: 6, sessions: 15, pageViews: 1200 },
  previous: { total: 20, groups: 5, sessions: 25, pageViews: 400 },
  histogram: [12, 18],
};

const renderSummary = (data: JsErrorSummary) =>
  render(<JsErrorSummaryPanel summary={data} range={range} />, { wrapper: EuiProvider });

const metric = (name: string) => within(screen.getByRole('group', { name }));

describe('JsErrorSummaryPanel', () => {
  it('compares all three counts and normalizes each rate by its own page views', () => {
    renderSummary(summary);
    expect(metric('Total JS errors').getByText('+50%')).toBeInTheDocument();
    expect(metric('Unique groups').getByText('+20%')).toBeInTheDocument();
    expect(metric('Affected sessions').getByText('-40%')).toBeInTheDocument();
    const rate = metric('JS error rate');
    expect(rate.getByText('2.50')).toBeInTheDocument();
    expect(rate.getByText('-50%')).toBeInTheDocument();
    expect(rate.getByText('Errors per 100 page views')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceErrorTimeline')).toHaveTextContent(
      'Peak · 18 errors'
    );
  });

  it('explains the observed-session denominator separately from the count comparison', async () => {
    const user = userEvent.setup();
    renderSummary({
      ...summary,
      current: { ...summary.current, totalSessions: 60 },
      releases: [{ version: '1.5.0', firstSeen: '2026-12-13T20:15:00Z' }],
    });
    const sessions = metric('Affected sessions');
    expect(sessions.getByText(/25\.00%/)).toBeInTheDocument();
    expect(sessions.getByText('-40%')).toBeInTheDocument();
    expect(screen.getByText('First observed: 1.5.0')).toBeInTheDocument();
    await user.hover(sessions.getByText('How affected session rate is calculated'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      '15 of 60 observed sessions had a JS error. Observed sessions are distinct session IDs on navigation or JS error events'
    );
  });

  it.each([
    { totalSessions: undefined },
    { totalSessions: 0, sessions: 0 },
    { totalSessions: 30, sessions: 0 },
  ])('hides the rate without session coverage: %p', (current) => {
    renderSummary({ ...summary, current: { ...summary.current, ...current } });
    expect(metric('Affected sessions').queryByText(/session rate/)).not.toBeInTheDocument();
  });

  it('shows zero impact when navigation sessions were observed and no errors occurred', () => {
    renderSummary({
      ...summary,
      current: { ...summary.current, total: 0, sessions: 0, totalSessions: 30 },
    });
    expect(metric('Affected sessions').getByText(/0\.00%/)).toBeInTheDocument();
  });

  it('does not report zero errors per 100 views when no views were recorded', () => {
    renderSummary({ ...summary, current: { ...summary.current, pageViews: 0 } });
    expect(metric('JS error rate').getByText('—')).toBeInTheDocument();
    expect(metric('JS error rate').queryByText(/%|From 0/)).not.toBeInTheDocument();
  });

  it.each([
    { total: 20, pageViews: 0 },
    { total: 0, pageViews: 400 },
  ])('omits the rate change with an undefined or zero baseline: %p', (previous) => {
    renderSummary({ ...summary, previous: { ...summary.previous, ...previous } });
    expect(metric('JS error rate').getByText('2.50')).toBeInTheDocument();
    expect(metric('JS error rate').queryByText(/%|From 0/)).not.toBeInTheDocument();
  });
});
