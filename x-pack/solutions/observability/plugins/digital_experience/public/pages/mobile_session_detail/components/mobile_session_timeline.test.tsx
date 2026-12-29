/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type {
  MobileSessionSummary,
  MobileSessionTimelineCounts,
  MobileSessionTimelineEvent,
  MobileSessionTimelineKind,
} from '../../../../common/mobile/sessions';
import { createFormatters } from '../../../hooks/use_formatters';
import { createUiSettingsMock } from '../../../test_utils/ui_settings_mock';
import { MobileSessionTimeline } from './mobile_session_timeline';

jest.mock('../../../hooks/use_trace_href', () => ({
  useTraceHref: () => () => undefined,
  useTraceDiscoverHref: () => () => undefined,
}));

const eventOf = (
  index: number,
  kind: MobileSessionTimelineKind,
  overrides: Partial<MobileSessionTimelineEvent> = {}
): MobileSessionTimelineEvent => ({
  kind,
  name: `${kind} ${index}`,
  timestamp: new Date(Date.parse('2026-11-10T10:00:00.000Z') + index * 1000).toISOString(),
  reportedAt: null,
  offsetMs: index * 1000,
  page: null,
  detail: null,
  stacktrace: null,
  traceId: null,
  spanId: null,
  statusCode: null,
  durationMs: null,
  failed: kind === 'crash' || kind === 'error',
  severity: null,
  freezeKind: null,
  thresholdMs: null,
  fatal: null,
  ...overrides,
});

const countsOf = (events: MobileSessionTimelineEvent[]): MobileSessionTimelineCounts => {
  const counts: MobileSessionTimelineCounts = {
    crash: 0,
    freeze: 0,
    error: 0,
    request: 0,
    screen: 0,
    tap: 0,
    log: 0,
  };
  events.forEach(({ kind }) => {
    counts[kind] += 1;
  });
  return counts;
};

const renderTimeline = (events: MobileSessionTimelineEvent[]) =>
  render(
    <I18nProvider>
      <EuiProvider>
        <MobileSessionTimeline
          session={{ cluster: null } as MobileSessionSummary}
          events={events}
          counts={countsOf(events)}
          formatters={createFormatters(createUiSettingsMock())}
        />
      </EuiProvider>
    </I18nProvider>
  );

const listedRows = () => screen.queryAllByTestId(/^digitalExperienceMobileTimelineEvent-/);

describe('MobileSessionTimeline', () => {
  it('shows an offset as minutes and seconds, as the web session timeline does', () => {
    renderTimeline([eventOf(125, 'tap')]);

    expect(screen.getByText('2:05')).toBeInTheDocument();
  });

  describe('a session of many events', () => {
    const taps = Array.from({ length: 450 }, (_, index) => eventOf(index, 'tap'));

    it('lists the first events, and more on request', () => {
      renderTimeline(taps);

      expect(listedRows()).toHaveLength(200);
      fireEvent.click(screen.getByTestId('digitalExperienceMobileTimelineShowMore'));
      expect(listedRows()).toHaveLength(400);
      fireEvent.click(screen.getByTestId('digitalExperienceMobileTimelineShowMore'));
      expect(listedRows()).toHaveLength(450);
      expect(
        screen.queryByTestId('digitalExperienceMobileTimelineShowMore')
      ).not.toBeInTheDocument();
    });

    it('lists the crash it is asked to jump to, whatever the events shown', () => {
      renderTimeline([...taps, eventOf(450, 'crash', { detail: 'Unexpected nil' })]);
      expect(screen.queryByTestId('digitalExperienceMobileTimelineEvent-crash')).toBeNull();

      fireEvent.click(screen.getByTestId('digitalExperienceMobileTimelineJumpCrash'));

      expect(screen.getByTestId('digitalExperienceMobileTimelineEvent-crash')).toBeInTheDocument();
      expect(
        screen.getByTestId('digitalExperienceMobileTimelineEventDetail-450')
      ).toBeInTheDocument();
    });
  });

  describe('searching', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('filters the events once the user pauses typing, not at each key', () => {
      renderTimeline([eventOf(0, 'tap', { name: 'Pay' }), eventOf(1, 'tap', { name: 'Cancel' })]);
      const field = screen.getByTestId('digitalExperienceMobileTimelineSearch');

      fireEvent.change(field, { target: { value: 'pay' } });
      expect(listedRows()).toHaveLength(2);

      act(() => {
        jest.advanceTimersByTime(300);
      });
      expect(listedRows()).toHaveLength(1);
      expect(screen.getByText('Pay')).toBeInTheDocument();
    });
  });

  it('ends the stepping through issues when a filter hides the issue it is on', () => {
    renderTimeline([
      eventOf(0, 'error'),
      eventOf(1, 'error'),
      eventOf(2, 'tap'),
      eventOf(3, 'crash'),
    ]);

    fireEvent.click(screen.getByTestId('digitalExperienceMobileTimelineNextIssue'));
    fireEvent.click(screen.getByTestId('digitalExperienceMobileTimelineNextIssue'));
    expect(screen.getByText('2 / 3')).toBeInTheDocument();

    // Only the crash stays, so "2 / 1" would be a position it doesn't have.
    fireEvent.click(screen.getByTestId('digitalExperienceMobileTimelineFilter-crash'));

    expect(screen.queryByText(/\d \/ \d/)).not.toBeInTheDocument();
    expect(screen.getByText('1 issue')).toBeInTheDocument();
  });
});
