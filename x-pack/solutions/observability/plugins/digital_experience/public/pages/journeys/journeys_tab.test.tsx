/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createRepositoryClient } from '@kbn/server-route-repository-client';
import {
  JOURNEY_CONTINUES_NODE_ID,
  JOURNEY_EXIT_NODE_ID,
  JOURNEY_MAX_SESSIONS,
  JOURNEY_OTHER_NODE_ID,
  type ApplicationJourneyResponse,
  type ApplicationJourneySignalsResponse,
  type ApplicationJourneyStepResponse,
  type ApplicationJourneyStepsResponse,
} from '../../../common/journeys';
import { encodeOverviewFilters } from '../../../common/overview_filters_param';
import type { JourneyChartProps } from '../../components/journey_chart/journey_chart';
import { useEnvironment } from '../../hooks/use_environment';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useTimeRange } from '../../hooks/use_time_range';
import { renderApplicationTab } from '../../test_utils/render_application_tab';
import { createUiSettingsMock } from '../../test_utils/ui_settings_mock';
import { JourneysTab } from './journeys_tab';

jest.mock('@kbn/server-route-repository-client');
jest.mock('../../hooks/use_kibana_services');
jest.mock('../../hooks/use_environment');
jest.mock('../../hooks/use_time_range', () => ({
  ...jest.requireActual('../../hooks/use_time_range'),
  useTimeRange: jest.fn(),
}));
// The KQL bar loads a data view for its suggestions; its own tests cover it.
jest.mock('../application_details/otel_overview/components/overview_search_bar', () => ({
  OverviewSearchBar: () => <div data-test-subj="journeysSearchBar" />,
}));
// The chart draws with React Flow, which needs a real layout; its own tests cover it.
jest.mock('../../components/journey_chart/journey_chart', () => ({
  JourneyChart: ({
    columns,
    onNodeClick,
    highlightedLinks,
    isFullScreen,
    onToggleFullScreen,
    'aria-label': label,
  }: JourneyChartProps) => (
    <div data-test-subj="journeyChart" aria-label={label}>
      <button data-test-subj="journeyChartFullScreen" onClick={onToggleFullScreen}>
        {isFullScreen ? 'Exit full screen' : 'Show in full screen'}
      </button>
      {highlightedLinks && (
        <span data-test-subj="journeyChartHighlightedLink">
          {highlightedLinks
            .map(
              ({ sourceColumn, source, targetColumn, target }) =>
                `${sourceColumn}:${source} > ${targetColumn}:${target}`
            )
            .join(', ')}
        </span>
      )}
      {columns.map((column) => (
        <div key={column.id}>
          <span>{column.title}</span>
          {column.nodes.map((node) => (
            <button
              key={node.id}
              data-test-subj={`journeyChartNode-${node.id}`}
              onClick={() => onNodeClick?.({ node, column })}
            >
              {node.label}
              {node.change && (
                <span data-test-subj={`journeyChartChange-${node.id}`}>{node.change.label}</span>
              )}
              {node.badges?.map((badge) => (
                <span key={badge.id} data-test-subj={`journeyChartBadge-${node.id}-${badge.id}`}>
                  {badge.label}
                </span>
              ))}
            </button>
          ))}
        </div>
      ))}
    </div>
  ),
}));

const JOURNEY_ENDPOINT = 'GET /internal/digital_experience/applications/{serviceName}/journey';
const STEP_ENDPOINT = 'GET /internal/digital_experience/applications/{serviceName}/journey/step';
const STEPS_ENDPOINT = 'GET /internal/digital_experience/applications/{serviceName}/journey/steps';

const STEPS: ApplicationJourneyStepsResponse = {
  serviceName: 'shop',
  environments: ['production'],
  filterOptions: {
    browser: [{ key: 'Chrome', count: 3 }],
    os: [],
    device: [{ key: 'Mobile', count: 1 }],
    country: [],
    appVersion: [],
  },
  steps: [{ step: { type: 'page', key: '/cart' }, sessions: 3 }],
};

const JOURNEY: ApplicationJourneyResponse = {
  columns: [
    {
      offset: 0,
      sessions: 3,
      nodes: [{ id: 'page:/cart', step: { type: 'page', key: '/cart' }, sessions: 3 }],
    },
    {
      offset: 1,
      sessions: 2,
      nodes: [{ id: 'page:/checkout', step: { type: 'page', key: '/checkout' }, sessions: 2 }],
    },
  ],
  links: [
    {
      sourceColumn: 0,
      source: 'page:/cart',
      targetColumn: 1,
      target: 'page:/checkout',
      sessions: 2,
    },
  ],
  sessions: 3,
  matchingSessions: 3,
  cappedSessions: 0,
};

const timeRange = { rangeFrom: '2021-01-18T12:00:00.000Z', rangeTo: '2021-01-18T13:00:00.000Z' };
const fetch = jest.fn();
const navigateToUrl = jest.fn();
const chrome = { setIsVisible: jest.fn() };
const toasts = { addWarning: jest.fn(), addDanger: jest.fn() };

const EVIDENCE = {
  sessions: 2,
  jsErrorSessions: 1,
  topErrors: [{ type: 'TypeError', message: 'x is undefined', sessions: 1, sessionIds: ['s1'] }],
  failedRequestSessions: 1,
  topFailedRequests: [
    { method: 'POST', path: '/api/cart', statuses: [502, null], sessions: 1, sessionIds: ['s2'] },
  ],
  frustratedSessions: 1,
  rageClicks: 1,
  deadClicks: 0,
  errorClicks: 0,
  topTargets: [{ selector: '#buy', sessions: 1, sessionIds: ['s2'] }],
  lcpP75Ms: 1800,
  inpP75Ms: 120,
  lcpSessions: 2,
  poorLcpSessions: 0,
};

const STEP: ApplicationJourneyStepResponse = {
  sessions: 2,
  evidence: EVIDENCE,
  sessionIds: ['s1', 's2'],
  jsErrorSessionIds: ['s1'],
  failedRequestSessionIds: ['s2'],
  frustratedSessionIds: ['s2'],
};

const SIGNALS_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/journey/signals';

const SIGNALS: ApplicationJourneySignalsResponse = {
  sessions: 3,
  baseline: { jsErrors: 0.02, failedRequests: 0.01, frustration: 0.05, poorLcp: 0.02 },
  nodes: [
    {
      offset: 1,
      id: 'page:/checkout',
      sessions: 20,
      lcpSessions: 0,
      jsErrors: 0.25,
      failedRequests: 0,
      frustration: 0.05,
      poorLcp: 0,
    },
  ],
  problemPaths: [
    {
      nodes: [
        { offset: 0, id: 'page:/cart' },
        { offset: 1, id: 'page:/checkout' },
      ],
      sessions: 2,
      sampledSessions: 2,
      jsErrors: 0.5,
      frustration: 0,
      troubledSessions: 1,
      p75Ms: 60_000,
    },
  ],
  moves: [
    {
      source: { offset: 0, id: 'page:/cart' },
      target: { offset: 1, id: 'page:/checkout' },
      medianMs: 4000,
      p75Ms: 9000,
      jsErrors: 0.5,
      frustration: null,
    },
  ],
  steps: { 'click:#pay': { tagName: 'button', name: 'pay', page: '/checkout' } },
};

const respondWith = (journey: ApplicationJourneyResponse) =>
  fetch.mockImplementation(async (endpoint: string) => {
    if (endpoint === STEPS_ENDPOINT) return STEPS;
    if (endpoint === STEP_ENDPOINT) return STEP;
    if (endpoint === SIGNALS_ENDPOINT) return SIGNALS;
    return journey;
  });

const journeyQueries = () =>
  fetch.mock.calls
    .filter(([endpoint]) => endpoint === JOURNEY_ENDPOINT)
    .map(([, { params }]) => params.query);

beforeEach(() => {
  jest.clearAllMocks();
  respondWith(JOURNEY);
  jest
    .mocked(createRepositoryClient)
    .mockReturnValue({ fetch } as unknown as ReturnType<typeof createRepositoryClient>);
  jest
    .mocked(useEnvironment)
    .mockReturnValue({ environment: undefined, setEnvironment: jest.fn() });
  jest
    .mocked(useTimeRange)
    .mockReturnValue({ timeRange, isTimeRangeInUrl: true, setTimeRange: jest.fn() });
  jest.mocked(useKibanaServices).mockReturnValue({
    application: {
      getUrlForApp: (_appId: string, { path }: { path: string }) => `/app/dx${path}`,
      navigateToUrl,
    },
    chrome,
    http: {},
    notifications: { toasts },
    uiSettings: createUiSettingsMock(),
    unifiedSearch: { ui: { SearchBar: () => null } },
  } as unknown as ReturnType<typeof useKibanaServices>);
});

const renderJourneys = (search = '') =>
  renderApplicationTab(<JourneysTab serviceName="shop" />, `/shop/journeys?source=otel${search}`);

describe('JourneysTab', () => {
  it('draws the journey of the settings in the URL, without the page filters', async () => {
    const filters = encodeOverviewFilters({
      browser: [{ value: 'Chrome', exclude: false }],
      pageUrl: [{ value: '/home', exclude: false }],
    });
    renderJourneys(
      `&journeyDirection=endsWith&journeyAnchor=${encodeURIComponent(
        'page:/cart'
      )}&journeySteps=3&journeyCombine=false&filters=${encodeURIComponent(filters ?? '')}`
    );

    expect(await screen.findByTestId('journeyChart')).toHaveAccessibleName(
      'Where sessions came from before /cart'
    );
    expect(journeyQueries()).toEqual([
      expect.objectContaining({
        direction: 'endsWith',
        anchor: 'page:/cart',
        steps: '3',
        combineRepeated: 'false',
        filters: encodeOverviewFilters({ browser: [{ value: 'Chrome', exclude: false }] }),
      }),
    ]);
    expect(screen.getByTestId('digitalExperienceJourneysPageFiltersNote')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceJourneysSummary')).toHaveTextContent(
      'Based on 3 sessions.'
    );
  });

  it('starts from the entry pages by default and says when the journey is a sample', async () => {
    respondWith({ ...JOURNEY, sessions: JOURNEY_MAX_SESSIONS, matchingSessions: 42318 });
    renderJourneys();

    expect(await screen.findByTestId('journeyChart')).toHaveTextContent('Entry page');
    expect(journeyQueries()[0]).toEqual(
      expect.objectContaining({ direction: 'startsWith', steps: '5', combineRepeated: 'true' })
    );
    expect(journeyQueries()[0]).not.toHaveProperty('anchor');
    expect(screen.getByTestId('digitalExperienceJourneysSummary')).toHaveTextContent(
      'Based on a sample of 10,000 of 42,318 sessions.'
    );
  });

  it('says the sessions are about as many when it read a slice of them, in the summary and the step picker', async () => {
    fetch.mockImplementation(async (endpoint: string) => {
      if (endpoint === STEPS_ENDPOINT) {
        return { ...STEPS, steps: [{ ...STEPS.steps[0], sessions: 74_480 }], sessionShare: 1 / 4 };
      }
      if (endpoint === SIGNALS_ENDPOINT) return SIGNALS;
      return {
        ...JOURNEY,
        sessions: JOURNEY_MAX_SESSIONS,
        matchingSessions: 317_488,
        sessionShare: 1 / 16,
      };
    });
    renderJourneys();

    await screen.findByTestId('journeyChart');
    expect(screen.getByTestId('digitalExperienceJourneysSummary')).toHaveTextContent(
      'Based on a sample of 10,000 of about 317,488 sessions.'
    );
    const input = within(screen.getByTestId('digitalExperienceJourneysAnchor')).getByRole(
      'combobox'
    );
    fireEvent.click(input);
    expect(await screen.findByText('about 74,480 sessions')).toBeInTheDocument();
  });

  it('says when no session reached the step', async () => {
    respondWith({ columns: [], links: [], sessions: 0, matchingSessions: 0, cappedSessions: 0 });
    renderJourneys(`&journeyAnchor=${encodeURIComponent('page:/cart')}`);

    expect(await screen.findByTestId('digitalExperienceJourneysEmpty')).toHaveTextContent(
      'No sessions reached /cart'
    );
  });

  it('opens what the sessions of a step ran into, to watch them or narrow the journey to them', async () => {
    const history = renderJourneys(`&journeyAnchor=${encodeURIComponent('page:/cart')}`);
    fireEvent.click(await screen.findByTestId('journeyChartNode-page:/checkout'));

    const flyout = await screen.findByTestId('digitalExperienceJourneyStepFlyout');
    const jsErrors = await screen.findByTestId('digitalExperienceJourneyStepSignal-jsErrors');
    expect(jsErrors).toHaveTextContent('Hit a JS error50%1 of 2 sessions');
    // Next to the journey's share, from the signals.
    expect(jsErrors).toHaveTextContent('vs 2% for the journey');
    expect(screen.getByTestId('digitalExperienceJourneyStepWatch-jsErrors')).toHaveAttribute(
      'href',
      expect.stringContaining('sessionIds=s1')
    );
    expect(flyout).toHaveTextContent('TypeError x is undefined');
    // Failed requests: a signal of their own, and the requests that failed, by endpoint.
    expect(
      screen.getByTestId('digitalExperienceJourneyStepSignal-failedRequests')
    ).toHaveTextContent('Hit a failed request50%1 of 2 sessions');
    expect(screen.getByTestId('digitalExperienceJourneyStepFailedRequest')).toHaveTextContent(
      'POST /api/cart 502, no response'
    );
    expect(screen.getByTestId('digitalExperienceJourneyStepWatch-failedRequests')).toHaveAttribute(
      'href',
      expect.stringContaining('sessionIds=s2')
    );
    expect(screen.getByTestId('digitalExperienceJourneyStepErrorWatch')).toHaveAttribute(
      'href',
      expect.stringContaining('sessionIds=s1')
    );
    expect(screen.getByTestId('digitalExperienceJourneyStepTargetWatch')).toHaveAttribute(
      'href',
      expect.stringContaining('sessionIds=s2')
    );
    const stepQuery = fetch.mock.calls.find(([endpoint]) => endpoint === STEP_ENDPOINT)?.[1].params
      .query;
    expect(stepQuery).toEqual(
      expect.objectContaining({ anchor: 'page:/cart', node: '[[1,"page:/checkout"]]' })
    );
    expect(screen.getByTestId('digitalExperienceJourneyStepWatch')).toHaveAttribute(
      'href',
      expect.stringContaining('sessionIds=s1%2Cs2')
    );

    fireEvent.click(screen.getByTestId('digitalExperienceJourneyStepNarrow'));

    await waitFor(() =>
      expect(new URLSearchParams(history.location.search).get('journeyThrough')).toBe(
        '[[1,"page:/checkout"]]'
      )
    );
    expect(await screen.findByTestId('digitalExperienceJourneysNarrowed')).toHaveTextContent(
      '1 step after: /checkout'
    );
    expect(journeyQueries().at(-1)).toEqual(
      expect.objectContaining({ through: '[[1,"page:/checkout"]]' })
    );
  });

  it('narrows the journey to the sessions that came to a step from one before it', async () => {
    const history = renderJourneys(`&journeyAnchor=${encodeURIComponent('page:/cart')}`);
    fireEvent.click(await screen.findByTestId('journeyChartNode-page:/checkout'));

    const before = await screen.findByTestId('digitalExperienceJourneyStepBeforeList');
    expect(before).toHaveTextContent('/cart');
    expect(screen.queryByTestId('digitalExperienceJourneyStepAfter')).not.toBeInTheDocument();

    fireEvent.click(within(before).getByTestId('digitalExperienceJourneyStepBeforeListItem'));

    await waitFor(() =>
      expect(new URLSearchParams(history.location.search).get('journeyThrough')).toBe(
        '[[0,"page:/cart"],[1,"page:/checkout"]]'
      )
    );
    expect(screen.queryByTestId('digitalExperienceJourneyStepFlyout')).not.toBeInTheDocument();
  });

  it('narrows to the other steps before the step picked with them, and keeps what it had in place', async () => {
    const [entry] = JOURNEY.columns;
    respondWith({
      ...JOURNEY,
      columns: [
        entry,
        {
          offset: 1,
          sessions: 2,
          nodes: [{ id: JOURNEY_OTHER_NODE_ID, sessions: 2, otherSteps: 3 }],
        },
      ],
      links: [{ ...JOURNEY.links[0], target: JOURNEY_OTHER_NODE_ID }],
    });
    const history = renderJourneys(`&journeyAnchor=${encodeURIComponent('page:/cart')}`);
    const narrowThroughEntry = async () => {
      fireEvent.click(await screen.findByTestId(`journeyChartNode-${JOURNEY_OTHER_NODE_ID}`));
      fireEvent.click(
        within(await screen.findByTestId('digitalExperienceJourneyStepBeforeList')).getByTestId(
          'digitalExperienceJourneyStepBeforeListItem'
        )
      );
    };

    // The server reads each node in the chart of those before it, which the other steps are of.
    await narrowThroughEntry();
    await waitFor(() =>
      expect(new URLSearchParams(history.location.search).get('journeyThrough')).toBe(
        `[[1,"${JOURNEY_OTHER_NODE_ID}"],[0,"page:/cart"]]`
      )
    );
    expect(
      within(screen.getByTestId('digitalExperienceJourneysNarrowed'))
        .getAllByTestId(/^digitalExperienceJourneysNarrowed-/)
        .map((badge) => badge.getAttribute('data-test-subj'))
    ).toEqual(['digitalExperienceJourneysNarrowed-0', 'digitalExperienceJourneysNarrowed-1']);

    // Narrowing to nodes it already has leaves them where they are.
    await narrowThroughEntry();
    expect(new URLSearchParams(history.location.search).get('journeyThrough')).toBe(
      `[[1,"${JOURNEY_OTHER_NODE_ID}"],[0,"page:/cart"]]`
    );
  });

  it('says when the badges and insights fail to load, keeps the journey, and loads them again', async () => {
    fetch.mockImplementation(async (endpoint: string) => {
      if (endpoint === SIGNALS_ENDPOINT) throw new Error('The signals failed');
      if (endpoint === STEPS_ENDPOINT) return STEPS;
      return JOURNEY;
    });
    renderJourneys(`&journeyAnchor=${encodeURIComponent('page:/cart')}`);

    expect(await screen.findByTestId('digitalExperienceJourneysSignalsError')).toHaveTextContent(
      'Could not load the badges and insights of this journey'
    );
    expect(screen.getByTestId('journeyChart')).toBeInTheDocument();
    // The transitions come with the journey, so they stay.
    expect(screen.getByTestId('digitalExperienceJourneysMoves')).toHaveTextContent('/checkout');
    expect(
      screen.queryByTestId('digitalExperienceJourneysInsightsTab-problemPaths')
    ).not.toBeInTheDocument();

    respondWith(JOURNEY);
    fireEvent.click(screen.getByTestId('digitalExperienceJourneysSignalsRetry'));

    expect(await screen.findByTestId('digitalExperienceJourneysProblemPaths')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceJourneysSignalsError')).not.toBeInTheDocument();
  });

  it('uses typed text as a page only when it is a path, so a search never becomes the step', async () => {
    const history = renderJourneys();
    await screen.findByTestId('journeyChart');
    const input = within(screen.getByTestId('digitalExperienceJourneysAnchor')).getByRole(
      'combobox'
    );

    fireEvent.change(input, { target: { value: 'add-to-cart' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    expect(new URLSearchParams(history.location.search).get('journeyAnchor')).toBeNull();

    fireEvent.change(input, { target: { value: '/orders/new' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(new URLSearchParams(history.location.search).get('journeyAnchor')).toBe(
        'page:/orders/new'
      )
    );
  });

  it("offers the Overview's device and app filters, not those on a page", async () => {
    renderJourneys();
    await screen.findByTestId('journeyChart');

    expect(
      screen
        .getAllByTestId(/^digitalExperienceJourneysFilter-\w+$/)
        .map((button) => button.getAttribute('data-test-subj'))
    ).toEqual([
      'digitalExperienceJourneysFilter-browser',
      'digitalExperienceJourneysFilter-device',
    ]);
    expect(
      fetch.mock.calls.find(([endpoint]) => endpoint === STEPS_ENDPOINT)?.[1].params.query
    ).toEqual(expect.objectContaining({ start: expect.any(String) }));
  });

  it("shows the chart's panel over the whole page, without Kibana's header, until Escape", async () => {
    renderJourneys();
    await screen.findByTestId('journeyChart');
    const panelOf = () => screen.getByTestId('digitalExperienceJourneysChartPanel');
    expect(panelOf()).not.toHaveStyle({ position: 'fixed' });

    fireEvent.click(screen.getByTestId('journeyChartFullScreen'));

    expect(chrome.setIsVisible).toHaveBeenLastCalledWith(false);
    expect(panelOf()).toHaveStyle({ position: 'fixed' });
    expect(panelOf()).toHaveFocus();
    expect(screen.getByTestId('journeyChartFullScreen')).toHaveTextContent('Exit full screen');

    // An Escape in a popover of the panel only closes the popover.
    fireEvent.click(screen.getByTestId('digitalExperienceJourneysOptions'));
    const toggle = await screen.findByTestId('digitalExperienceJourneysIncludeClicks');
    fireEvent.keyDown(toggle, { key: 'Escape' });
    expect(panelOf()).toHaveStyle({ position: 'fixed' });

    fireEvent.keyDown(panelOf(), { key: 'Escape' });

    expect(chrome.setIsVisible).toHaveBeenLastCalledWith(true);
    expect(panelOf()).not.toHaveStyle({ position: 'fixed' });

    // Leaving the tab in full screen gives the header back too.
    fireEvent.click(screen.getByTestId('journeyChartFullScreen'));
    expect(chrome.setIsVisible).toHaveBeenLastCalledWith(false);
    cleanup();
    expect(chrome.setIsVisible).toHaveBeenLastCalledWith(true);
  });

  it('shows more steps of the sessions that went on past the last one, keeping the narrowing', async () => {
    const through = encodeURIComponent('[[1,"page:/checkout"]]');
    respondWith({
      ...JOURNEY,
      columns: [
        ...JOURNEY.columns,
        {
          offset: 5,
          sessions: 2,
          nodes: [{ id: JOURNEY_CONTINUES_NODE_ID, sessions: 2, limit: 'continues' }],
        },
      ],
    });
    const history = renderJourneys(`&journeyThrough=${through}`);

    const continues = await screen.findByTestId(`journeyChartNode-${JOURNEY_CONTINUES_NODE_ID}`);
    expect(continues).toHaveTextContent('Show 3 more steps');
    fireEvent.click(continues);

    await waitFor(() =>
      expect(new URLSearchParams(history.location.search).get('journeySteps')).toBe('8')
    );
    expect(new URLSearchParams(history.location.search).get('journeyThrough')).toBe(
      '[[1,"page:/checkout"]]'
    );
    expect(journeyQueries().at(-1)).toEqual(expect.objectContaining({ steps: '8' }));
    // It shows steps, not what the sessions of a step ran into.
    expect(screen.queryByTestId('digitalExperienceJourneyStepFlyout')).not.toBeInTheDocument();
    expect(fetch.mock.calls.some(([endpoint]) => endpoint === STEP_ENDPOINT)).toBe(false);
  });

  it('offers every step count up to 10, then every 5th up to 50, and the one of a link', async () => {
    renderJourneys('&journeySteps=12');

    const picker = await screen.findByTestId('digitalExperienceJourneysSteps');
    expect(Array.from(picker.querySelectorAll('option'), ({ value }) => Number(value))).toEqual([
      2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30, 35, 40, 45, 50,
    ]);
    expect(picker).toHaveValue('12');
  });

  it('drops a narrowing to the sessions that went on once more steps show them', async () => {
    const through = encodeURIComponent(`[[5,"${JOURNEY_CONTINUES_NODE_ID}"]]`);
    const history = renderJourneys(`&journeyThrough=${through}`);
    await screen.findByTestId('journeyChart');

    fireEvent.change(screen.getByTestId('digitalExperienceJourneysSteps'), {
      target: { value: '15' },
    });

    await waitFor(() =>
      expect(new URLSearchParams(history.location.search).get('journeySteps')).toBe('15')
    );
    expect(new URLSearchParams(history.location.search).get('journeyThrough')).toBeNull();
  });

  it('makes clicks steps when asked to, and keeps that in the URL', async () => {
    const history = renderJourneys();
    await screen.findByTestId('journeyChart');

    fireEvent.click(screen.getByTestId('digitalExperienceJourneysOptions'));
    fireEvent.click(await screen.findByTestId('digitalExperienceJourneysIncludeClicks'));

    await waitFor(() => expect(journeyQueries()).toHaveLength(2));
    expect(new URLSearchParams(history.location.search).get('journeyClicks')).toBe('true');
    expect(journeyQueries()[1]).toEqual(expect.objectContaining({ includeClicks: 'true' }));
  });

  it('marks a step whose sessions hit JS errors far more than the journey does', async () => {
    renderJourneys(`&journeyAnchor=${encodeURIComponent('page:/cart')}`);

    expect(
      await screen.findByTestId('journeyChartBadge-page:/checkout-jsErrors')
    ).toHaveTextContent('25%');
    expect(screen.getByTestId('digitalExperienceJourneysSummary')).toHaveTextContent(
      'Badges mark the steps'
    );
  });

  it('lists the problem paths, and narrows the journey to one', async () => {
    const history = renderJourneys(`&journeyAnchor=${encodeURIComponent('page:/cart')}`);

    const paths = await screen.findByTestId('digitalExperienceJourneysProblemPaths');
    expect(
      within(paths)
        .getAllByTestId('digitalExperienceJourneysInsightStep')
        .map((chip) => chip.textContent)
    ).toEqual(['Viewed page: /cart', 'Viewed page: /checkout']);
    expect(paths).toHaveTextContent('1 of 2 (50%)');

    fireEvent.click(within(paths).getByTestId('digitalExperienceJourneysProblemPathShow'));

    await waitFor(() =>
      expect(new URLSearchParams(history.location.search).get('journeyThrough')).toBe(
        '[[0,"page:/cart"],[1,"page:/checkout"]]'
      )
    );
  });

  it('draws the links of the path whose row the pointer is on in the chart', async () => {
    renderJourneys(`&journeyAnchor=${encodeURIComponent('page:/cart')}`);

    const [row] = await screen.findAllByTestId('digitalExperienceJourneysProblemPathRow');
    fireEvent.mouseEnter(row);
    expect(screen.getByTestId('journeyChartHighlightedLink')).toHaveTextContent(
      'column-0:page:/cart > column-1:page:/checkout'
    );
    fireEvent.mouseLeave(row);
    expect(screen.queryByTestId('journeyChartHighlightedLink')).not.toBeInTheDocument();

    // A row the tab takes away with it does not stay drawn.
    fireEvent.mouseEnter(row);
    fireEvent.click(screen.getByTestId('digitalExperienceJourneysInsightsTab-moves'));
    expect(screen.queryByTestId('journeyChartHighlightedLink')).not.toBeInTheDocument();
  });

  it('narrows the journey to the sessions of a problem path when its row is clicked', async () => {
    const history = renderJourneys(`&journeyAnchor=${encodeURIComponent('page:/cart')}`);

    const [row] = await screen.findAllByTestId('digitalExperienceJourneysProblemPathRow');
    fireEvent.click(within(row).getByText('1 of 2 (50%)'));

    await waitFor(() =>
      expect(new URLSearchParams(history.location.search).get('journeyThrough')).toBe(
        '[[0,"page:/cart"],[1,"page:/checkout"]]'
      )
    );
  });

  it('opens the sessions of a problem path: those of its last step through the steps before', async () => {
    renderJourneys(`&journeyAnchor=${encodeURIComponent('page:/cart')}`);

    const [row] = await screen.findAllByTestId('digitalExperienceJourneysProblemPathRow');
    fireEvent.click(within(row).getByTestId('digitalExperienceJourneysProblemPathWatch'));

    await waitFor(() => expect(navigateToUrl).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalledWith(
      STEP_ENDPOINT,
      expect.objectContaining({
        params: expect.objectContaining({
          query: expect.objectContaining({
            through: '[[0,"page:/cart"]]',
            node: '[[1,"page:/checkout"]]',
          }),
        }),
      })
    );
  });

  it('has no tab for the slowest steps, which the transitions sort by time', async () => {
    renderJourneys(`&journeyAnchor=${encodeURIComponent('page:/cart')}`);

    await screen.findByTestId('digitalExperienceJourneysProblemPaths');
    expect(
      screen.queryByTestId('digitalExperienceJourneysInsightsTab-slowSteps')
    ).not.toBeInTheDocument();
  });

  it('watches a move into the other steps as the chart folds them, and says when none went that way', async () => {
    const otherJourney: ApplicationJourneyResponse = {
      ...JOURNEY,
      columns: [
        JOURNEY.columns[0],
        {
          offset: 1,
          sessions: 2,
          nodes: [{ id: JOURNEY_OTHER_NODE_ID, sessions: 2, otherSteps: 3 }],
        },
      ],
      links: [{ ...JOURNEY.links[0], target: JOURNEY_OTHER_NODE_ID }],
    };
    respondWith(otherJourney);
    renderJourneys(`&journeyAnchor=${encodeURIComponent('page:/cart')}`);
    fireEvent.click(await screen.findByTestId('digitalExperienceJourneysInsightsTab-moves'));
    const watch = () =>
      within(screen.getByTestId('digitalExperienceJourneysMoveRow')).getByTestId(
        'digitalExperienceJourneysMoveWatch'
      );

    fireEvent.click(watch());

    // The other steps narrow the journey first, judged on the chart's columns, and the sessions are
    // those of the step they came from: never the other steps of a journey narrowed to one step.
    await waitFor(() => expect(navigateToUrl).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalledWith(
      STEP_ENDPOINT,
      expect.objectContaining({
        params: expect.objectContaining({
          query: expect.objectContaining({
            through: `[[1,"${JOURNEY_OTHER_NODE_ID}"]]`,
            node: '[[0,"page:/cart"]]',
          }),
        }),
      })
    );

    fetch.mockImplementation(async (endpoint: string) =>
      endpoint === STEP_ENDPOINT ? { ...STEP, sessionIds: [] } : otherJourney
    );
    fireEvent.click(watch());

    await waitFor(() =>
      expect(toasts.addWarning).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'No sessions to watch' })
      )
    );
    expect(navigateToUrl).toHaveBeenCalledTimes(1);
  });

  it('lists every transition of the chart, filters them, and narrows the journey to one', async () => {
    respondWith({
      ...JOURNEY,
      columns: [
        JOURNEY.columns[0],
        {
          ...JOURNEY.columns[1],
          sessions: 3,
          nodes: [
            ...JOURNEY.columns[1].nodes,
            { id: JOURNEY_EXIT_NODE_ID, sessions: 1, boundary: 'exit' },
          ],
        },
      ],
      links: [
        ...JOURNEY.links,
        {
          sourceColumn: 0,
          source: 'page:/cart',
          targetColumn: 1,
          target: JOURNEY_EXIT_NODE_ID,
          sessions: 1,
        },
      ],
    });
    const history = renderJourneys(`&journeyAnchor=${encodeURIComponent('page:/cart')}`);

    fireEvent.click(await screen.findByTestId('digitalExperienceJourneysInsightsTab-moves'));

    const rowsText = () =>
      screen
        .queryAllByTestId('digitalExperienceJourneysMoveRow')
        .map((row) => row.textContent ?? '');
    expect(rowsText()).toEqual([
      expect.stringMatching(/Start → 1 step after.*\/cart.*\/checkout.*2.*66\.7%/),
      expect.stringMatching(/Start → 1 step after.*\/cart.*Session ended.*1.*33\.3%/),
    ]);
    // Its time and issues come with the signals, a dash where there are too few sessions.
    const [checkout, exit] = screen.getAllByTestId('digitalExperienceJourneysMoveRow');
    expect(within(checkout).getByTestId('digitalExperienceJourneysMoveTime')).toHaveTextContent(
      '4.00 sp75 9.00 s'
    );
    expect(within(checkout).getByTestId('digitalExperienceJourneysMoveJsErrors')).toHaveTextContent(
      '50%'
    );
    // Far above the journey's 2%, so it stands out.
    expect(
      within(checkout).getByTestId('digitalExperienceJourneysOutstandingShare')
    ).toHaveAttribute('title', '25.0× the journey’s 2%');
    // A dash says why there is no value.
    expect(
      within(checkout)
        .getByTestId('digitalExperienceJourneysMoveFrustration')
        .querySelector('[title]')
    ).toHaveAttribute('title', expect.stringContaining('Fewer than 10 of its sessions were read'));
    expect(within(exit).getByTestId('digitalExperienceJourneysMoveJsErrors')).toHaveTextContent(
      '-'
    );

    // Sorted by the share of JS errors either way, the move without one last, and kept in the URL.
    const table = screen.getByTestId('digitalExperienceJourneysMoves');
    fireEvent.click(within(table).getByRole('button', { name: /JS errors/ }));
    expect(rowsText()[1]).toContain('Session ended');
    fireEvent.click(within(table).getByRole('button', { name: /JS errors/ }));
    expect(rowsText()[1]).toContain('Session ended');
    const query = new URLSearchParams(history.location.search);
    expect([query.get('journeyMovesSort'), query.get('journeyMovesSortDirection')]).toEqual([
      'jsErrors',
      'desc',
    ]);

    // The pointer on a row draws its link in the chart, until it leaves.
    const [checkoutRow] = screen.getAllByTestId('digitalExperienceJourneysMoveRow');
    fireEvent.mouseEnter(checkoutRow);
    expect(screen.getByTestId('journeyChartHighlightedLink')).toHaveTextContent(
      'column-0:page:/cart > column-1:page:/checkout'
    );
    fireEvent.mouseLeave(checkoutRow);
    expect(screen.queryByTestId('journeyChartHighlightedLink')).not.toBeInTheDocument();

    // Watch opens the sessions of the move: those of its target through its source.
    fireEvent.click(within(checkoutRow).getByTestId('digitalExperienceJourneysMoveWatch'));
    await waitFor(() => expect(navigateToUrl).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalledWith(
      STEP_ENDPOINT,
      expect.objectContaining({
        params: expect.objectContaining({
          query: expect.objectContaining({
            through: '[[0,"page:/cart"]]',
            node: '[[1,"page:/checkout"]]',
          }),
        }),
      })
    );
    expect(navigateToUrl.mock.calls[0][0]).toContain('sessionIds=');

    fireEvent.click(screen.getByTestId('digitalExperienceJourneysMovesBoundaryOnly'));
    expect(rowsText()).toEqual([expect.stringContaining('Session ended')]);

    fireEvent.click(screen.getByTestId('digitalExperienceJourneysMovesBoundaryOnly'));
    fireEvent.change(screen.getByTestId('digitalExperienceJourneysMovesSearch'), {
      target: { value: 'checkout' },
    });
    expect(rowsText()).toEqual([expect.stringContaining('/checkout')]);

    fireEvent.click(
      within(screen.getByTestId('digitalExperienceJourneysMoveRow')).getByText('66.7%')
    );

    await waitFor(() =>
      expect(new URLSearchParams(history.location.search).get('journeyThrough')).toBe(
        '[[0,"page:/cart"],[1,"page:/checkout"]]'
      )
    );
  });

  it('draws the journey of the sessions of a length once typing stops, and says so', async () => {
    const history = renderJourneys();
    await screen.findByTestId('journeyChart');

    fireEvent.change(screen.getByTestId('digitalExperienceJourneysMinSessionSteps'), {
      target: { value: '3' },
    });

    await waitFor(() => expect(journeyQueries()).toHaveLength(2), { timeout: 3000 });
    expect(new URLSearchParams(history.location.search).get('journeyMinSessionSteps')).toBe('3');
    expect(journeyQueries()[1]).toEqual(expect.objectContaining({ minSessionSteps: '3' }));
    expect(journeyQueries()[1]).not.toHaveProperty('maxSessionSteps');
    expect(await screen.findByTestId('digitalExperienceJourneysSummary')).toHaveTextContent(
      'Only sessions with at least 3 steps.'
    );
  });

  it('does not draw a journey of a least above the most', async () => {
    renderJourneys('&journeyMaxSessionSteps=2');
    await screen.findByTestId('journeyChart');

    fireEvent.change(screen.getByTestId('digitalExperienceJourneysMinSessionSteps'), {
      target: { value: '5' },
    });

    expect(screen.getByTestId('digitalExperienceJourneysMinSessionSteps')).toBeInvalid();
    // Longer than typing takes to apply.
    await act(() => new Promise((resolve) => setTimeout(resolve, 900)));
    expect(journeyQueries()).toHaveLength(1);
  });

  it('compares the journey with an earlier one, and says what changed', async () => {
    respondWith({
      ...JOURNEY,
      columns: [
        {
          ...JOURNEY.columns[0],
          sessions: 30,
          nodes: [{ ...JOURNEY.columns[0].nodes[0], sessions: 30 }],
        },
        {
          ...JOURNEY.columns[1],
          sessions: 20,
          nodes: [{ ...JOURNEY.columns[1].nodes[0], sessions: 20 }],
        },
      ],
      links: [{ ...JOURNEY.links[0], sessions: 20 }],
      sessions: 30,
      matchingSessions: 30,
      comparison: {
        comparison: 'previousWeek',
        start: '2021-01-11T12:00:00.000Z',
        end: '2021-01-11T13:00:00.000Z',
        sessions: 40,
        matchingSessions: 40,
        columns: [
          { offset: 0, sessions: 40, nodes: [{ id: 'page:/cart', sessions: 40 }] },
          {
            offset: 1,
            sessions: 40,
            nodes: [
              { id: 'page:/checkout', sessions: 10 },
              { id: 'exit', sessions: 30 },
            ],
          },
        ],
        links: [{ sourceColumn: 0, source: 'page:/cart', target: 'page:/checkout', sessions: 10 }],
      },
    });
    const history = renderJourneys(`&journeyAnchor=${encodeURIComponent('page:/cart')}`);
    await screen.findByTestId('journeyChart');

    fireEvent.change(screen.getByTestId('digitalExperienceJourneysCompare'), {
      target: { value: 'previousWeek' },
    });

    await waitFor(() =>
      expect(journeyQueries().at(-1)).toEqual(
        expect.objectContaining({ compareTo: 'previousWeek' })
      )
    );
    expect(new URLSearchParams(history.location.search).get('journeyCompare')).toBe('previousWeek');
    // The signals don't read the earlier range, so they aren't read again for it.
    expect(fetch.mock.calls.filter(([endpoint]) => endpoint === SIGNALS_ENDPOINT)).toHaveLength(1);
    expect(screen.getByTestId('digitalExperienceJourneysSummary')).toHaveTextContent(
      'Compared with the week before'
    );
    // Every session of its column is on the checkout, against 10 of 40 then.
    expect(screen.getByTestId('journeyChartChange-page:/checkout')).toHaveTextContent('▲ 75.0 pp');

    // 20 of the 30 sessions on the cart went on to the checkout, against 10 of 40: up 41.7 points.
    fireEvent.click(screen.getByTestId('digitalExperienceJourneysInsightsTab-moves'));
    const [row] = await screen.findAllByTestId('digitalExperienceJourneysMoveRow');
    expect(within(row).getByTestId('digitalExperienceJourneysMoveChange')).toHaveTextContent(
      '▲ 41.7 pp'
    );
    expect(row).toHaveTextContent('was 10');
  });

  it('keeps a new direction in the URL and draws its journey', async () => {
    const history = renderJourneys();
    await screen.findByTestId('journeyChart');

    fireEvent.click(screen.getByTestId('digitalExperienceJourneysDirection-endsWith'));

    await waitFor(() => expect(journeyQueries()).toHaveLength(2));
    expect(new URLSearchParams(history.location.search).get('journeyDirection')).toBe('endsWith');
    expect(journeyQueries()[1]).toEqual(expect.objectContaining({ direction: 'endsWith' }));
  });
});
