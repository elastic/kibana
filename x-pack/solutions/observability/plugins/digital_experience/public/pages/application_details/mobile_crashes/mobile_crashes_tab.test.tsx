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
import type {
  MobileCrashGroup,
  MobileCrashGroupsResponse,
  MobileFilterOptions,
} from '../../../../common/types/mobile';
import { useQueryParam } from '../../../hooks/use_query_param';
import { useMobileSummariesReady } from '../mobile_overview/use_mobile_summaries_ready';
import { MobileToolbar, useMobileFilterState } from '../mobile_overview/mobile_toolbar';
import type { MobileKpisState } from '../mobile_overview/use_mobile_kpis';
import { MobileCrashFlyout } from './mobile_crash_flyout';
import { MobileCrashGroupsTable } from './mobile_crash_groups_table';
import { MobileCrashesTab } from './mobile_crashes_tab';
import { useCrashGroupKind } from './use_crash_group_kind';
import { useMobileCrashGroups, type MobileCrashGroupsState } from './use_mobile_crash_groups';

jest.mock('../../../hooks/use_query_param');
jest.mock('../../../hooks/use_date_range', () => ({
  useDateRange: () => ({ start: 1_700_000_000_000, end: 1_700_086_400_000 }),
}));
jest.mock('../mobile_overview/use_mobile_summaries_ready');
jest.mock('../mobile_overview/mobile_summaries_callout', () => ({
  MobileSummariesCallout: ({
    status,
    rangeStart,
  }: {
    status?: { installed: boolean };
    rangeStart: number;
  }) => <div data-test-subj="summariesCallout">{`${String(status?.installed)} ${rangeStart}`}</div>,
}));
jest.mock('./use_crash_group_kind');
jest.mock('./use_mobile_crash_groups');
jest.mock('../mobile_overview/mobile_toolbar', () => ({
  MobileToolbar: jest.fn(({ onRefresh }: { onRefresh: () => void }) => (
    <button type="button" onClick={onRefresh}>
      Refresh
    </button>
  )),
  useMobileFilterState: jest.fn(),
}));
jest.mock('./mobile_crash_flyout', () => ({
  MobileCrashFlyout: jest.fn(({ onClose }: { onClose: () => void }) => (
    <button type="button" data-test-subj="crashFlyout" onClick={onClose}>
      Flyout
    </button>
  )),
}));
jest.mock('./mobile_crash_groups_table', () => ({
  MobileCrashGroupsTable: jest.fn(({ onSelect }: { onSelect: (fingerprint: string) => void }) => (
    <button type="button" data-test-subj="crashGroupsTable" onClick={() => onSelect('npe')}>
      Table
    </button>
  )),
}));

const GROUP: MobileCrashGroup = {
  fingerprint: 'npe',
  type: 'java.lang.NullPointerException',
  message: null,
  topFrame: null,
  users: 1,
  events: 1,
  sessions: 1,
  firstSeen: { time: '2021-01-18T12:00:00.000Z', release: '4.2.0' },
  lastSeen: { time: '2021-01-18T12:00:00.000Z', release: '4.2.0' },
  newInRelease: null,
  isJavascript: false,
};

const FILTER_OPTIONS: MobileFilterOptions = {
  release: [{ key: '4.2.0', count: 3 }],
  os: [{ key: 'Android', count: 3 }],
  osVersion: [{ key: 'Android 14', count: 3 }],
  device: [{ key: 'Pixel 8', count: 3 }],
  network: [{ key: 'cell', count: 2 }],
  country: [{ key: 'ES', count: 1 }],
  screen: [],
};
const NO_FILTER_OPTIONS: MobileFilterOptions = {
  release: [],
  os: [],
  osVersion: [],
  device: [],
  network: [],
  country: [],
  screen: [],
};
const ENVIRONMENTS = ['production'];

const RESPONSE: MobileCrashGroupsResponse = {
  crashGroups: [GROUP],
  filterOptions: FILTER_OPTIONS,
  environments: ENVIRONMENTS,
  isPartial: false,
};

const NO_CRASHES: MobileCrashGroupsResponse = {
  crashGroups: [],
  filterOptions: NO_FILTER_OPTIONS,
  environments: [],
  isPartial: false,
};

const KPIS_STATE: MobileKpisState = {
  kpis: undefined,
  currentKpis: undefined,
  isLoading: false,
  error: undefined,
  refresh: jest.fn(),
};

const setCrashGroup = jest.fn();
const setKind = jest.fn();

const mockCrashGroups = (state: Partial<MobileCrashGroupsState>) =>
  jest.mocked(useMobileCrashGroups).mockReturnValue({
    response: RESPONSE,
    lastResponse: RESPONSE,
    isLoading: false,
    error: undefined,
    refresh: jest.fn(),
    ...state,
  });

const renderTab = (kpisState: MobileKpisState = KPIS_STATE) =>
  render(<MobileCrashesTab serviceName="trailmap-android" kpisState={kpisState} />, {
    wrapper: ({ children }) => (
      <I18nProvider>
        <EuiProvider>{children}</EuiProvider>
      </I18nProvider>
    ),
  });

const refreshStatus = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useQueryParam).mockReturnValue({ value: undefined, setValue: setCrashGroup });
  jest.mocked(useCrashGroupKind).mockReturnValue({ kind: 'crashes', setKind });
  jest.mocked(useMobileFilterState).mockReturnValue({ isFiltered: false });
  mockCrashGroups({});
  jest.mocked(useMobileSummariesReady).mockReturnValue({
    status: { installed: true, rebuilding: false } as never,
    readyKey: 0,
    refresh: refreshStatus,
  });
});

describe('MobileCrashesTab', () => {
  it('explains what the mobile summaries cannot show, for the start of the time range', () => {
    renderTab();

    expect(screen.getByTestId('summariesCallout')).toHaveTextContent('true 1700000000000');
  });

  it('shows the crash source of React Native applications only, not of freezes', () => {
    const showSource = () => jest.mocked(MobileCrashGroupsTable).mock.calls.at(-1)?.[0].showSource;
    const reactNative = {
      ...KPIS_STATE,
      kpis: { framework: 'react-native' } as MobileKpisState['kpis'],
    };

    renderTab();
    expect(showSource()).toBe(false);

    renderTab(reactNative);
    expect(showSource()).toBe(true);

    jest.mocked(useCrashGroupKind).mockReturnValue({ kind: 'freezes', setKind });
    renderTab(reactNative);
    expect(showSource()).toBe(false);
  });

  it('shows the crash source for a JavaScript crash whose SDK sent no framework', () => {
    const response = { ...RESPONSE, crashGroups: [GROUP, { ...GROUP, isJavascript: true }] };
    mockCrashGroups({ response, lastResponse: response });
    renderTab();

    expect(jest.mocked(MobileCrashGroupsTable).mock.calls.at(-1)?.[0].showSource).toBe(true);
  });

  it("lists the application's crash groups, and opens one in the URL", () => {
    renderTab();

    expect(useMobileCrashGroups).toHaveBeenCalledWith('trailmap-android', 'crashes');
    expect(jest.mocked(MobileCrashGroupsTable).mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({ crashGroups: [GROUP], isLoading: false })
    );
    fireEvent.click(screen.getByTestId('crashGroupsTable'));
    expect(setCrashGroup).toHaveBeenCalledWith('npe');
  });

  it('refreshes the crashes, the page KPIs and the summaries status together', () => {
    const refresh = jest.fn();
    mockCrashGroups({ refresh });
    renderTab();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(KPIS_STATE.refresh).toHaveBeenCalledTimes(1);
    expect(refreshStatus).toHaveBeenCalledTimes(1);
  });

  it('picks among the values and environments that crashed, sent late ones included', () => {
    renderTab();

    expect(jest.mocked(MobileToolbar).mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({ filterOptions: FILTER_OPTIONS, environments: ENVIRONMENTS })
    );
  });

  it("has no options of its own until the crashes load, rather than the sessions'", () => {
    mockCrashGroups({ response: undefined, lastResponse: undefined, isLoading: true });
    renderTab();

    expect(jest.mocked(MobileToolbar).mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({
        filterOptions: undefined,
        environments: undefined,
        isLoading: true,
      })
    );
  });

  it('stops the toolbar loading state when crashes fail while KPIs are still loading', () => {
    mockCrashGroups({
      response: undefined,
      lastResponse: undefined,
      isLoading: false,
      error: new Error('boom'),
    });
    renderTab({ ...KPIS_STATE, isLoading: true });

    expect(jest.mocked(MobileToolbar).mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({ isLoading: false })
    );
  });

  it('shows the error with a retry', () => {
    const refresh = jest.fn();
    mockCrashGroups({
      response: undefined,
      lastResponse: undefined,
      error: new Error('boom'),
      refresh,
    });
    renderTab();

    expect(screen.getByTestId('digitalExperienceMobileCrashesError')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('digitalExperienceMobileCrashesRetry'));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('crashGroupsTable')).toBeNull();
  });

  it("says when the user can't read every logs index", () => {
    mockCrashGroups({ response: { ...RESPONSE, isPartial: true } });
    renderTab();

    expect(screen.getByTestId('digitalExperienceMobileCrashesPartialAccess')).toBeInTheDocument();
  });

  it('says there are no crashes, rather than showing an empty table', () => {
    mockCrashGroups({ response: NO_CRASHES });
    renderTab();

    const empty = screen.getByTestId('digitalExperienceMobileCrashesEmpty');
    expect(empty).toHaveTextContent('A crash is sent when the app is opened again');
    // Widening the range can't show a crash sent that late.
    expect(empty).toHaveTextContent('one sent more than 24 hours after it happened is not shown');
    expect(screen.queryByTestId('crashGroupsTable')).toBeNull();
  });

  it('says the groups show up as the summaries are built, not that there are no crashes', () => {
    jest.mocked(useMobileSummariesReady).mockReturnValue({
      status: { installed: true, rebuilding: true } as never,
      readyKey: 0,
      refresh: refreshStatus,
    });
    mockCrashGroups({
      response: NO_CRASHES,
    });
    renderTab();

    expect(screen.getByTestId('digitalExperienceMobileCrashesSummariesNotReady')).toBeVisible();
    expect(screen.queryByTestId('digitalExperienceMobileCrashesEmpty')).toBeNull();
  });

  it('offers to clear the filters when none of the crashes match them', () => {
    jest.mocked(useMobileFilterState).mockReturnValue({
      isFiltered: true,
      clearFiltersButton: <button type="button">Clear filters</button>,
    });
    mockCrashGroups({ response: NO_CRASHES });
    renderTab();

    expect(screen.getByTestId('digitalExperienceMobileCrashesEmpty')).toHaveTextContent(
      'matches the selected environment and filters'
    );
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
  });

  it("opens the URL's crash group in the flyout, with the group the list has, and closes it", () => {
    jest.mocked(useQueryParam).mockReturnValue({ value: 'npe', setValue: setCrashGroup });
    renderTab();

    expect(jest.mocked(MobileCrashFlyout).mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({ serviceName: 'trailmap-android', fingerprint: 'npe', group: GROUP })
    );
    fireEvent.click(screen.getByTestId('crashFlyout'));
    expect(setCrashGroup).toHaveBeenCalledWith(undefined);
  });

  it("keeps the flyout's group while the list refreshes, so its header keeps the counts", () => {
    jest.mocked(useQueryParam).mockReturnValue({ value: 'npe', setValue: setCrashGroup });
    mockCrashGroups({ response: undefined, isLoading: true });
    renderTab();

    expect(jest.mocked(MobileCrashFlyout).mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({ group: GROUP })
    );
  });

  it('opens no flyout without a crash group in the URL', () => {
    renderTab();

    expect(screen.queryByTestId('crashFlyout')).toBeNull();
  });

  it('switches to the ANRs and hangs from its toggle', () => {
    renderTab();

    expect(screen.getByTestId('digitalExperienceMobileCrashKindCrashes')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    fireEvent.click(screen.getByTestId('digitalExperienceMobileCrashKindFreezes'));
    expect(setKind).toHaveBeenCalledWith('freezes');
  });

  it('tracks a click on either side of the toggle as setting a filter', () => {
    renderTab();

    ['digitalExperienceMobileCrashKindCrashes', 'digitalExperienceMobileCrashKindFreezes'].forEach(
      (testSubj) => {
        const button = screen.getByTestId(testSubj);
        expect(button).toHaveAttribute('data-ebt-action', 'setFilter');
        expect(button).toHaveAttribute('data-ebt-element', 'mobileCrashKindToggle');
      }
    );
  });

  it("says ANRs and hangs may be missing when the user can't read every logs index", () => {
    jest.mocked(useCrashGroupKind).mockReturnValue({ kind: 'freezes', setKind });
    mockCrashGroups({
      response: {
        crashGroups: [GROUP],
        filterOptions: FILTER_OPTIONS,
        environments: ENVIRONMENTS,
        isPartial: true,
      },
    });
    renderTab();

    const callout = screen.getByTestId('digitalExperienceMobileCrashesPartialAccess');
    expect(callout).toHaveTextContent('ANRs and hangs may be missing');
    expect(callout).not.toHaveTextContent(/crash/i);
  });

  it("groups the URL's freezes, in the table and the flyout", () => {
    jest.mocked(useCrashGroupKind).mockReturnValue({ kind: 'freezes', setKind });
    jest.mocked(useQueryParam).mockReturnValue({ value: 'npe', setValue: setCrashGroup });
    renderTab();

    expect(useMobileCrashGroups).toHaveBeenCalledWith('trailmap-android', 'freezes');
    expect(jest.mocked(MobileCrashGroupsTable).mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({ kind: 'freezes' })
    );
    expect(jest.mocked(MobileCrashFlyout).mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({ kind: 'freezes' })
    );
    expect(screen.getByTestId('digitalExperienceMobileCrashKindFreezes')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  it('says there are no ANRs or hangs, rather than no crashes', () => {
    jest.mocked(useCrashGroupKind).mockReturnValue({ kind: 'freezes', setKind });
    mockCrashGroups({
      response: NO_CRASHES,
    });
    renderTab();

    expect(screen.getByTestId('digitalExperienceMobileCrashesEmpty')).toHaveTextContent(
      'No ANRs or hangs'
    );
  });
});
