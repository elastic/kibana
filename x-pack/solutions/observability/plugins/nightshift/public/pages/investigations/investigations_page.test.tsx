/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { I18nProvider } from '@kbn/i18n-react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { InvestigationsPage } from './investigations_page';
import {
  splitInvestigationsByState,
  useFetchAllInvestigations,
} from '../../data/investigations/use_fetch_investigations';
import { useTeams } from '../../data/ownership/use_ownership';

jest.mock('../../data/investigations/use_fetch_investigations', () => ({
  ...jest.requireActual('../../data/investigations/use_fetch_investigations'),
  useFetchAllInvestigations: jest.fn(),
}));
jest.mock('../../data/ownership/use_ownership');
let mockOwnershipTeams: unknown[] = [];
jest.mock('../../data/ownership/use_ownership_api', () => ({
  useOwnershipServices: () => ({ data: { services: [] } }),
  useOwnershipTeams: () => ({ data: { teams: mockOwnershipTeams } }),
}));
jest.mock('../../data/investigations/use_fetch_investigation_teams', () => ({
  useFetchInvestigationTeams: () => ({ counts: [], none: 0, isLoading: false }),
}));
jest.mock('../../data/investigations/use_fetch_investigation_services', () => ({
  useFetchInvestigationServices: () => ({ services: [], isLoading: false }),
}));
const mockSetTeam = jest.fn(async () => true);
jest.mock('../../data/investigations/use_update_investigation_team', () => ({
  useUpdateInvestigationTeam: () => ({ setTeam: mockSetTeam }),
}));
jest.mock('./investigations_activity', () => ({
  InvestigationsActivity: ({
    groupBy,
    onGroupByChange,
  }: {
    groupBy: string;
    onGroupByChange: (groupBy: string) => void;
  }) => (
    <button
      data-test-subj="mockGroupBy"
      data-group-by={groupBy}
      onClick={() => onGroupByChange('service')}
    />
  ),
}));
jest.mock('../../components/ui/time_range_picker', () => ({
  NightshiftTimeRangePicker: ({ showRefreshButton }: { showRefreshButton?: boolean }) =>
    showRefreshButton ? <span data-test-subj="mockRefreshButton" /> : null,
}));
jest.mock('../../components/entities/investigation/investigation_card_actions', () => ({
  InvestigationCardActions: () => null,
}));
jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      agentBuilder: undefined,
      notifications: { toasts: { addDanger: jest.fn(), addSuccess: jest.fn() } },
      application: {
        navigateToUrl: jest.fn(),
        getUrlForApp: (_app: string, { path }: { path: string }) => `/app/nightshift${path}`,
      },
    },
  }),
}));

const now = new Date().toISOString();
const make = (
  id: string,
  metadata: Partial<InvestigationSummary['metadata']>
): InvestigationSummary => ({
  id,
  title: `Investigation ${id}`,
  title_pending: false,
  created_at: now,
  updated_at: now,
  agent_id: 'nightshift.investigation',
  metadata: { status: 'open', ...metadata },
  in_progress: false,
  subjects: [],
});

const investigations = [
  make('a', { team: 'checkout', services: ['cart', 'shipping'] }),
  make('b', { team: 'checkout', services: ['cart'] }),
  make('c', {}),
  make('d', {}),
];

const LocationProbe = () => <span data-test-subj="probe">{useLocation().search}</span>;

const renderPage = (path = '/investigations') =>
  render(
    <EuiProvider>
      <I18nProvider>
        <MemoryRouter initialEntries={[path]}>
          <InvestigationsPage />
          <LocationProbe />
        </MemoryRouter>
      </I18nProvider>
    </EuiProvider>
  );

const mockList = (rows: InvestigationSummary[]) =>
  (useFetchAllInvestigations as jest.Mock).mockReturnValue({
    investigations: rows,
    ...splitInvestigationsByState(rows),
  });

beforeEach(() => {
  mockSetTeam.mockClear();
  mockList(investigations);
  mockOwnershipTeams = [
    { slug: 'checkout', name: 'Checkout', status: 'confirmed', services: [] },
    { slug: 'logistics', name: 'Logistics', status: 'confirmed', services: [] },
  ];
  (useTeams as jest.Mock).mockReturnValue({ data: { teams: mockOwnershipTeams } });
});

describe('InvestigationsPage list requests', () => {
  it('makes one list call for every status, fresh five minutes, no refetch on refocus', () => {
    (useFetchAllInvestigations as jest.Mock).mockClear();
    renderPage();
    const calls = (useFetchAllInvestigations as jest.Mock).mock.calls.map(([args]) => args);
    expect(calls.length).toBeGreaterThanOrEqual(1);
    for (const args of calls) {
      expect(args.staleTimeMs).toBe(5 * 60_000);
      expect(args.refetchOnWindowFocus).toBe(false);
      expect(args.sortField).toBe('updated_at');
      expect(args.status).toBeUndefined();
      expect(args.inProgress).toBeUndefined();
      expect(args.enabled).toBeUndefined();
    }
  });

  it('shows In progress, Open and Closed rows by default from the one result', () => {
    mockList(
      [make('busy', {}), make('idle', {}), make('done', { status: 'closed' })].map((row) =>
        row.id === 'busy' ? { ...row, in_progress: true } : row
      )
    );
    renderPage();
    for (const id of ['busy', 'idle', 'done']) {
      expect(screen.getByText(`Investigation ${id}`)).toBeInTheDocument();
    }
  });

  it('narrows to Closed from the same result when the Closed state is selected', () => {
    mockList([make('idle', {}), make('done', { status: 'closed' })]);
    renderPage('/investigations?state=closed');
    expect(screen.getByText('Investigation done')).toBeInTheDocument();
    expect(screen.queryByText('Investigation idle')).not.toBeInTheDocument();
  });
});

describe('InvestigationsPage teams and services', () => {
  it('has the columns Name, State, Severity, Responsible and Impacted teams, Causal and Impacted services, Last updated', () => {
    renderPage();

    const headers = within(screen.getByTestId('nightshiftInvestigationsPageTable'))
      .getAllByRole('columnheader')
      .map((header) => header.textContent);
    expect(headers).toEqual(
      expect.arrayContaining([
        'Name',
        'State',
        'Severity',
        'Responsible teams',
        'Impacted teams',
        'Causal services',
        'Impacted services',
        'Last updated',
      ])
    );
  });

  it('keeps services out of the name cell and in their own column', () => {
    renderPage();

    const row = screen.getByTestId('nightshiftInvestigationsPageRow-a');
    expect(within(row).getAllByTestId('nightshiftServiceLink-cart')).toHaveLength(1);
    expect(
      within(screen.getByTestId('nightshiftInvestigationsPageOpen-a')).queryByTestId(
        'nightshiftServiceLink-cart'
      )
    ).not.toBeInTheDocument();
  });

  it('has no "have no team" banner; the Team filter still offers No team', () => {
    renderPage();

    expect(screen.queryByTestId('nightshiftInvestigationsTeamBanner')).not.toBeInTheDocument();
  });

  it('shows investigations whose team is responsible or affected, never sending team to the list call', () => {
    mockList([
      make('resp', { team: 'checkout' }),
      make('aff', { team: 'search', affected_teams: ['checkout'] }),
      make('other', { team: 'search' }),
      make('nobody', {}),
    ]);
    renderPage('/investigations?team=checkout');

    expect(screen.getByText('Investigation resp')).toBeInTheDocument();
    expect(screen.getByText('Investigation aff')).toBeInTheDocument();
    expect(screen.queryByText('Investigation other')).not.toBeInTheDocument();
    expect(screen.queryByText('Investigation nobody')).not.toBeInTheDocument();
    for (const [args] of (useFetchAllInvestigations as jest.Mock).mock.calls) {
      expect(args.teams).toBeUndefined();
    }
  });

  it('shows investigations whose owner is only suggested, not confirmed', () => {
    mockList([
      make('suggested', {
        routing: 'owner_not_confirmed',
        suggested_owners: ['fulfillment'],
      }),
      make('other', { team: 'checkout' }),
    ]);
    renderPage('/investigations?team=fulfillment');

    expect(screen.getByText('Investigation suggested')).toBeInTheDocument();
    expect(screen.queryByText('Investigation other')).not.toBeInTheDocument();
  });

  it('finds an investigation whose team is spelled by name, from the ownership slug', () => {
    mockList([make('named', { team: 'Checkout', teams: ['Checkout'] }), make('other', {})]);
    renderPage('/investigations?team=checkout');
    expect(screen.getByText('Investigation named')).toBeInTheDocument();
    expect(screen.queryByText('Investigation other')).not.toBeInTheDocument();
  });

  it('reads an old affected link as part of Team, and "none" means neither role', () => {
    mockList([
      make('aff', { team: 'search', affected_teams: ['checkout'] }),
      make('other', { team: 'search' }),
      make('nobody', {}),
    ]);
    renderPage('/investigations?affected=checkout');
    expect(screen.getByText('Investigation aff')).toBeInTheDocument();
    expect(screen.queryByText('Investigation other')).not.toBeInTheDocument();

    cleanup();
    renderPage('/investigations?team=none');
    expect(screen.getByText('Investigation nobody')).toBeInTheDocument();
    expect(screen.queryByText('Investigation aff')).not.toBeInTheDocument();
  });

  it('sets the team of every selected investigation from the bulk bar', async () => {
    renderPage();

    fireEvent.click(
      within(screen.getByTestId('nightshiftInvestigationsPageRow-c')).getByRole('checkbox')
    );
    fireEvent.click(
      within(screen.getByTestId('nightshiftInvestigationsPageRow-d')).getByRole('checkbox')
    );
    expect(screen.getByTestId('nightshiftInvestigationsBulkBar')).toHaveTextContent('2 selected');

    fireEvent.click(screen.getByTestId('nightshiftInvestigationsBulkSetTeamButton'));
    fireEvent.click(screen.getByTestId('nightshiftInvestigationsBulkSetTeamOption-logistics'));

    await waitFor(() => expect(mockSetTeam).toHaveBeenCalledTimes(2));
    expect(mockSetTeam).toHaveBeenCalledWith('c', 'logistics');
    expect(mockSetTeam).toHaveBeenCalledWith('d', 'logistics');
    await waitFor(() =>
      expect(screen.queryByTestId('nightshiftInvestigationsBulkBar')).not.toBeInTheDocument()
    );
  });
});

describe('InvestigationsPage chart controls', () => {
  it('has a refresh button on the time picker', () => {
    renderPage();
    expect(screen.getByTestId('mockRefreshButton')).toBeInTheDocument();
  });

  it('groups the chart by severity, and switching to service is kept in the URL', () => {
    renderPage();
    expect(screen.getByTestId('mockGroupBy')).toHaveAttribute('data-group-by', 'severity');

    fireEvent.click(screen.getByTestId('mockGroupBy'));

    expect(screen.getByTestId('probe')).toHaveTextContent('groupBy=service');
    expect(screen.getByTestId('mockGroupBy')).toHaveAttribute('data-group-by', 'service');
  });
});
