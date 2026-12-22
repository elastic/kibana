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
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import type { MobileSessionDetailResponse } from '../../../common/mobile/sessions';
import { useRouteBreadcrumb } from '../../breadcrumbs/use_route_breadcrumb';
import { useApplicationLinks } from '../../hooks/use_application_links';
import { useDigitalExperienceParams } from '../../hooks/use_digital_experience_params';
import { useDiscoverHref } from '../../hooks/use_discover_href';
import { useIndices } from '../../hooks/use_indices';
import { useProjectRouting } from '../../hooks/use_project_routing';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useTimeRange } from '../../hooks/use_time_range';
import { useTraceDiscoverHref, useTraceHref } from '../../hooks/use_trace_href';
import { createUiSettingsMock } from '../../test_utils/ui_settings_mock';
import { useMobileSession } from './hooks/use_mobile_session';
import { MobileSessionDetailPage } from './mobile_session_detail_page';

jest.mock('../../breadcrumbs/use_route_breadcrumb');
jest.mock('../../hooks/use_application_links');
jest.mock('../../hooks/use_digital_experience_params');
jest.mock('../../hooks/use_discover_href');
jest.mock('../../hooks/use_indices');
jest.mock('../../hooks/use_project_routing');
jest.mock('../../hooks/use_kibana_services');
jest.mock('../../hooks/use_time_range');
jest.mock('../../hooks/use_trace_href');
jest.mock('./hooks/use_mobile_session');

const DETAIL: MobileSessionDetailResponse = {
  session: {
    experience: 'frustrated',
    sessionId: 'sess-ios-9999',
    serviceName: 'shop-ios',
    startTime: '2026-11-10T10:00:00.000Z',
    endTime: '2026-11-10T10:03:00.000Z',
    durationMs: 180_000,
    eventCount: 15,
    crashCount: 1,
    nativeCrashCount: 1,
    exceptionCount: 1,
    anrCount: 0,
    perceivedAnrCount: 0,
    hangCount: 0,
    coldStartAvgMs: 900,
    warmStartAvgMs: null,
    screenViewCount: 2,
    screenNames: ['Home', 'Checkout'],
    tapCount: 1,
    httpRequestCount: 2,
    failedRequestCount: 1,
    httpRequestAvgMs: 420,
    backgroundOnly: false,
    platform: 'ios',
    environment: 'production',
    cluster: null,
    kibanaUrl: null,
    user: 'ana@example.com',
    installationId: 'inst-1234',
    release: '2.3.0',
    buildId: '230',
    deviceModel: 'iPhone15,2',
    deviceManufacturer: 'Apple',
    osName: 'iOS',
    osVersion: '18.1',
    connectionType: 'wifi',
    geo: { countryIso: 'NL', region: 'NH', city: 'Amsterdam' },
  },
  events: [
    {
      kind: 'screen',
      name: 'Checkout',
      timestamp: '2026-11-10T10:00:05.000Z',
      reportedAt: null,
      offsetMs: 5_000,
      page: 'Checkout',
      detail: null,
      stacktrace: null,
      traceId: null,
      spanId: null,
      statusCode: null,
      durationMs: 180,
      failed: false,
      severity: null,
      freezeKind: null,
      thresholdMs: null,
      fatal: null,
    },
    {
      kind: 'request',
      name: 'POST',
      timestamp: '2026-11-10T10:00:20.000Z',
      reportedAt: null,
      offsetMs: 20_000,
      page: 'Checkout',
      detail: 'https://api.example.com/pay',
      stacktrace: null,
      traceId: 'trace-apm-1',
      spanId: 'span-1',
      statusCode: 503,
      durationMs: 1200,
      failed: true,
      severity: null,
      freezeKind: null,
      thresholdMs: null,
      fatal: null,
      backendSpanCount: 5,
      openableInApm: true,
      traceIndices: 'traces-apm-*',
    },
    {
      kind: 'request',
      name: 'GET',
      timestamp: '2026-11-10T10:00:25.000Z',
      reportedAt: null,
      offsetMs: 25_000,
      page: 'Checkout',
      detail: 'https://cdn.example.com/img',
      stacktrace: null,
      traceId: 'trace-no-backend',
      spanId: 'span-2',
      statusCode: 200,
      durationMs: 90,
      failed: false,
      severity: null,
      freezeKind: null,
      thresholdMs: null,
      fatal: null,
      backendSpanCount: 0,
      openableInApm: false,
      traceIndices: null,
    },
    {
      kind: 'crash',
      name: 'NSInvalidArgumentException',
      timestamp: '2026-11-10T10:01:00.000Z',
      reportedAt: '2026-11-10T15:00:00.000Z',
      offsetMs: 60_000,
      page: 'Checkout',
      detail: 'Unexpected nil',
      stacktrace: 'frame 0\nframe 1',
      traceId: null,
      spanId: null,
      statusCode: null,
      durationMs: null,
      failed: true,
      severity: null,
      freezeKind: null,
      thresholdMs: null,
      fatal: null,
    },
  ],
  eventsTruncated: false,
  counts: { crash: 1, freeze: 0, error: 0, request: 2, screen: 1, tap: 0, log: 0 },
  delayedCrashCount: 1,
  isPartial: false,
};

const renderPage = () =>
  render(
    <I18nProvider>
      <EuiProvider>
        <MockAppHeaderProvider>
          <MobileSessionDetailPage serviceName="shop-ios" sessionId="sess-ios-9999" />
        </MockAppHeaderProvider>
      </EuiProvider>
    </I18nProvider>
  );

describe('MobileSessionDetailPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useKibanaServices).mockReturnValue({
      uiSettings: createUiSettingsMock(),
    } as unknown as ReturnType<typeof useKibanaServices>);
    jest.mocked(useTimeRange).mockReturnValue({
      timeRange: { rangeFrom: '2026-11-10T09:00:00.000Z', rangeTo: '2026-11-10T11:00:00.000Z' },
      setTimeRange: jest.fn(),
    } as unknown as ReturnType<typeof useTimeRange>);
    jest.mocked(useDigitalExperienceParams).mockReturnValue({
      path: { serviceName: 'shop-ios', sessionId: 'sess-ios-9999' },
      query: {},
    } as unknown as ReturnType<typeof useDigitalExperienceParams>);
    jest.mocked(useApplicationLinks).mockReturnValue({
      overviewHref: '/overview',
      sessionsHref: () => '/sessions',
      crashesGroupHref: (fp: string) => `/crashes?crashGroup=${fp}`,
    } as unknown as ReturnType<typeof useApplicationLinks>);
    jest.mocked(useDiscoverHref).mockReturnValue('/app/discover#/session');
    jest.mocked(useIndices).mockReturnValue({
      isCrossProjectSearch: false,
    } as unknown as ReturnType<typeof useIndices>);
    jest.mocked(useProjectRouting).mockReturnValue('_alias:_origin');
    jest.mocked(useTraceHref).mockReturnValue((traceId) => `/app/apm/trace/${traceId}`);
    jest
      .mocked(useTraceDiscoverHref)
      .mockReturnValue((traceId) => `/app/discover#/trace/${traceId}`);
    jest.mocked(useMobileSession).mockReturnValue({
      detail: DETAIL,
      isLoading: false,
      isNotFound: false,
      error: undefined,
      refresh: jest.fn(),
    });
  });

  it('renders summary, delayed crash notice, auto-expanded crash stacktrace, and backend trace CTAs', () => {
    renderPage();

    expect(
      screen.getByTestId('digitalExperienceMobileSessionDelayedCrashNotice')
    ).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceMobileTimelineStacktrace')).toHaveTextContent(
      'frame 0'
    );
    expect(screen.getByTestId('digitalExperienceMobileTraceApmLink')).toHaveAttribute(
      'href',
      '/app/apm/trace/trace-apm-1'
    );
    expect(screen.getByTestId('digitalExperienceMobileTraceApmLink')).toHaveTextContent(
      'View trace (5 backend spans)'
    );
    expect(screen.getByTestId('digitalExperienceMobileTraceNoBackend')).toHaveTextContent(
      'No backend spans'
    );
  });

  it('opens Discover on the projects the session was read from under cross-project search', () => {
    jest.mocked(useIndices).mockReturnValue({
      isCrossProjectSearch: true,
    } as unknown as ReturnType<typeof useIndices>);

    renderPage();

    expect(useDiscoverHref).toHaveBeenCalledWith(
      expect.stringContaining('SET project_routing = "_alias:_origin"'),
      expect.anything()
    );
  });

  it('leaves the routing out of the Discover query without cross-project search', () => {
    renderPage();

    expect(useDiscoverHref).toHaveBeenCalledWith(
      expect.not.stringContaining('project_routing'),
      expect.anything()
    );
  });

  it('gives the build of a session whole, to copy, next to its release', () => {
    const HASH = '7b7e3957dc873c0e28437209c8204939dab99efbfdbf9d6dbf98029139e1b4d4';
    jest.mocked(useMobileSession).mockReturnValue({
      detail: { ...DETAIL, session: { ...DETAIL.session, release: '1.0.1', buildId: HASH } },
      isLoading: false,
      isNotFound: false,
      error: undefined,
      refresh: jest.fn(),
    });

    renderPage();

    expect(screen.getByText('1.0.1')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceMobileSessionBuildId')).toHaveTextContent(HASH);
  });

  it('says what a cut timeline lists, without promising every issue', () => {
    jest.mocked(useMobileSession).mockReturnValue({
      detail: { ...DETAIL, eventsTruncated: true },
      isLoading: false,
      isNotFound: false,
      error: undefined,
      refresh: jest.fn(),
    });

    renderPage();

    const notice = screen.getByTestId('digitalExperienceMobileSessionTruncatedNotice');
    expect(notice).toHaveTextContent('Showing 1,000 events');
    expect(notice).toHaveTextContent('lists the crashes, ANRs, hangs and errors first');
    expect(notice).not.toHaveTextContent('every');
  });

  it('does not show the notice when the timeline is whole', () => {
    renderPage();

    expect(
      screen.queryByTestId('digitalExperienceMobileSessionTruncatedNotice')
    ).not.toBeInTheDocument();
  });

  it('keeps the links, buttons and stack trace of a timeline row out of a button, and opens it on a click', () => {
    const { container } = renderPage();

    // The row's panel is a div: a button around links, buttons and a copy control is invalid HTML,
    // and a screen reader would read the whole row as one button.
    expect(container.querySelectorAll('button button, button a')).toHaveLength(0);
    const [firstRequest] = screen.getAllByTestId('digitalExperienceMobileTimelineEvent-request');
    expect(firstRequest.firstElementChild?.tagName).toBe('DIV');

    expect(
      screen.queryByTestId('digitalExperienceMobileTimelineEventDetail-1')
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('POST'));
    expect(screen.getByTestId('digitalExperienceMobileTimelineEventDetail-1')).toHaveTextContent(
      'https://api.example.com/pay'
    );

    // The chevron stays the keyboard control and closes it again.
    fireEvent.click(within(firstRequest).getByTestId('digitalExperienceMobileTimelineEventToggle'));
    expect(
      screen.queryByTestId('digitalExperienceMobileTimelineEventDetail-1')
    ).not.toBeInTheDocument();
  });

  it('filters timeline to issues only and returns to Crashes when opened from a crash flyout', () => {
    jest.mocked(useDigitalExperienceParams).mockReturnValue({
      path: { serviceName: 'shop-ios', sessionId: 'sess-ios-9999' },
      query: { fromCrash: 'npe-123' },
    } as unknown as ReturnType<typeof useDigitalExperienceParams>);

    renderPage();

    expect(useRouteBreadcrumb).toHaveBeenCalledWith([
      { text: 'shop-ios', href: '/overview' },
      { text: 'Crashes', href: '/crashes?crashGroup=npe-123' },
      { text: expect.any(String) },
    ]);

    expect(screen.getAllByTestId(/^digitalExperienceMobileTimelineEvent-/)).toHaveLength(4);
    fireEvent.click(screen.getByTestId('digitalExperienceMobileTimelineIssuesOnly'));
    // Keeps only the failed HTTP 503 request and the crash.
    expect(screen.getAllByTestId(/^digitalExperienceMobileTimelineEvent-/)).toHaveLength(2);
  });

  it('renders explicit 404 state with Open in Discover fallback using URL range and remote cluster', () => {
    jest.mocked(useDigitalExperienceParams).mockReturnValue({
      path: { serviceName: 'shop-ios', sessionId: 'sess-ios-9999' },
      query: { cluster: 'eu-west' },
    } as unknown as ReturnType<typeof useDigitalExperienceParams>);
    jest.mocked(useMobileSession).mockReturnValue({
      detail: undefined,
      isLoading: false,
      isNotFound: true,
      error: undefined,
      refresh: jest.fn(),
    });

    renderPage();

    expect(screen.getByText('Mobile session not found')).toBeInTheDocument();
    expect(useDiscoverHref).toHaveBeenCalledWith(
      expect.stringContaining('eu-west:traces-*.otel-*'),
      expect.objectContaining({
        from: expect.any(String),
        to: expect.any(String),
      })
    );
  });
});
