/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { emptyFrustration } from '../../../../common/frustration';
import type { ApdexThreshold } from '../../../../common/apdex';
import { emptyWebVitals, type SessionSummary } from '../../../../common/sessions';
import { createFormatters } from '../../../hooks/use_formatters';
import { createUiSettingsMock } from '../../../test_utils/ui_settings_mock';
import { sessionsListStateOf, type SessionsListState } from '../hooks/use_sessions_list_query';
import {
  SESSIONS_HIDDEN_BY_DEFAULT,
  SESSIONS_OPTIONAL_COLUMN_IDS,
  SessionsTable,
  type SessionsOptionalColumnId,
} from './sessions_table';

const SESSION: SessionSummary = {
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
  cluster: null,
  kibanaUrl: null,
  entryPage: '/',
  exitPage: '/cart',
  journey: ['/', '/products', '/cart'],
  jsErrorPages: [],
  failedRequestPages: [],
  frustrationPages: [],
  environment: 'production',
  release: null,
  user: 'jane@example.com',
  userAgent: { browser: 'Chrome', browserVersion: '130', os: 'macOS', device: null },
  geo: { countryIso: 'NL', region: null, city: 'Amsterdam' },
  webVitals: emptyWebVitals(),
  experience: 'good',
};

const DEFAULT_COLUMNS = new Set(
  SESSIONS_OPTIONAL_COLUMN_IDS.filter((id) => !SESSIONS_HIDDEN_BY_DEFAULT.includes(id))
);

const formatters = createFormatters(createUiSettingsMock());

const onChange = jest.fn();
const onOpenSession = jest.fn();

const renderTable = (
  state: Partial<SessionsListState> = {},
  {
    visibleColumns = DEFAULT_COLUMNS,
    sessions = [SESSION],
    apdexThreshold = { thresholdMs: 3000, isDefault: true },
  }: {
    visibleColumns?: ReadonlySet<SessionsOptionalColumnId>;
    sessions?: SessionSummary[];
    /** `null` before the list answers, so the T is unknown. */
    apdexThreshold?: ApdexThreshold | null;
  } = {}
) =>
  render(
    <SessionsTable
      sessions={sessions}
      total={60}
      state={{ ...sessionsListStateOf({}), ...state }}
      isLoading={false}
      noItemsMessage="No sessions"
      formatters={formatters}
      sessionHref={(sessionId, focus) => `/sessions/${sessionId}${focus ? `?focus=${focus}` : ''}`}
      visibleColumns={visibleColumns}
      onOpenSession={onOpenSession}
      onVisibleColumnsChange={jest.fn()}
      onChange={onChange}
      apdexThreshold={apdexThreshold ?? undefined}
    />,
    {
      wrapper: ({ children }) => (
        <I18nProvider>
          <EuiProvider>{children}</EuiProvider>
        </I18nProvider>
      ),
    }
  );

const columnHeaderButton = (name: RegExp) =>
  within(screen.getByTestId('digitalExperienceSessionsTable')).getByRole('button', { name });

beforeEach(() => {
  onChange.mockClear();
  onOpenSession.mockClear();
});

describe('SessionsTable', () => {
  it.each([
    [/^Time/, 'duration_ms'],
    [/^JS errors/, 'js_error_count'],
    [/^Frustration/, 'frustration_count'],
  ])('sorts by %s, ascending first', (name, sortField) => {
    renderTable({}, { visibleColumns: new Set(SESSIONS_OPTIONAL_COLUMN_IDS) });

    fireEvent.click(columnHeaderButton(name));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ sortField, sortDirection: 'asc' });
  });

  it('marks the column it is sorted by', () => {
    renderTable(
      { sortField: 'frustration_count', sortDirection: 'asc' },
      { visibleColumns: new Set(SESSIONS_OPTIONAL_COLUMN_IDS) }
    );

    expect(screen.getByRole('columnheader', { name: /^Frustration/ })).toHaveAttribute(
      'aria-sort',
      'ascending'
    );
  });

  it('pages', () => {
    renderTable({ sortField: 'duration_ms', sortDirection: 'asc' });

    fireEvent.click(screen.getByTestId('pagination-button-1'));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ page: '1' });
  });

  it('leaves the first page out of the URL, as it is the default', () => {
    renderTable({ page: 1 });

    fireEvent.click(screen.getByTestId('pagination-button-0'));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ page: undefined });
  });
});

describe('SessionsTable rows', () => {
  const GRACE: SessionSummary = {
    ...SESSION,
    sessionId: 'a3f9c1e2deadbeef',
    user: null,
    userAgent: { browser: 'Safari', browserVersion: '604.1.38', os: 'iOS', device: null },
    geo: { countryIso: 'US', region: null, city: null },
    jsErrorCount: 0,
    failedRequestCount: 0,
    hasReplay: false,
  };

  it('shows the time only of a session from today, the day too of an earlier one', () => {
    renderTable(
      {},
      {
        sessions: [
          { ...GRACE, startTime: new Date().toISOString() },
          { ...SESSION, startTime: '2026-10-20T10:00:00.000Z' },
        ],
      }
    );

    const [today, earlier] = screen.getAllByTestId('digitalExperienceSessionLink');
    expect(today).toHaveTextContent(/^\d{1,2}:\d{2}:\d{2}/);
    expect(earlier).toHaveTextContent(/^Oct 20, /);
  });

  it('shows the start of the session ID, which copies the whole one', () => {
    renderTable({}, { sessions: [GRACE] });

    expect(screen.getByText('a3f9c1e2')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceSessionCopyId')).toHaveAttribute(
      'aria-label',
      'Copy session ID a3f9c1e2deadbeef'
    );
  });

  it('says who it was and what they used, without the minor browser version', () => {
    renderTable({}, { sessions: [SESSION, GRACE] });

    expect(screen.getByText('jane@example.com')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Chrome 130 · macOS · NL' })).toHaveTextContent('NL');
    expect(screen.getByText('Anonymous')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Safari 604 · iOS · US' })).toHaveTextContent('US');
  });

  it('keeps the text when a browser or OS has no icon', () => {
    renderTable(
      {},
      {
        sessions: [
          { ...SESSION, userAgent: { ...SESSION.userAgent, browser: 'Other', os: 'FreeBSD' } },
        ],
      }
    );
    expect(screen.getByText('Other 130')).toBeInTheDocument();
    expect(screen.getByText('FreeBSD')).toBeInTheDocument();
  });

  it('opens the session when its row is clicked, but not when a control in it is', () => {
    // jsdom has no clipboard command for the copy button to call.
    document.execCommand = jest.fn();
    renderTable();

    fireEvent.click(screen.getByRole('img', { name: 'Chrome 130 · macOS · NL' }));
    expect(onOpenSession).toHaveBeenCalledWith('/sessions/session-1');

    onOpenSession.mockClear();
    fireEvent.click(screen.getByTestId('digitalExperienceSessionCopyId'));
    fireEvent.click(screen.getByTestId('digitalExperienceSessionLink'));
    expect(onOpenSession).not.toHaveBeenCalled();
  });

  it('expands one journey at a time without opening a session', () => {
    renderTable(
      {},
      {
        sessions: [
          { ...SESSION, failedRequestPages: ['/products'], frustrationPages: ['/products'] },
          GRACE,
        ],
      }
    );
    const [first, second] = screen.getAllByTestId('digitalExperienceSessionJourney');
    fireEvent.click(within(first).getByText('3 pages'));
    expect(first).toHaveAttribute('aria-expanded', 'true');
    const details = screen.getByRole('list', { name: 'First visits and exit page' });
    const pages = within(details).getAllByRole('listitem');
    expect(pages).toHaveLength(3);
    expect(pages[0]).toHaveTextContent('/');
    expect(pages[1]).toHaveTextContent('/products');
    expect(pages[1]).toHaveTextContent('Failed request');
    expect(pages[1]).toHaveTextContent('Frustration');
    expect(pages[2]).toHaveTextContent('/cart');
    fireEvent.click(within(details).getByText('/products'));
    fireEvent.click(second);
    expect(first).toHaveAttribute('aria-expanded', 'false');
    expect(second).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(second);
    expect(second).toHaveAttribute('aria-expanded', 'false');
    expect(onOpenSession).not.toHaveBeenCalled();
  });

  it('shows the issues of a session as counts, and none for a clean one', () => {
    renderTable(
      {},
      {
        sessions: [
          { ...SESSION, frustration: { rageClicks: 1, deadClicks: 0, errorClicks: 0, total: 1 } },
          { ...GRACE, user: 'clean' },
        ],
      }
    );

    const [issues] = screen.getAllByTestId('digitalExperienceSessionJsErrors');
    expect(issues).toHaveTextContent('2');
    expect(screen.getAllByTestId('digitalExperienceSessionFailedRequests')).toHaveLength(1);
    expect(screen.getAllByTestId('digitalExperienceSessionFrustration')).toHaveLength(1);
  });

  it('leaves an issue out of the issues once it has a column of its own', () => {
    renderTable({}, { visibleColumns: new Set<SessionsOptionalColumnId>(['issues', 'jsErrors']) });

    // The count is in its column, as a badge, and not twice.
    expect(screen.getAllByTestId('digitalExperienceSessionJsErrors')).toHaveLength(1);
    expect(screen.getByTestId('digitalExperienceSessionFailedRequests')).toBeInTheDocument();
  });

  it('puts the play link in the Replay column by default', () => {
    renderTable({}, { sessions: [{ ...SESSION, hasReplay: true }] });

    const replayIndex = screen
      .getAllByRole('columnheader')
      .indexOf(screen.getByRole('columnheader', { name: 'Replay' }));
    const link = screen.getByTestId('digitalExperienceSessionPlayReplay');
    expect(screen.getAllByRole('cell')[replayIndex]).toContainElement(link);
    expect(link).toHaveAttribute('href', '/sessions/session-1?focus=replay');
    fireEvent.click(link);
    expect(onOpenSession).not.toHaveBeenCalled();
  });

  it('respects a hidden Replay column even when Issues is visible', () => {
    renderTable(
      {},
      { visibleColumns: new Set(['issues']), sessions: [{ ...SESSION, hasReplay: true }] }
    );

    expect(screen.queryByRole('columnheader', { name: 'Replay' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceSessionPlayReplay')).not.toBeInTheDocument();
  });

  it('keeps the column selector in the last header cell, and says how many columns show', () => {
    renderTable();

    const headers = within(screen.getByTestId('digitalExperienceSessionsTable')).getAllByRole(
      'columnheader'
    );
    expect(
      within(headers[headers.length - 1]).getByTestId('digitalExperienceColumnSelector')
    ).toHaveAttribute(
      'aria-label',
      `Columns, ${3 + DEFAULT_COLUMNS.size} of ${3 + SESSIONS_OPTIONAL_COLUMN_IDS.length} shown`
    );
  });

  it('shows time, experience, issues and replay by default, and the rest on request', () => {
    expect([...DEFAULT_COLUMNS]).toEqual(['duration', 'experience', 'issues', 'replay']);
  });
});

describe('SessionsTable Experience column', () => {
  it('shows after Time, visible by default, with the web rule and the default T in its header', () => {
    renderTable();

    const headers = within(screen.getByTestId('digitalExperienceSessionsTable'))
      .getAllByRole('columnheader')
      .map((header) => header.textContent);
    expect(headers.findIndex((text) => text?.startsWith('Experience'))).toBe(
      headers.findIndex((text) => text?.startsWith('Time')) + 1
    );

    fireEvent.click(screen.getByTestId('digitalExperienceWebRatingInfo'));
    expect(screen.getByTestId('digitalExperienceWebRatingInfoContent')).toHaveTextContent(
      'a page load time (p75) above 3 s'
    );
  });

  it('explains no rule until the T the sessions were rated with is known', () => {
    renderTable({}, { apdexThreshold: null });

    expect(screen.queryByTestId('digitalExperienceWebRatingInfo')).not.toBeInTheDocument();
  });

  it.each([
    ['good', 'Good'],
    ['tolerating', 'Tolerating'],
    ['frustrated', 'Frustrated'],
  ] as const)('shows a %s session as %s', (experience, label) => {
    renderTable({}, { sessions: [{ ...SESSION, experience }] });

    expect(
      screen.getByTestId(`digitalExperienceSessionExperience-${experience}`)
    ).toHaveTextContent(label);
  });

  it('is not sortable', () => {
    renderTable();

    expect(
      within(screen.getByTestId('digitalExperienceSessionsTable')).queryByRole('button', {
        name: /^Experience/,
      })
    ).not.toBeInTheDocument();
  });
});

describe('SessionsTable Replay column', () => {
  it('distinguishes recorded, unrecorded and unknown sessions even when Issues is hidden', () => {
    renderTable(
      {},
      {
        visibleColumns: new Set(['replay']),
        sessions: [
          { ...SESSION, sessionId: 'with-replay', hasReplay: true },
          { ...SESSION, sessionId: 'without-replay', hasReplay: false },
          { ...SESSION, sessionId: 'unknown-replay', hasReplay: null },
        ],
      }
    );

    expect(screen.getByTestId('digitalExperienceSessionPlayReplay')).toHaveAttribute(
      'href',
      '/sessions/with-replay?focus=replay'
    );
    expect(screen.getByTestId('digitalExperienceSessionRow-without-replay')).toHaveTextContent(
      'No'
    );
    expect(screen.getByTestId('digitalExperienceSessionRow-unknown-replay')).not.toHaveTextContent(
      /Yes|No/
    );
  });
});
