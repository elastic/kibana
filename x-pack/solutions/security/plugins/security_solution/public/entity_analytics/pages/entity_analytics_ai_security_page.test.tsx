/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TestProviders } from '../../common/mock';
import { useAiAgentsInventory } from '../components/ai_security/hooks/use_ai_agents';
import { usePeople } from '../components/ai_security/people/use_people';
import type { PersonRow } from '../components/ai_security/people/types';
import {
  mockInventoryRow as row,
  mockPerson,
} from '../components/ai_security/components/test_utils';
import { EntityAnalyticsAiSecurityPage } from './entity_analytics_ai_security_page';

jest.mock('@kbn/charts-theme', () => ({ useElasticChartsTheme: () => ({}) }));
jest.mock('@elastic/charts', () => ({
  Chart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Settings: () => null,
  Axis: () => null,
  AreaSeries: () => null,
  Position: { Left: 'left' },
  ScaleType: { Linear: 'linear' },
  CurveType: { CURVE_STEP: 'curveStep' },
}));
jest.mock('../../common/hooks/use_space_id', () => ({ useSpaceId: () => 'gen-demo' }));
jest.mock('../components/ai_security/hooks/use_ai_agents', () => ({
  useAiAgentsInventory: jest.fn(),
}));
jest.mock('../components/ai_security/people/use_people', () => ({
  usePeople: jest.fn(),
  usePersonSessions: () => ({ data: [], isLoading: false, isError: false }),
}));
jest.mock('../../flyout_v2/use_flyout_api', () => ({
  useFlyoutApi: () => ({ openAiAgentFlyout: jest.fn(), openUserFlyout: jest.fn() }),
}));
jest.mock('../api/hooks/use_get_watchlists', () => ({
  useGetWatchlists: () => ({ data: [] }),
}));
jest.mock('../components/ai_security/components/hunt_ai_agents_button', () => ({
  HuntAiAgentsButton: () => null,
}));
jest.mock('../components/ai_security/components/unsanctioned_setup_callout', () => ({
  UnsanctionedSetupCallout: () => null,
}));

const UNSANCTIONED_ID = 'unsanctioned-ai-agents-watchlist-id-gen-demo';
const avery = mockPerson({
  entityId: 'user:avery@okta',
  name: 'Avery Quinn',
  emails: ['avery@example.com'],
});

const rows = [
  row({
    entityId: 'unsanctioned-install',
    hostId: 'laptop',
    watchlistIds: [UNSANCTIONED_ID],
    accounts: [{ emails: ['kim@personal.example'] }],
  }),
  row({
    entityId: 'avery-install',
    hostId: 'runner',
    accounts: [{ person: avery, emails: ['avery@example.com'] }],
  }),
];

const person = (overrides: Partial<PersonRow> & { key: string; name: string }): PersonRow => ({
  emails: [],
  tools: [{ name: 'claude_code', sources: ['telemetry'] }],
  agentCount: 0,
  watchlistIds: [],
  ...overrides,
});

const people: PersonRow[] = [
  person({
    key: 'user:avery@okta',
    entityId: 'user:avery@okta',
    name: 'Avery Quinn',
    emails: ['avery@example.com'],
    telemetrySessions: 12,
    agentCount: 1,
    agentSessions: 30,
  }),
  person({
    key: 'email:kim@personal.example',
    name: 'kim@personal.example',
    emails: ['kim@personal.example'],
    telemetrySessions: 3,
  }),
];

const mockPeople = (personRows: PersonRow[]) =>
  (usePeople as jest.Mock).mockReturnValue({
    rows: personRows,
    isLoading: false,
    isError: false,
    telemetryUnavailable: false,
  });

const renderPage = () =>
  render(
    <TestProviders>
      <MemoryRouter>
        <EntityAnalyticsAiSecurityPage />
      </MemoryRouter>
    </TestProviders>
  );

const shownRowIds = () =>
  screen
    .getAllByTestId(/^aiAgentsTableRow-/)
    .map((element) => element.getAttribute('data-test-subj'));

describe('EntityAnalyticsAiSecurityPage', () => {
  beforeEach(() => {
    (useAiAgentsInventory as jest.Mock).mockReturnValue({
      data: { rows, alertsUnavailable: false },
      isLoading: false,
      isError: false,
      dataUpdatedAt: new Date('2026-11-27T12:00:00.000Z').getTime(),
    });
    mockPeople(people);
  });

  it('filters the table from a tile, and clears the filter on a second click', () => {
    renderPage();
    expect(shownRowIds()).toHaveLength(2);
    const tile = screen.getByTestId('eaFaceliftSignalCard-unsanctioned');
    fireEvent.click(tile);
    expect(shownRowIds()).toEqual(['aiAgentsTableRow-unsanctioned-install']);
    expect(screen.getByTestId('aiSecurityInstallsShown')).toHaveTextContent('Showing 1 of 2');
    fireEvent.click(tile);
    expect(shownRowIds()).toHaveLength(2);
  });

  it("finds an install by the person's name", () => {
    renderPage();
    fireEvent.change(screen.getByTestId('aiSecuritySearch'), { target: { value: 'avery' } });
    expect(shownRowIds()).toEqual(['aiAgentsTableRow-avery-install']);
  });

  it('groups the installs by person from the Group by selector', () => {
    renderPage();
    fireEvent.click(screen.getByTestId('group-selector-dropdown'));
    fireEvent.click(screen.getByTestId('panel-person'));
    const groups = screen.getByTestId('aiAgentsGroups');
    expect(within(groups).getByTestId('aiAgentsGroup-person:user:avery@okta')).toHaveTextContent(
      'Avery Quinn'
    );
    expect(
      within(groups).getByTestId('aiAgentsGroup-email:kim@personal.example')
    ).toHaveTextContent('No matching person');
  });

  it('opens on Agents and says what each tab lists', () => {
    renderPage();
    expect(screen.getByTestId('aiSecurityTab-agents')).toHaveTextContent('Agents2');
    expect(screen.getByTestId('aiSecurityTab-people')).toHaveTextContent('People2');
    expect(screen.getByTestId('aiSecurityTabDescription')).toHaveTextContent(
      'AI agents running on your machines.'
    );
    fireEvent.click(screen.getByTestId('aiSecurityTab-people'));
    expect(screen.getByTestId('aiSecurityTabDescription')).toHaveTextContent(
      'People using AI tools.'
    );
  });

  it('lists people with their sessions, and marks an account with no user row', () => {
    renderPage();
    fireEvent.click(screen.getByTestId('aiSecurityTab-people'));
    const averyRow = screen.getByTestId('aiSecurityPeopleRow-user:avery@okta');
    expect(within(averyRow).getByTestId('aiSecurityPeopleSessions')).toHaveTextContent('12');
    expect(within(averyRow).getByTestId('aiSecurityPeopleAgents')).toHaveTextContent('1');
    const kimRow = screen.getByTestId('aiSecurityPeopleRow-email:kim@personal.example');
    expect(within(kimRow).getByTestId('aiSecurityPeopleNoUserRecord')).toBeInTheDocument();
    expect(within(kimRow).queryByTestId('aiSecurityPeopleOpenUser')).not.toBeInTheDocument();
  });

  it("goes from a person's agent count to their agents on the Agents tab", () => {
    renderPage();
    fireEvent.click(screen.getByTestId('aiSecurityTab-people'));
    fireEvent.click(
      within(screen.getByTestId('aiSecurityPeopleRow-user:avery@okta')).getByTestId(
        'aiSecurityPeopleAgents'
      )
    );
    expect(shownRowIds()).toEqual(['aiAgentsTableRow-avery-install']);
  });

  it('says why Agents is empty and points to People when only telemetry is present', () => {
    (useAiAgentsInventory as jest.Mock).mockReturnValue({
      data: { rows: [], alertsUnavailable: false },
      isLoading: false,
      isError: false,
      dataUpdatedAt: 0,
    });
    mockPeople([people[1]]);
    renderPage();
    expect(screen.getByTestId('aiSecurityAgentsEmpty')).toHaveTextContent(
      'Agents come from Elastic Defend on your machines'
    );
    fireEvent.click(screen.getByTestId('aiSecurityViewPeople'));
    expect(screen.getByTestId('aiSecurityPeopleShown')).toHaveTextContent('Showing 1 of 1 person');
    expect(screen.queryByTestId('aiSecurityPeopleAgents')).not.toBeInTheDocument();
  });
});
