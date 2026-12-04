/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { emptyFrustration } from '../../../../common/frustration';
import { emptyWebVitals } from '../../../../common/sessions';
import type { SessionSummary } from '../../../../common/sessions';
import type { Formatters } from '../../../hooks/use_formatters';
import { sessionsListStateOf } from '../hooks/use_sessions_list_query';
import { SessionsTable } from './sessions_table';

jest.mock('./replay_duration_button', () => ({
  ReplayDurationButton: ({ duration }: { duration: string }) => (
    <button type="button">{duration}</button>
  ),
}));

const formatters: Formatters = {
  formatNumber: String,
  formatPercent: String,
  formatPrecisePercent: String,
  formatErrorRate: String,
  formatDecimal: String,
  formatKpiPercent: String,
  formatSignedNumber: String,
  formatSignedPercent: String,
  formatDate: String,
  timeZone: 'UTC',
};

const session = (overrides: Partial<SessionSummary>): SessionSummary => ({
  sessionId: 'session-1',
  serviceName: 'shop',
  startTime: '2026-10-20T10:00:00.000Z',
  endTime: '2026-10-20T10:03:20.000Z',
  durationMs: 200_000,
  eventCount: 40,
  pageViewCount: 3,
  pageLoadCount: 1,
  clickCount: 7,
  jsErrorCount: 2,
  httpRequestCount: 12,
  failedRequestCount: 1,
  frustration: emptyFrustration(),
  bounced: false,
  hasReplay: null,
  entryPage: '/',
  exitPage: '/cart',
  journey: ['/', '/products', '/cart'],
  environment: 'production',
  user: 'jane@example.com',
  userAgent: { browser: 'Chrome', browserVersion: '130', os: 'macOS', device: null },
  geo: { countryIso: 'NL', region: null, city: 'Amsterdam' },
  webVitals: emptyWebVitals(),
  ...overrides,
});

const renderTable = (sessions: SessionSummary[]) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <SessionsTable
          sessions={sessions}
          total={sessions.length}
          state={sessionsListStateOf({})}
          isLoading={false}
          noItemsMessage="No sessions"
          formatters={formatters}
          sessionHref={(id) => `/sessions/${id}`}
          visibleColumns={new Set(['replay'] as const)}
          onChange={jest.fn()}
        />
      </I18nProvider>
    </EuiProvider>
  );

const replayCell = (sessionId: string): HTMLElement => {
  const row = screen.getByText(sessionId).closest('tr');
  if (!row) {
    throw new Error(`No row for ${sessionId}`);
  }
  const cells = within(row).getAllByRole('cell');
  return cells[cells.length - 1];
};

describe('SessionsTable Has replay column', () => {
  it('tells a session with a recording from one without, and leaves a summary that predates the field empty', () => {
    renderTable([
      session({ sessionId: 'with-replay', user: 'with-replay', hasReplay: true }),
      session({ sessionId: 'without-replay', user: 'without-replay', hasReplay: false }),
      session({ sessionId: 'unknown-replay', user: 'unknown-replay', hasReplay: null }),
    ]);

    expect(replayCell('with-replay')).toHaveTextContent('Yes');
    expect(replayCell('without-replay')).toHaveTextContent('No');
    expect(replayCell('unknown-replay')).not.toHaveTextContent(/Yes|No/);
  });
});
