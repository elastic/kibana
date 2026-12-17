/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { createRepositoryClient } from '@kbn/server-route-repository-client';
import {
  JOURNEY_MAX_SESSIONS,
  type ApplicationJourneyResponse,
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
// The chart draws with React Flow, which needs a real layout; its own tests cover it.
jest.mock('../../components/journey_chart/journey_chart', () => ({
  JourneyChart: ({ columns, 'aria-label': label }: JourneyChartProps) => (
    <div data-test-subj="journeyChart" aria-label={label}>
      {columns.map(({ id, title }) => (
        <span key={id}>{title}</span>
      ))}
    </div>
  ),
}));

const JOURNEY_ENDPOINT = 'GET /internal/digital_experience/applications/{serviceName}/journey';
const STEPS_ENDPOINT = 'GET /internal/digital_experience/applications/{serviceName}/journey/steps';

const STEPS: ApplicationJourneyStepsResponse = {
  serviceName: 'shop',
  environments: ['production'],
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

const respondWith = (journey: ApplicationJourneyResponse) =>
  fetch.mockImplementation(async (endpoint: string) =>
    endpoint === STEPS_ENDPOINT ? STEPS : journey
  );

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
    http: {},
    notifications: { toasts: { addWarning: jest.fn() } },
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

  it('says when no session reached the step', async () => {
    respondWith({ columns: [], links: [], sessions: 0, matchingSessions: 0, cappedSessions: 0 });
    renderJourneys(`&journeyAnchor=${encodeURIComponent('page:/cart')}`);

    expect(await screen.findByTestId('digitalExperienceJourneysEmpty')).toHaveTextContent(
      'No sessions reached /cart'
    );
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
