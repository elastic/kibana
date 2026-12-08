/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { I18nProvider } from '@kbn/i18n-react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { InvestigationsPage } from './investigations_page';
import { useFetchInvestigations } from '../../data/investigations/use_fetch_investigations';
import { useTeams } from '../../data/ownership/use_ownership';

jest.mock('../../data/investigations/use_fetch_investigations');
jest.mock('../../data/ownership/use_ownership');
jest.mock('../../data/ownership/use_ownership_api', () => ({
  useOwnershipServices: () => ({ data: { services: [] } }),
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
  useActivityView: () => ['bar', jest.fn()],
  InvestigationsActivity: () => null,
}));
jest.mock('../../components/ui/time_range_picker', () => ({
  NightshiftTimeRangePicker: () => null,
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
  make('a', { team: 'checkout', team_status: 'confirmed', services: ['cart', 'shipping'] }),
  make('b', { team: 'checkout', team_status: 'suggested', services: ['cart'] }),
  make('c', { team_suggestions: ['logistics'] }),
  make('d', {}),
];

const LocationProbe = () => <span data-test-subj="probe">{useLocation().search}</span>;

const renderPage = () =>
  render(
    <EuiProvider>
      <I18nProvider>
        <MemoryRouter>
          <InvestigationsPage />
          <LocationProbe />
        </MemoryRouter>
      </I18nProvider>
    </EuiProvider>
  );

beforeEach(() => {
  mockSetTeam.mockClear();
  (useFetchInvestigations as jest.Mock).mockImplementation(
    ({ inProgress, status }: { inProgress: boolean; status: string }) => ({
      investigations: !inProgress && status === 'open' ? investigations : [],
    })
  );
  (useTeams as jest.Mock).mockReturnValue({
    data: {
      teams: [
        { slug: 'checkout', name: 'Checkout', status: 'confirmed', services: [] },
        { slug: 'logistics', name: 'Logistics', status: 'confirmed', services: [] },
      ],
    },
  });
});

describe('InvestigationsPage teams and services', () => {
  it('has the columns Name, State, Severity, Teams, Services, Last updated', () => {
    renderPage();

    const headers = within(screen.getByTestId('nightshiftInvestigationsPageTable'))
      .getAllByRole('columnheader')
      .map((header) => header.textContent);
    expect(headers).toEqual(
      expect.arrayContaining(['Name', 'State', 'Severity', 'Teams', 'Services', 'Last updated'])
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

  it('counts investigations without an accepted team, and those with a suggested one', () => {
    renderPage();

    expect(screen.getByTestId('nightshiftInvestigationsTeamBanner')).toHaveTextContent(
      '3 have no accepted team · 2 have a suggested one'
    );
  });

  it('opens the first investigation without an accepted team from Review', () => {
    renderPage();

    fireEvent.click(screen.getByTestId('nightshiftInvestigationsTeamBannerReview'));

    expect(screen.getByTestId('probe')).toHaveTextContent('b');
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
