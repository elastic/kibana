/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import type { SessionReplayTab } from '../../../../common/sessions';
import type { Formatters } from '../../../hooks/use_formatters';
import { ReplayRecordingDetails, ReplayTrigger } from './replay_recording_details';

const formatters: Formatters = {
  formatNumber: (value) => String(value),
  formatPercent: (share) => String(share),
  formatPrecisePercent: (share) => String(share),
  formatErrorRate: (rate) => String(rate),
  formatDecimal: (value, decimals) => value.toFixed(decimals),
  formatKpiPercent: (share) => String(share),
  formatSignedNumber: (value) => String(value),
  formatSignedPercent: (share) => String(share),
  formatDate: (date) => `date-${date}`,
  timeZone: 'UTC',
};

const tab = (tabId: string, overrides: Partial<SessionReplayTab> = {}): SessionReplayTab => ({
  tabId,
  startTimestamp: 1_000,
  endTimestamp: 9_000,
  segments: 1,
  playableSegments: 1,
  trigger: 'sampled',
  ...overrides,
});

const renderDetails = (
  tabs: SessionReplayTab[],
  tabId: string | null,
  onTabChange: (tabId: string) => void = jest.fn()
) =>
  render(
    <EuiProvider>
      <ReplayRecordingDetails
        tabs={tabs}
        tabId={tabId}
        formatters={formatters}
        onTabChange={onTabChange}
      />
    </EuiProvider>
  );

describe('ReplayRecordingDetails', () => {
  it('shows nothing for a session without a recording', () => {
    const { container } = renderDetails([], null);

    expect(container).toBeEmptyDOMElement();
  });

  it('offers no choice of tab when the session recorded one', () => {
    renderDetails([tab('tab-1')], 'tab-1');

    expect(screen.queryByTestId('digitalExperienceSessionReplayTabSelect')).not.toBeInTheDocument();
  });

  it('lists the tabs in the order they started, and plays the one chosen', () => {
    renderDetails([tab('tab-1'), tab('tab-2', { segments: 3, playableSegments: 3 })], 'tab-2');

    const select = screen.getByTestId('digitalExperienceSessionReplayTabSelect');
    expect(select).toHaveValue('tab-2');
    expect(
      Array.from(select.querySelectorAll('option')).map((option) => option.textContent)
    ).toEqual(['Tab 1 · date-1000 · 1 page load', 'Tab 2 · date-1000 · 3 page loads']);
  });

  it('asks for another tab when one is chosen', () => {
    const onTabChange = jest.fn();
    renderDetails([tab('tab-1'), tab('tab-2')], 'tab-1', onTabChange);

    fireEvent.change(screen.getByTestId('digitalExperienceSessionReplayTabSelect'), {
      target: { value: 'tab-2' },
    });

    expect(onTabChange).toHaveBeenCalledWith('tab-2');
  });

  it('shows nothing when there is no choice of tab and nothing to warn about', () => {
    const { container } = renderDetails([tab('tab-1')], 'tab-1');

    expect(container).toBeEmptyDOMElement();
  });

  it('warns about the page loads that cannot be played, and only then', () => {
    const { rerender } = renderDetails(
      [tab('tab-1', { segments: 3, playableSegments: 1 })],
      'tab-1'
    );

    expect(screen.getByTestId('digitalExperienceSessionReplayUnplayable')).toHaveTextContent(
      '2 page loads of 3 in this tab cannot be played'
    );

    rerender(
      <EuiProvider>
        <ReplayRecordingDetails
          tabs={[tab('tab-1', { segments: 3, playableSegments: 3 })]}
          tabId="tab-1"
          formatters={formatters}
          onTabChange={jest.fn()}
        />
      </EuiProvider>
    );

    expect(
      screen.queryByTestId('digitalExperienceSessionReplayUnplayable')
    ).not.toBeInTheDocument();
  });
});

describe('ReplayTrigger', () => {
  it.each([
    ['sampled', 'Recorded from the start'],
    ['error', 'Recorded from an error'],
  ] as const)('says how a %s recording was started', (trigger, label) => {
    render(
      <EuiProvider>
        <ReplayTrigger trigger={trigger} />
      </EuiProvider>
    );

    const badge = screen.getByTestId('digitalExperienceSessionReplayTrigger');
    expect(badge).toHaveTextContent(label);
    expect(badge).toHaveAttribute('data-trigger', trigger);
  });

  it('says nothing when the recording does not say how it was started', () => {
    const { container } = render(
      <EuiProvider>
        <ReplayTrigger trigger={null} />
      </EuiProvider>
    );

    expect(container).toBeEmptyDOMElement();
  });
});
