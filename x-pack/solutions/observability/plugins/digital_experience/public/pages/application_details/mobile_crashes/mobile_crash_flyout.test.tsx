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
import type { CrashGroupKind } from '../../../../common/mobile/crash_groups';
import type { SessionTimelineEvent } from '../../../../common/sessions';
import type {
  MobileCrash,
  MobileCrashGroup,
  MobileCrashGroupDetailResponse,
} from '../../../../common/types/mobile';
import { useApplicationLinks } from '../../../hooks/use_application_links';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../test_utils/ui_settings_mock';
import { MobileCrashFlyout } from './mobile_crash_flyout';
import { useMobileCrashGroup, type MobileCrashGroupState } from './use_mobile_crash_group';

jest.mock('../../../hooks/use_kibana_services');
jest.mock('../../../hooks/use_application_links');
jest.mock('./use_mobile_crash_group');
jest.mock('../../session_detail/components/session_replay', () => ({
  SessionReplay: jest.fn(({ sessionId, initialOffsetMs }) => (
    <div
      data-test-subj="mockSessionReplay"
      data-session-id={sessionId}
      data-initial-offset-ms={initialOffsetMs}
    />
  )),
}));

const CRASH_TIME = '2021-01-18T12:30:00.000Z';

const GROUP: MobileCrashGroup = {
  fingerprint: 'npe',
  type: 'java.lang.NullPointerException',
  message: 'TrackRecorder is null',
  topFrame: null,
  users: 184,
  events: 201,
  sessions: 190,
  firstSeen: { time: '2021-01-18T06:00:00.000Z', release: '4.2.0' },
  lastSeen: { time: CRASH_TIME, release: '4.2.0' },
  newInRelease: '4.2.0',
  isJavascript: false,
};

const event = (fields: Partial<SessionTimelineEvent>): SessionTimelineEvent => ({
  kind: 'tap',
  name: 'Locate me',
  timestamp: '2021-01-18T12:29:50.000Z',
  offsetMs: 0,
  page: 'Map',
  detail: null,
  clickCount: null,
  stacktrace: null,
  traceId: null,
  spanId: null,
  statusCode: null,
  durationMs: null,
  ...fields,
});

const LATEST_CRASH: MobileCrash = {
  time: CRASH_TIME,
  // EDOT iOS sends a crash on the next launch, long after it happened.
  reportedAt: '2021-01-18T14:30:00.000Z',
  type: 'java.lang.NullPointerException',
  message: 'TrackRecorder is null',
  stacktrace:
    'java.lang.NullPointerException: TrackRecorder is null\n\tat com.example.MainActivity.onResume(MainActivity.kt:88)',
  release: '4.2.0',
  osVersion: '15',
  deviceModel: 'Pixel 8',
  sessionId: '7f4b0c7e',
  durationMs: null,
  thresholdMs: null,
  fatal: null,
};

const DETAIL: MobileCrashGroupDetailResponse = {
  latestCrash: LATEST_CRASH,
  releases: { top: [{ key: '4.2.0', count: 201 }], other: 0 },
  osVersions: {
    top: [
      { key: '15', count: 100 },
      { key: '14', count: 51 },
    ],
    other: 50,
  },
  deviceModels: { top: [{ key: 'Pixel 8', count: 201 }], other: 0 },
  beforeCrash: [
    event({
      kind: 'request',
      name: 'POST',
      timestamp: '2021-01-18T12:29:40.000Z',
      detail: 'https://api.example.com/tracks?id=1',
      statusCode: 503,
      durationMs: 420,
    }),
    event({}),
  ],
  isPartial: false,
};

const mockDetail = (state: Partial<MobileCrashGroupState>) =>
  jest.mocked(useMobileCrashGroup).mockReturnValue({
    detail: DETAIL,
    isLoading: false,
    error: undefined,
    refresh: jest.fn(),
    ...state,
  });

/** `group: null` renders the flyout of a group the list lacks. */
const renderFlyout = ({
  group = GROUP,
  onClose = jest.fn(),
  kind,
}: { group?: MobileCrashGroup | null; onClose?: () => void; kind?: CrashGroupKind } = {}) =>
  render(
    <MobileCrashFlyout
      serviceName="trailmap-android"
      fingerprint="npe"
      group={group ?? undefined}
      kind={kind}
      onClose={onClose}
    />,
    {
      wrapper: ({ children }) => (
        <I18nProvider>
          <EuiProvider>{children}</EuiProvider>
        </I18nProvider>
      ),
    }
  );

const mockSessionHref = jest.fn(
  (sessionId: string, _query?: unknown, _focus?: unknown, options?: { fromCrash?: string }) =>
    `/app/digital_experience#/trailmap-android/sessions/${sessionId}${options?.fromCrash ? `?fromCrash=${options.fromCrash}` : ''}`
);

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
  jest.mocked(useApplicationLinks).mockReturnValue({
    sessionHref: mockSessionHref,
  } as unknown as ReturnType<typeof useApplicationLinks>);
  mockDetail({});
});

describe('MobileCrashFlyout', () => {
  it("shows the group's type, new badge, message and counts", () => {
    renderFlyout();

    const flyout = screen.getByTestId('digitalExperienceMobileCrashFlyout');
    expect(within(flyout).getByRole('heading', { level: 2 })).toHaveTextContent(
      'java.lang.NullPointerException'
    );
    expect(flyout).toHaveTextContent('New in 4.2.0');
    expect(flyout).toHaveTextContent('184');
    expect(useMobileCrashGroup).toHaveBeenCalledWith('trailmap-android', 'npe', 'crashes');
  });

  it('names the latest crash in the header once loaded, though the list named another', () => {
    mockDetail({
      detail: { ...DETAIL, latestCrash: { ...LATEST_CRASH, message: 'Latest message' } },
    });
    renderFlyout({
      group: { ...GROUP, type: 'java.lang.IllegalStateException', message: 'Listed message' },
    });

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'java.lang.NullPointerException'
    );
    expect(screen.getByTestId('digitalExperienceMobileCrashMessage')).toHaveTextContent(
      'Latest message'
    );
    expect(screen.queryByText('Listed message')).toBeNull();
  });

  it("shows no message in the header for a loaded crash without one, not the group's", () => {
    mockDetail({ detail: { ...DETAIL, latestCrash: { ...LATEST_CRASH, message: null } } });
    renderFlyout({ group: { ...GROUP, message: 'Listed message' } });

    expect(screen.queryByTestId('digitalExperienceMobileCrashMessage')).toBeNull();
    expect(screen.queryByText('Listed message')).toBeNull();
  });

  it('names the group as the list does while the latest crash loads', () => {
    mockDetail({ detail: undefined, isLoading: true });
    renderFlyout({
      group: { ...GROUP, type: 'java.lang.IllegalStateException', message: 'Listed message' },
    });

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'java.lang.IllegalStateException'
    );
    expect(screen.getByTestId('digitalExperienceMobileCrashMessage')).toHaveTextContent(
      'Listed message'
    );
  });

  it('shows the stack trace of the latest crash, after where it crashed', () => {
    renderFlyout();

    expect(screen.getByTestId('digitalExperienceMobileCrashStacktrace')).toHaveTextContent(
      'MainActivity.onResume'
    );
    const context = screen.getByTestId('digitalExperienceMobileCrashContext');
    expect(context).toHaveTextContent('App version4.2.0');
    expect(context).toHaveTextContent('OS version15');
    expect(context).toHaveTextContent('DevicePixel 8');
    expect(context).not.toHaveTextContent('Duration');
    expect(context).not.toHaveTextContent('Killed the app');
  });

  it("shows a freeze's main thread, duration, threshold and whether it killed the app", () => {
    mockDetail({
      detail: {
        ...DETAIL,
        latestCrash: {
          ...LATEST_CRASH,
          type: 'ApplicationNotResponding',
          durationMs: 7_500,
          thresholdMs: 5_000,
          fatal: true,
        },
      },
    });
    renderFlyout({ kind: 'freezes' });

    expect(useMobileCrashGroup).toHaveBeenCalledWith('trailmap-android', 'npe', 'freezes');
    const flyout = screen.getByTestId('digitalExperienceMobileCrashFlyout');
    expect(flyout).toHaveTextContent('Main thread of the latest freeze');
    expect(flyout).toHaveTextContent('Freezes by app version, OS and device');
    expect(flyout).toHaveTextContent('Before the freeze');
    const context = screen.getByTestId('digitalExperienceMobileCrashContext');
    expect(context).toHaveTextContent('Duration7.50 s');
    expect(context).toHaveTextContent('Threshold5.00 s');
    expect(context).toHaveTextContent('Killed the appYes');
  });

  it("says a freeze that didn't kill the app didn't, and a freeze group without one has no ANR or hang", () => {
    mockDetail({
      detail: { ...DETAIL, latestCrash: { ...LATEST_CRASH, fatal: false } },
    });
    const { unmount } = renderFlyout({ kind: 'freezes' });
    expect(screen.getByTestId('digitalExperienceMobileCrashContext')).toHaveTextContent(
      'Killed the appNo'
    );
    unmount();

    mockDetail({ detail: { ...DETAIL, latestCrash: null } });
    renderFlyout({ kind: 'freezes' });
    expect(screen.getByTestId('digitalExperienceMobileCrashFlyout')).toHaveTextContent(
      'This group has no ANR or hang in the selected time range and filters'
    );
  });

  it('shows the message once in the header, not again above the stack trace', () => {
    renderFlyout();

    // The JVM stack trace starts with it; the header says it otherwise.
    const stacktrace = screen.getByTestId('digitalExperienceMobileCrashStacktrace');
    expect(within(stacktrace).queryByRole('heading')).toBeNull();
    expect(within(stacktrace).getAllByText(/TrackRecorder is null/)).toHaveLength(1);
  });

  it("shows a crash without a stack trace's message only in the header", () => {
    mockDetail({ detail: { ...DETAIL, latestCrash: { ...LATEST_CRASH, stacktrace: null } } });
    renderFlyout();

    expect(screen.getByText('This crash has no stack trace')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceMobileCrashMessage')).toHaveTextContent(
      'TrackRecorder is null'
    );
    expect(screen.getAllByText('TrackRecorder is null')).toHaveLength(1);
  });

  it('titles a link to a group with no crash in the range neutrally, not as an unknown type', () => {
    mockDetail({ detail: { ...DETAIL, latestCrash: null, beforeCrash: [] } });
    renderFlyout({ group: null });

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Crash details');
    expect(screen.queryByText('Unknown error type')).toBeNull();
  });

  it('breaks the crashes down by app version, OS version and device model, the rest as Other', () => {
    renderFlyout();

    const osVersions = screen.getByTestId('digitalExperienceMobileCrashBreakdown-osVersions');
    expect(osVersions).toHaveTextContent('OS version');
    expect(osVersions).toHaveTextContent('15');
    expect(osVersions).toHaveTextContent('Other');
    // Each bar names the value it measures, not only its share.
    expect(
      within(osVersions).getByRole('progressbar', { name: /^15: .+ of the crashes$/ })
    ).toBeInTheDocument();
    expect(
      within(osVersions).getByRole('progressbar', { name: /^Other: .+ of the crashes$/ })
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('digitalExperienceMobileCrashBreakdown-deviceModels')
    ).toHaveTextContent('Pixel 8');
    // Under the section's heading, as the KPIs format a share.
    expect(within(osVersions).getByRole('heading', { level: 4 })).toHaveTextContent('OS version');
    expect(osVersions).not.toHaveTextContent(/\.\d{2,}%/);
  });

  it('keeps a value named "Other" apart from the rest', () => {
    mockDetail({
      detail: { ...DETAIL, deviceModels: { top: [{ key: 'Other', count: 3 }], other: 2 } },
    });
    renderFlyout();

    const deviceModels = screen.getByTestId('digitalExperienceMobileCrashBreakdown-deviceModels');
    expect(within(deviceModels).getAllByRole('progressbar')).toHaveLength(2);
  });

  it('lists the session before the crash, oldest first, ending with the crash', () => {
    renderFlyout();

    const rows = within(screen.getByTestId('digitalExperienceMobileCrashTimeline'))
      .getAllByRole('row')
      .slice(1);
    expect(rows).toHaveLength(3);
    // The request's URL without its query, its failed status and how long it took.
    expect(rows[0]).toHaveTextContent('Request');
    expect(rows[0]).toHaveTextContent('https://api.example.com/tracks');
    expect(rows[0]).not.toHaveTextContent('?id=1');
    expect(rows[0]).toHaveTextContent('503');
    expect(
      within(rows[0]).getByTestId('digitalExperienceMobileCrashTimelineDuration')
    ).toHaveTextContent('420 ms');
    // Only requests have a duration.
    expect(
      within(rows[1]).queryByTestId('digitalExperienceMobileCrashTimelineDuration')
    ).toBeNull();
    expect(within(rows[0]).getAllByRole('cell')[0]).toHaveTextContent(/ before$/);
    expect(rows[1]).toHaveTextContent('Tap');
    expect(rows[1]).toHaveTextContent('Map');
    expect(rows[2]).toHaveTextContent('Crash');
    expect(rows[2]).toHaveTextContent('At the crash');
  });

  it("opens the crash's mobile session detail page with crash return context", () => {
    renderFlyout();

    expect(screen.getByTestId('digitalExperienceMobileCrashOpenSession')).toHaveAttribute(
      'href',
      '/app/digital_experience#/trailmap-android/sessions/7f4b0c7e?fromCrash=npe'
    );
    expect(mockSessionHref).toHaveBeenCalledWith('7f4b0c7e', undefined, undefined, {
      fromCrash: 'npe',
    });
  });

  it('disables Open session without a session, and says no session was recorded', () => {
    mockDetail({
      detail: { ...DETAIL, latestCrash: { ...LATEST_CRASH, sessionId: null }, beforeCrash: [] },
    });
    renderFlyout();

    expect(screen.getByTestId('digitalExperienceMobileCrashOpenSession')).toBeDisabled();
    expect(screen.getByText('The SDK recorded no session for this crash')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceMobileCrashTimeline')).toBeNull();
  });

  it('reads the type from the latest crash when the list lacks the group', () => {
    renderFlyout({ group: null });

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'java.lang.NullPointerException'
    );
    expect(screen.queryByText('New in 4.2.0')).toBeNull();
  });

  it("says the session may miss events when the user can't read every index", () => {
    mockDetail({ detail: { ...DETAIL, isPartial: true } });
    renderFlyout();

    expect(screen.getByTestId('digitalExperienceMobileCrashPartialAccess')).toBeInTheDocument();
  });

  it("says a crash may be missing when the user can't read every index and none is returned", () => {
    mockDetail({ detail: { ...DETAIL, latestCrash: null, beforeCrash: [], isPartial: true } });
    renderFlyout();

    expect(screen.getByTestId('digitalExperienceMobileCrashPartialAccess')).toBeInTheDocument();
    expect(
      screen.getByText('This crash group has no crash in the selected time range and filters')
    ).toBeInTheDocument();
  });

  it('names what is loading for screen readers', () => {
    mockDetail({ detail: undefined, isLoading: true });
    renderFlyout();

    expect(screen.getByRole('progressbar', { name: 'Loading crash details' })).toBeInTheDocument();
  });

  it('shows the error with a retry', () => {
    const refresh = jest.fn();
    mockDetail({ detail: undefined, error: new Error('boom'), refresh });
    renderFlyout();

    fireEvent.click(screen.getByTestId('digitalExperienceMobileCrashRetry'));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  describe('of a freeze group', () => {
    const FREEZE_GROUP: MobileCrashGroup = {
      ...GROUP,
      fingerprint: 'anr',
      type: 'ApplicationNotResponding',
      message: 'Input dispatching timed out',
    };
    const LATEST_FREEZE: MobileCrash = {
      ...LATEST_CRASH,
      type: 'ApplicationNotResponding',
      message: 'Input dispatching timed out',
      stacktrace: '"main" prio=5 tid=1 Blocked\n\tat com.example.TrackStore.load(TrackStore.kt:42)',
      durationMs: 7_500,
      thresholdMs: 5_000,
      fatal: false,
    };
    const expectNoCrashWording = () => {
      expect(document.body.textContent).not.toMatch(/crash/i);
      document.body
        .querySelectorAll('[aria-label]')
        .forEach((element) => expect(element.getAttribute('aria-label')).not.toMatch(/crash/i));
    };

    it('speaks of freezes, never crashes, across the whole flyout', () => {
      mockDetail({ detail: { ...DETAIL, latestCrash: LATEST_FREEZE, isPartial: true } });
      renderFlyout({ group: FREEZE_GROUP, kind: 'freezes' });

      expect(screen.getByTestId('digitalExperienceMobileCrashTimeline')).toHaveTextContent(
        'At the freezeFreezeApplicationNotResponding'
      );
      expect(
        within(screen.getByTestId('digitalExperienceMobileCrashBreakdown-osVersions')).getByRole(
          'progressbar',
          { name: /^15: .+ of the freezes$/ }
        )
      ).toBeInTheDocument();
      expectNoCrashWording();
    });

    it('speaks of freezes in the notes of a freeze without a stack trace or a session', () => {
      mockDetail({
        detail: {
          ...DETAIL,
          latestCrash: { ...LATEST_FREEZE, stacktrace: null, sessionId: null },
        },
      });
      renderFlyout({ group: FREEZE_GROUP, kind: 'freezes' });

      expect(screen.getByText('This freeze has no stack trace of its main thread')).toBeTruthy();
      expect(screen.getByText('The SDK recorded no session for this freeze')).toBeTruthy();
      expectNoCrashWording();
    });

    it('speaks of freezes for a session without events, loading, a link to a missing group and an error', () => {
      mockDetail({ detail: { ...DETAIL, latestCrash: LATEST_FREEZE, beforeCrash: [] } });
      const { unmount } = renderFlyout({ group: FREEZE_GROUP, kind: 'freezes' });
      expect(screen.getByText('No events of this session before the freeze')).toBeTruthy();
      expectNoCrashWording();
      unmount();

      mockDetail({ detail: undefined, isLoading: true });
      const loading = renderFlyout({ group: null, kind: 'freezes' });
      expect(screen.getByRole('heading', { name: 'Freeze details' })).toBeInTheDocument();
      expect(screen.getByRole('progressbar', { name: 'Loading freeze details' })).toBeTruthy();
      expectNoCrashWording();
      loading.unmount();

      mockDetail({ detail: undefined, error: new Error('boom') });
      renderFlyout({ group: FREEZE_GROUP, kind: 'freezes' });
      expect(screen.getByText('Could not load the ANR or hang')).toBeInTheDocument();
    });
  });

  it('closes', () => {
    const onClose = jest.fn();
    renderFlyout({ onClose });

    fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('toggles session replay when the crashed mobile session has a replay recording', () => {
    mockDetail({
      detail: {
        ...DETAIL,
        replay: { offsetMs: 12_000, cluster: undefined },
      },
    });
    renderFlyout();

    const toggle = screen.getByTestId('digitalExperienceMobileCrashReplayToggle');
    expect(toggle).toHaveTextContent('Show session replay');
    expect(screen.queryByTestId('mockSessionReplay')).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveTextContent('Hide session replay');
    const replay = screen.getByTestId('mockSessionReplay');
    expect(replay).toHaveAttribute('data-session-id', LATEST_CRASH.sessionId);
    expect(replay).toHaveAttribute('data-initial-offset-ms', '7000');
  });

  it('preserves remote cluster when linking Open session from a crash flyout', () => {
    const sessionHref = jest
      .fn()
      .mockReturnValue('/app/digital_experience/trailmap/sessions/7f4b0c7e?cluster=eu-west');
    jest.mocked(useApplicationLinks).mockReturnValue({
      sessionHref,
    } as unknown as ReturnType<typeof useApplicationLinks>);
    mockDetail({
      detail: {
        ...DETAIL,
        latestCrash: { ...LATEST_CRASH, cluster: 'eu-west' },
      },
    });

    renderFlyout();

    expect(sessionHref).toHaveBeenCalledWith('7f4b0c7e', undefined, undefined, {
      fromCrash: 'npe',
      cluster: 'eu-west',
    });
  });
});
