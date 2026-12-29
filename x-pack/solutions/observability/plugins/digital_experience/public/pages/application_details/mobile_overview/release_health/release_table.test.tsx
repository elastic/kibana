/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { MAX_RELEASE_LENGTH } from '../../../../../common/filter_lengths';
import { OTHER_RELEASE_KEY } from '../../../../../common/mobile/releases';
import type { MobileReleaseRow } from '../../../../../common/types/mobile';
import { createFormatters, useFormatters } from '../../../../hooks/use_formatters';
import { createUiSettingsMock } from '../../../../test_utils/ui_settings_mock';
import { getReleaseColors } from './release_colors';
import { TEST_VIS_COLORS } from './release_colors.test_helpers';
import { DEFAULT_RELEASE_SORT, ReleaseTable, sortReleases } from './release_table';

jest.mock('../../../../hooks/use_formatters', () => ({
  ...jest.requireActual('../../../../hooks/use_formatters'),
  useFormatters: jest.fn(),
}));

const RELEASES: MobileReleaseRow[] = [
  {
    release: '2.0.0',
    isOther: false,
    sessions: 600,
    users: 150,
    crashRate: 0.005,
    errorRate: 0.256,
    freezesReported: true,
    freezeRate: 0.0125,
    coldStart: 2600,
    coldStarts: 120,
  },
  {
    release: '1.5.0',
    isOther: false,
    sessions: 300,
    users: 200,
    crashRate: 0,
    errorRate: 0.1,
    freezesReported: true,
    freezeRate: 0,
    coldStart: null,
    coldStarts: 0,
  },
  {
    release: '1.0.0',
    isOther: false,
    sessions: 60,
    users: 40,
    crashRate: null,
    errorRate: null,
    freezesReported: true,
    freezeRate: null,
    coldStart: null,
    coldStarts: 0,
  },
  {
    release: OTHER_RELEASE_KEY,
    isOther: true,
    sessions: 40,
    users: 500,
    crashRate: null,
    errorRate: null,
    freezesReported: true,
    freezeRate: null,
    coldStart: null,
    coldStarts: 0,
  },
];

const onToggleRelease = jest.fn();

/** The table with its sort kept above it, as the release health keeps it. */
function SortedTable(props: Omit<React.ComponentProps<typeof ReleaseTable>, 'sort' | 'onSort'>) {
  const [sort, setSort] = useState(DEFAULT_RELEASE_SORT);
  return <ReleaseTable {...props} sort={sort} onSort={setSort} />;
}

/** An included release limits the rows to the included ones, as the route reads them. */
const renderTable = (selectedReleases: string[] = [], canAddRelease = true) => {
  const releases =
    selectedReleases.length > 0
      ? RELEASES.filter(({ release }) => selectedReleases.includes(release))
      : RELEASES;
  return render(
    <SortedTable
      releases={releases}
      colors={getReleaseColors(releases, TEST_VIS_COLORS)}
      selectedReleases={selectedReleases}
      onToggleRelease={onToggleRelease}
      canAddRelease={canAddRelease}
    />,
    {
      wrapper: ({ children }) => (
        <I18nProvider>
          <EuiProvider>{children}</EuiProvider>
        </I18nProvider>
      ),
    }
  );
};

const row = (release: string) => screen.getByTestId(`digitalExperienceMobileReleaseRow-${release}`);

const releasesInOrder = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map(
      (tableRow) => within(tableRow).getByTestId('digitalExperienceMobileReleaseName').textContent
    );

beforeEach(() => {
  onToggleRelease.mockClear();
  jest.mocked(useFormatters).mockReturnValue(createFormatters(createUiSettingsMock()));
});

describe('ReleaseTable', () => {
  it('has a column for the release, sessions, users, rates and cold start', () => {
    renderTable();

    [
      'Release',
      'Sessions',
      'Users',
      'Crash rate',
      'Error rate',
      'Freeze rate',
      'Avg. cold start',
    ].forEach((name) => {
      expect(screen.getByRole('columnheader', { name: new RegExp(name) })).toBeInTheDocument();
    });
  });

  it('labels the "Other" row, and keeps it last', () => {
    renderTable();

    expect(releasesInOrder()).toEqual(['2.0.0', '1.5.0', '1.0.0', 'Other']);
  });

  it('shows a share with one decimal at most, e.g. 91.7%', () => {
    render(
      <SortedTable
        releases={[
          {
            release: '2.0.0',
            isOther: false,
            sessions: 11,
            users: 1,
            crashRate: null,
            errorRate: null,
            freezesReported: true,
            freezeRate: null,
            coldStart: null,
            coldStarts: 0,
          },
          {
            release: '1.0.0',
            isOther: false,
            sessions: 1,
            users: 1,
            crashRate: null,
            errorRate: null,
            freezesReported: true,
            freezeRate: null,
            coldStart: null,
            coldStarts: 0,
          },
        ]}
        colors={new Map()}
        selectedReleases={[]}
        onToggleRelease={onToggleRelease}
        canAddRelease
      />,
      {
        wrapper: ({ children }) => (
          <I18nProvider>
            <EuiProvider>{children}</EuiProvider>
          </I18nProvider>
        ),
      }
    );

    expect(row('2.0.0')).toHaveTextContent('11 (91.7%)');
  });

  it("shows each release's share of the sessions", () => {
    renderTable();

    expect(row('2.0.0')).toHaveTextContent('600 (60%)');
    expect(row('')).toHaveTextContent('40 (4%)');
  });

  it('shows the crash rate with two decimals, and "Not enough data" below the floor', async () => {
    renderTable();

    const crashRate = (release: string) =>
      within(row(release)).getByTestId('digitalExperienceMobileReleaseCrashRate');
    expect(crashRate('2.0.0')).toHaveTextContent('0.50%');
    expect(crashRate('1.5.0')).toHaveTextContent('0.00%');
    expect(crashRate('1.0.0')).toHaveTextContent('Not enough data');
    expect(crashRate('')).toHaveTextContent('Not enough data');

    const header = screen.getByRole('columnheader', { name: /Crash rate/ });
    fireEvent.mouseOver(within(header).getByTestId('tableHeaderSortButton'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      /ANRs, hangs, handled exceptions and fatal JavaScript errors are not counted as crashes\./
    );
  });

  it('shows the error rate with two decimals, and "Not enough data" below the floor', () => {
    renderTable();

    expect(row('2.0.0')).toHaveTextContent('0.26');
    expect(within(row('2.0.0')).queryByText('Not enough data')).toBeNull();
    expect(
      within(row('1.0.0')).getByTestId('digitalExperienceMobileReleaseErrorRate')
    ).toHaveTextContent('Not enough data');
  });

  it("shows no freeze rate, not a 0%, for a release whose platforms' SDKs reported no freeze", async () => {
    const releases = RELEASES.map((release) =>
      release.release === '1.5.0'
        ? { ...release, freezesReported: false, freezeRate: null }
        : release
    );
    render(
      <SortedTable
        releases={releases}
        colors={getReleaseColors(releases, TEST_VIS_COLORS)}
        selectedReleases={[]}
        onToggleRelease={onToggleRelease}
        canAddRelease
      />,
      {
        wrapper: ({ children }) => (
          <I18nProvider>
            <EuiProvider>{children}</EuiProvider>
          </I18nProvider>
        ),
      }
    );

    const freezeRate = within(row('1.5.0')).getByTestId('digitalExperienceMobileReleaseFreezeRate');
    expect(freezeRate).not.toHaveTextContent('%');
    expect(freezeRate).not.toHaveTextContent('Not enough data');
    fireEvent.mouseOver(freezeRate.querySelector('[tabindex="0"]') as Element);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      "EDOT hasn't reported an ANR (Android) or a hang (iOS) for this application on this release's platforms"
    );
    expect(
      within(row('2.0.0')).getByTestId('digitalExperienceMobileReleaseFreezeRate')
    ).toHaveTextContent('1.25%');
  });

  it("says why there's no freeze rate when whether the application reports freezes couldn't be read", async () => {
    const releases = RELEASES.map((release) => ({
      ...release,
      freezesReported: null,
      freezeRate: null,
    }));
    render(
      <SortedTable
        releases={releases}
        colors={getReleaseColors(releases, TEST_VIS_COLORS)}
        selectedReleases={[]}
        onToggleRelease={onToggleRelease}
        canAddRelease
      />,
      {
        wrapper: ({ children }) => (
          <I18nProvider>
            <EuiProvider>{children}</EuiProvider>
          </I18nProvider>
        ),
      }
    );

    const freezeRate = within(row('2.0.0')).getByTestId('digitalExperienceMobileReleaseFreezeRate');
    expect(freezeRate).not.toHaveTextContent('%');
    fireEvent.mouseOver(freezeRate.querySelector('[tabindex="0"]') as Element);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      "Couldn't check whether EDOT reports this application's freezes"
    );
    expect(
      within(row('2.0.0')).getByTestId('digitalExperienceMobileReleaseCrashRate')
    ).toHaveTextContent('0.50%');
  });

  it('shows the share of sessions with a freeze with two decimals, and "Not enough data" below the floor', async () => {
    renderTable();

    const freezeRate = (release: string) =>
      within(row(release)).getByTestId('digitalExperienceMobileReleaseFreezeRate');
    expect(freezeRate('2.0.0')).toHaveTextContent('1.25%');
    expect(freezeRate('1.5.0')).toHaveTextContent('0.00%');
    expect(freezeRate('1.0.0')).toHaveTextContent('Not enough data');

    const header = screen.getByRole('columnheader', { name: /Freeze rate/ });
    fireEvent.mouseOver(within(header).getByTestId('tableHeaderSortButton'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      /it counts sessions, not daily users/
    );
  });

  it('shows the average cold start with its count, a dash without cold starts, and holds it back below the floor', async () => {
    renderTable();

    const coldStart = (release: string) =>
      within(row(release)).getByTestId('digitalExperienceMobileReleaseColdStart');
    expect(coldStart('2.0.0')).toHaveTextContent('2.60 s');
    fireEvent.mouseOver(within(coldStart('2.0.0')).getByText('2.60 s'));
    expect(await screen.findByText('120 cold starts')).toBeInTheDocument();
    // Enough sessions, but no cold start
    expect(coldStart('1.5.0')).toHaveTextContent('—');
    // Below 100 sessions, as the error rate
    expect(coldStart('1.0.0')).toHaveTextContent('Not enough data');
    expect(coldStart('')).toHaveTextContent('Not enough data');
  });

  it('adds a release to the filter, and takes it off when it is selected', () => {
    // Without an included release, e.g. with excluded ones only, every release adds itself
    const { unmount } = renderTable();
    fireEvent.click(within(row('1.5.0')).getByRole('button', { name: 'Filter by release 1.5.0' }));
    expect(onToggleRelease).toHaveBeenLastCalledWith('1.5.0');
    unmount();

    // Each included release is a removable pill
    renderTable(['1.5.0', '2.0.0']);
    fireEvent.click(
      within(row('1.5.0')).getByRole('button', { name: 'Stop filtering by release 1.5.0' })
    );
    expect(onToggleRelease).toHaveBeenLastCalledWith('1.5.0');
    expect(
      within(row('2.0.0')).getByRole('button', { name: 'Stop filtering by release 2.0.0' })
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Filter by release/ })).toBeNull();
  });

  it('offers no release to add when the filter is full of excluded ones, saying why', async () => {
    renderTable([], false);

    expect(
      within(row('1.5.0')).queryByRole('button', { name: 'Filter by release 1.5.0' })
    ).not.toBeInTheDocument();
    const full = within(row('1.5.0')).getByTestId('digitalExperienceMobileReleaseFilterFull');
    fireEvent.mouseOver(full);
    expect(
      await screen.findByText('A filter takes up to 10 values. Remove one to pick another.')
    ).toBeInTheDocument();
  });

  it('still takes an included release off when the filter is full', () => {
    renderTable(['2.0.0'], false);

    fireEvent.click(
      within(row('2.0.0')).getByRole('button', { name: 'Stop filtering by release 2.0.0' })
    );
    expect(onToggleRelease).toHaveBeenLastCalledWith('2.0.0');
  });

  it('shows no share while filtered by releases, which would be of those only', () => {
    renderTable(['2.0.0']);

    const sessionsCell = within(row('2.0.0')).getByTestId('digitalExperienceMobileReleaseSessions');
    expect(sessionsCell).toHaveTextContent('600');
    expect(sessionsCell).not.toHaveTextContent('%');
  });

  it('has no filter on "Other", which is no release', () => {
    renderTable();

    expect(within(row('')).queryByRole('button')).toBeNull();
    expect(screen.getAllByTestId('digitalExperienceMobileReleaseFilterLink')).toHaveLength(3);
  });

  it('filters a release at the Unicode limit, but not one longer than the URL accepts', () => {
    const boundaryRelease = `${'v'.repeat(MAX_RELEASE_LENGTH - 1)}😀`;
    const longRelease = 'v'.repeat(MAX_RELEASE_LENGTH + 1);
    render(
      <SortedTable
        releases={[
          {
            ...RELEASES[0],
            release: boundaryRelease,
            sessions: 2,
          },
          {
            ...RELEASES[0],
            release: longRelease,
            sessions: 1,
          },
        ]}
        colors={new Map()}
        selectedReleases={[boundaryRelease]}
        onToggleRelease={onToggleRelease}
        canAddRelease
      />,
      {
        wrapper: ({ children }) => (
          <I18nProvider>
            <EuiProvider>{children}</EuiProvider>
          </I18nProvider>
        ),
      }
    );

    expect(
      within(row(boundaryRelease)).getByRole('button', {
        name: `Stop filtering by release ${boundaryRelease}`,
      })
    ).toBeInTheDocument();
    expect(within(row(longRelease)).getByText(longRelease)).toBeInTheDocument();
    expect(within(row(longRelease)).queryByRole('button')).toBeNull();
  });

  it('sorts by a column, with "Other" still last', () => {
    renderTable();

    fireEvent.click(screen.getByRole('button', { name: /Users/ }));
    expect(releasesInOrder()).toEqual(['1.0.0', '2.0.0', '1.5.0', 'Other']);

    fireEvent.click(screen.getByRole('button', { name: /Users/ }));
    expect(releasesInOrder()).toEqual(['1.5.0', '2.0.0', '1.0.0', 'Other']);
  });
});

describe('sortReleases', () => {
  it('keeps equal releases in the same order, the highest first, whatever the direction', () => {
    const equal = ['1.0.0', '2.0.0', '1.5.0'].map((release) => ({
      release,
      isOther: false,
      sessions: 10,
      users: 1,
      crashRate: null,
      errorRate: null,
      freezesReported: true,
      freezeRate: null,
      coldStart: null,
      coldStarts: 0,
    }));
    const order = (direction: 'asc' | 'desc') =>
      sortReleases(equal, { field: 'sessions', direction }).map(({ release }) => release);

    expect(order('asc')).toEqual(['2.0.0', '1.5.0', '1.0.0']);
    expect(order('desc')).toEqual(['2.0.0', '1.5.0', '1.0.0']);
  });

  it('puts the releases without a crash or error rate after the others, either way, and "Other" last', () => {
    for (const field of ['crashRate', 'errorRate'] as const) {
      const order = (direction: 'asc' | 'desc') =>
        sortReleases(RELEASES, { field, direction }).map(({ release }) => release);

      expect(order('desc')).toEqual(['2.0.0', '1.5.0', '1.0.0', OTHER_RELEASE_KEY]);
      expect(order('asc')).toEqual(['1.5.0', '2.0.0', '1.0.0', OTHER_RELEASE_KEY]);
    }
  });
});
