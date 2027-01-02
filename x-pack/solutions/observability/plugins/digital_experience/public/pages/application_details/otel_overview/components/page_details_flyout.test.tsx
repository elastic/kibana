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
import { NO_WEB_VITALS } from '../../../../../common/core_web_vitals';
import type { ApplicationPageDetailsResponse } from '../../../../../common/types/overview';
import type { TopPage } from '../../../../../common/types/usage';
import { useApplicationData } from '../../../../hooks/use_application_data';
import { useApplicationLinks } from '../../../../hooks/use_application_links';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../../test_utils/ui_settings_mock';
import { PageDetailsFlyout } from './page_details_flyout';

jest.mock('../../../../hooks/use_kibana_services');
jest.mock('../../../../hooks/use_application_data');
jest.mock('../../../../hooks/use_application_links');
// Their own tests cover the vitals and the segments; here the flyout only has to give them the page's.
jest.mock('./compact_web_vitals', () => ({
  CompactWebVitals: ({ webVitals }: { webVitals: { lcp: { sampleCount: number } } }) => (
    <div data-test-subj="vitals">{webVitals.lcp.sampleCount}</div>
  ),
}));
jest.mock('./page_segments', () => ({
  PageSegments: ({
    segments,
    onSelect,
  }: {
    segments: { browser: Array<{ name: string }> };
    onSelect: (segment: { dimension: string; value: string }) => void;
  }) => (
    <div data-test-subj="segments">
      {segments.browser.map(({ name }) => name).join(',')}
      <button
        type="button"
        data-test-subj="selectSegment"
        onClick={() => onSelect({ dimension: 'browser', value: 'Chrome' })}
      />
    </div>
  ),
}));

const sessionsHref = jest.fn(
  (query: Record<string, string>) => `/sessions?${new URLSearchParams(query)}`
);
const pageErrorsHref = jest.fn((page: string) => `/errors?page=${page}`);
const onFilter = jest.fn();
const onClose = jest.fn();
const refresh = jest.fn();

const PAGE: TopPage = {
  url: '/products/{slug}',
  pageLoads: 1200,
  routeChanges: 800,
  loadTimeP75Ms: 1800,
  lcpP75Ms: 3000,
  inpP75Ms: 150,
  clsP75: 0.05,
  lcpSamples: 400,
  inpSamples: 300,
  clsSamples: 400,
  jsErrors: 12,
  apdex: 0.8,
  apdexSamples: 1100,
};

const RESPONSE: ApplicationPageDetailsResponse = {
  webVitals: { ...NO_WEB_VITALS, lcp: { p75Ms: 3000, sampleCount: 400, ratings: null } },
  sessions: { viewed: 540, started: 260, bounced: 52, failedRequests: 81, exits: 135 },
  sessionsGap: null,
  segments: {
    appVersion: [],
    browser: [
      {
        name: 'Chrome',
        vitals: {
          lcp: { samples: 100, poor: 20 },
          inp: { samples: 100, poor: 1 },
          cls: { samples: 100, poor: 0 },
        },
      },
    ],
    os: [],
    device: [],
    country: [],
  },
};

const mockDetails = (value: Partial<ReturnType<typeof useApplicationData>> = {}) =>
  jest.mocked(useApplicationData).mockReturnValue({
    response: RESPONSE,
    isLoading: false,
    error: undefined,
    refresh,
    ...value,
  } as ReturnType<typeof useApplicationData>);

const Providers = ({ children }: { children: React.ReactNode }) => (
  <I18nProvider>
    <EuiProvider>{children}</EuiProvider>
  </I18nProvider>
);

const onNavigate = jest.fn();

const renderFlyout = (
  page = PAGE,
  navigation: { index: number; count: number } | undefined = undefined
) =>
  render(
    <PageDetailsFlyout
      serviceName="storefront-web"
      page={page}
      searchParams={{}}
      navigation={navigation && { ...navigation, onNavigate }}
      onFilter={onFilter}
      onClose={onClose}
    />,
    { wrapper: Providers }
  );

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
  jest.mocked(useApplicationLinks).mockReturnValue({
    sessionsHref,
    pageErrorsHref,
  } as unknown as ReturnType<typeof useApplicationLinks>);
  mockDetails();
});

describe('PageDetailsFlyout', () => {
  it('names the page and says whether it passes the Core Web Vitals', () => {
    renderFlyout();

    expect(screen.getByRole('heading', { name: '/products/{slug}' })).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceOverviewPageDetailsAssessment')).toHaveAttribute(
      'data-assessment',
      'fail'
    );
  });

  it('counts the route changes of the page apart from its page loads', () => {
    renderFlyout();

    expect(
      screen.getByTestId('digitalExperienceOverviewPageDetailsRouteChanges')
    ).toHaveTextContent('800');
  });

  it('shows the vitals of the page and for whom they are poor', () => {
    renderFlyout();

    expect(screen.getByTestId('vitals')).toHaveTextContent('400');
    expect(screen.getByTestId('segments')).toHaveTextContent('Chrome');
  });

  it('counts the sessions of the page, and the share of those that started on it that bounced', () => {
    renderFlyout();

    expect(screen.getByTestId('digitalExperienceOverviewPageDetailsSessions')).toHaveTextContent(
      '540'
    );
    expect(screen.getByTestId('digitalExperienceOverviewPageDetailsBounceRate')).toHaveTextContent(
      '20%'
    );
    expect(screen.getByTestId('digitalExperienceOverviewPageDetailsStarted')).toHaveTextContent(
      'of 260 sessions that started here'
    );
  });

  it('does not show a bounce rate of too few sessions that started on the page', () => {
    mockDetails({
      response: {
        ...RESPONSE,
        sessions: { viewed: 20, started: 4, bounced: 4, failedRequests: 0, exits: 0 },
      },
    });
    renderFlyout();

    expect(screen.getByTestId('digitalExperienceOverviewPageDetailsBounceRate')).toHaveTextContent(
      'Not available'
    );
  });

  it('says why the sessions are not known, instead of counting none', () => {
    mockDetails({ response: { ...RESPONSE, sessions: null, sessionsGap: 'unsupportedFilter' } });
    renderFlyout();

    expect(screen.getByTestId('digitalExperienceOverviewPageDetailsSessionsGap')).toHaveTextContent(
      'query of the Overview'
    );
    expect(
      screen.queryByTestId('digitalExperienceOverviewPageDetailsStarted')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceOverviewPageDetailsSessions')).toHaveTextContent(
      'Not available'
    );
  });

  it('opens the sessions that viewed the page and those that started on it, and its errors, from their counts', () => {
    renderFlyout();

    expect(
      screen.getByTestId('digitalExperienceOverviewPageDetailsViewedSessions')
    ).toHaveTextContent('540');
    expect(
      screen.getByTestId('digitalExperienceOverviewPageDetailsStartedSessions')
    ).toHaveTextContent('260 sessions that started here');
    expect(screen.getByTestId('digitalExperienceOverviewPageDetailsErrors')).toHaveTextContent(
      '12'
    );

    expect(
      screen.getByTestId('digitalExperienceOverviewPageDetailsViewedSessions')
    ).toHaveAttribute('href', '/sessions?visitedPage=%2Fproducts%2F%7Bslug%7D');
    expect(
      screen.getByTestId('digitalExperienceOverviewPageDetailsStartedSessions')
    ).toHaveAttribute('href', '/sessions?entryPage=%2Fproducts%2F%7Bslug%7D');
    expect(screen.getByTestId('digitalExperienceOverviewPageDetailsErrors')).toHaveAttribute(
      'href',
      '/errors?page=/products/{slug}'
    );
  });

  it('shows the share of the sessions that viewed the page with a failed request, and those that ended on it', () => {
    renderFlyout();

    expect(
      screen.getByTestId('digitalExperienceOverviewPageDetailsFailedRequests')
    ).toHaveTextContent('15%');
    expect(
      screen.getByTestId('digitalExperienceOverviewPageDetailsFailedRequestSessions')
    ).toHaveTextContent('81 sessions with a failed request');
    expect(screen.getByTestId('digitalExperienceOverviewPageDetailsExits')).toHaveTextContent(
      '135'
    );
    expect(screen.getByTestId('digitalExperienceOverviewPageDetailsExitRate')).toHaveTextContent(
      '25% of the sessions that viewed it'
    );
  });

  it('opens the sessions with a failed request on the page and those that ended on it', () => {
    renderFlyout();

    expect(
      screen.getByTestId('digitalExperienceOverviewPageDetailsFailedRequestsLink')
    ).toHaveAttribute('href', '/sessions?failedRequestPage=%2Fproducts%2F%7Bslug%7D');
    expect(screen.getByTestId('digitalExperienceOverviewPageDetailsExitsLink')).toHaveAttribute(
      'href',
      '/sessions?exitPage=%2Fproducts%2F%7Bslug%7D'
    );
  });

  it('shows no share or rate of too few sessions that viewed the page, and says why', () => {
    mockDetails({
      response: {
        ...RESPONSE,
        sessions: { viewed: 4, started: 4, bounced: 0, failedRequests: 4, exits: 2 },
      },
    });
    renderFlyout();

    expect(
      screen.getByTestId('digitalExperienceOverviewPageDetailsFailedRequests')
    ).toHaveTextContent('Not available');
    expect(
      screen.getByTestId('digitalExperienceOverviewPageDetailsFailedRequestSessions')
    ).toHaveTextContent('Fewer than 10 sessions viewed this page');
    // The count of exits is still known
    expect(screen.getByTestId('digitalExperienceOverviewPageDetailsExits')).toHaveTextContent('2');
    expect(screen.getByTestId('digitalExperienceOverviewPageDetailsExitRate')).toHaveTextContent(
      'Fewer than 10 sessions viewed this page'
    );
  });

  it('shows neither as known when the sessions are not', () => {
    mockDetails({ response: { ...RESPONSE, sessions: null, sessionsGap: 'noSummaries' } });
    renderFlyout();

    expect(
      screen.getByTestId('digitalExperienceOverviewPageDetailsFailedRequests')
    ).toHaveTextContent('Not available');
    expect(screen.getByTestId('digitalExperienceOverviewPageDetailsExits')).toHaveTextContent(
      'Not available'
    );
  });

  it('links no count with nothing to open', () => {
    mockDetails({
      response: {
        ...RESPONSE,
        sessions: { viewed: 0, started: 0, bounced: 0, failedRequests: 0, exits: 0 },
      },
    });
    renderFlyout({ ...PAGE, jsErrors: 0 });

    expect(
      screen.queryByTestId('digitalExperienceOverviewPageDetailsViewedSessions')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('digitalExperienceOverviewPageDetailsStartedSessions')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('digitalExperienceOverviewPageDetailsErrors')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('digitalExperienceOverviewPageDetailsFailedRequestsLink')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('digitalExperienceOverviewPageDetailsExitsLink')
    ).not.toBeInTheDocument();
  });

  it('closes from the footer', () => {
    renderFlyout();

    fireEvent.click(screen.getByTestId('digitalExperienceOverviewPageDetailsClose'));

    expect(onClose).toHaveBeenCalled();
    expect(onFilter).not.toHaveBeenCalled();
  });

  it('names the sessions of a page without a route by its path, as the summaries do', () => {
    renderFlyout({ ...PAGE, url: 'https://shop.example/cart' });

    expect(sessionsHref).toHaveBeenCalledWith({ visitedPage: '/cart' });
    expect(pageErrorsHref).toHaveBeenCalledWith('https://shop.example/cart');
  });

  it('filters the Overview by the page and closes', () => {
    renderFlyout();

    fireEvent.click(screen.getByTestId('digitalExperienceOverviewPageDetailsFilter'));

    expect(onFilter).toHaveBeenCalledWith();
    expect(onClose).toHaveBeenCalled();
  });

  it('filters the Overview by the page and a selected segment, and closes', () => {
    renderFlyout();

    fireEvent.click(screen.getByTestId('selectSegment'));

    expect(onFilter).toHaveBeenCalledWith({ dimension: 'browser', value: 'Chrome' });
    expect(onClose).toHaveBeenCalled();
  });

  it('steps to the page before or after it in the table', () => {
    renderFlyout(PAGE, { index: 1, count: 5 });

    const navigation = screen.getByTestId('digitalExperienceOverviewPageDetailsNavigation');
    expect(navigation).toHaveTextContent('2 of 5');
    fireEvent.click(within(navigation).getByRole('button', { name: /Next page/ }));
    expect(onNavigate).toHaveBeenLastCalledWith(2);
    fireEvent.click(within(navigation).getByRole('button', { name: /Previous page/ }));
    expect(onNavigate).toHaveBeenLastCalledWith(0);
  });

  it('has nothing to step to when the table lists only the page', () => {
    renderFlyout(PAGE, { index: 0, count: 1 });

    expect(
      screen.queryByTestId('digitalExperienceOverviewPageDetailsNavigation')
    ).not.toBeInTheDocument();
  });

  it('offers a retry when the details fail to load', () => {
    mockDetails({ response: undefined, error: new Error('boom') });
    renderFlyout();

    fireEvent.click(screen.getByTestId('digitalExperienceOverviewPageDetailsRetry'));
    expect(refresh).toHaveBeenCalled();
  });
});
