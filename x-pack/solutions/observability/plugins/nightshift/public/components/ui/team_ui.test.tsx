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
import { TeamCell } from './team_cell';
import { TeamFilter } from './team_filter';
import { ServiceLink } from './service_link';
import { TeamLink } from './team_link';
import { useFetchInvestigationTeams } from '../../data/investigations/use_fetch_investigation_teams';
import { useTeams } from '../../data/ownership/use_ownership';
import { useOwnershipTeams } from '../../data/ownership/use_ownership_api';

// The option actions have their own tests; they need the ownership API these tests replace.
jest.mock('../../pages/ownership/option_actions', () => ({ OptionActions: () => null }));
jest.mock('../../data/investigations/use_fetch_investigation_teams');
jest.mock('../../data/ownership/use_ownership');
jest.mock('../../data/ownership/use_ownership_api');
jest.mock('../../data/investigations/use_fetch_investigation_services', () => ({
  useFetchInvestigationServices: () => ({ services: [], isLoading: false }),
}));
const mockNavigateToUrl = jest.fn();
jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: {
        navigateToUrl: (url: string) => mockNavigateToUrl(url),
        getUrlForApp: (_app: string, { path }: { path: string }) => `/app/nightshift${path}`,
      },
    },
  }),
}));

const wrap = (ui: React.ReactElement) =>
  render(
    <EuiProvider>
      <I18nProvider>{ui}</I18nProvider>
    </EuiProvider>
  );

beforeEach(() => {
  const teams = {
    data: {
      teams: [
        { slug: 'opex-team', name: 'Opex Team', status: 'accepted' },
        { slug: 'platform', name: 'Platform', status: 'accepted' },
      ],
    },
  };
  (useTeams as jest.Mock).mockReturnValue(teams);
  (useOwnershipTeams as jest.Mock).mockReturnValue(teams);
  (useFetchInvestigationTeams as jest.Mock).mockReturnValue({
    counts: [
      { team: 'platform', count: 5 },
      { team: 'opex-team', count: 2 },
    ],
    none: 7,
    isLoading: false,
  });
});

describe('TeamFilter', () => {
  it('lists No team first, then every ownership team with counts, busiest first', () => {
    wrap(<TeamFilter selected={[]} onChange={jest.fn()} testSubject="teams" />);
    fireEvent.click(screen.getByTestId('teams'));

    const labels = screen.getAllByRole('option').map((option) => option.textContent);
    expect(labels[0]).toMatch(/^No team.*7$/);
    expect(labels[1]).toMatch(/Platform.*5$/);
    expect(labels[2]).toMatch(/Opex Team.*2$/);
  });

  it('lists every ownership team, including those with no investigations yet', () => {
    (useOwnershipTeams as jest.Mock).mockReturnValue({
      data: {
        teams: [
          { slug: 'opex-team', name: 'Opex Team', status: 'accepted' },
          { slug: 'platform', name: 'Platform', status: 'accepted' },
          { slug: 'maybe', name: 'Maybe Team', status: 'suggested' },
          { slug: 'idle', name: 'Idle Team', status: 'accepted' },
        ],
      },
    });
    (useFetchInvestigationTeams as jest.Mock).mockReturnValue({
      counts: [
        { team: 'platform', count: 5 },
        { team: 'maybe', count: 1 },
      ],
      none: 0,
      isLoading: false,
    });
    wrap(<TeamFilter selected={[]} onChange={jest.fn()} testSubject="teams" />);
    fireEvent.click(screen.getByTestId('teams'));

    expect(screen.queryByTestId('teamsGroup-active')).not.toBeInTheDocument();
    expect(screen.getByTestId('teamsOption-idle')).toHaveTextContent('0');
    expect(
      within(screen.getByTestId('teamsOption-platform')).getByTestId('teamsMark-platform')
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('teamsOption-maybe')).getByTestId('teamsMark-maybe')
    ).toBeInTheDocument();
  });

  it('selects several teams by slug, and No team as none', () => {
    const onChange = jest.fn();
    wrap(<TeamFilter selected={['platform']} onChange={onChange} testSubject="teams" />);
    fireEvent.click(screen.getByTestId('teams'));

    fireEvent.click(screen.getByTestId('teamsOption-opex-team'));
    expect(onChange.mock.calls[0][0].sort()).toEqual(['opex-team', 'platform']);

    fireEvent.click(screen.getByTestId('teamsOption-none'));
    expect(onChange.mock.calls[1][0].sort()).toEqual(['none', 'platform']);
  });
});

describe('TeamCell', () => {
  it('shows a team as its name link', () => {
    wrap(<TeamCell metadata={{ team: 'opex-team' }} />);

    expect(screen.getByText('Opex Team')).toBeInTheDocument();
  });

  it('shows responsible teams as badges, and +N when there are more than two', async () => {
    wrap(
      <TeamCell
        metadata={{
          team: 'opex-team',
          teams: ['opex-team', 'platform', 'streams'],
        }}
      />
    );

    expect(screen.getByTestId('nightshiftTeamLink-opex-team')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftTeamCellMore')).toHaveTextContent('+1');
    fireEvent.mouseOver(screen.getByTestId('nightshiftTeamCellMore'));
    expect(await screen.findByTestId('nightshiftTeamCellAll')).toHaveTextContent('streams');
  });

  it('shows nothing without a team', () => {
    const { container } = wrap(<TeamCell metadata={{}} />);

    expect(container).toBeEmptyDOMElement();
  });
});

describe('TeamLink', () => {
  it('links to the team page', () => {
    wrap(<TeamLink slug="opex-team" name="Opex Team" />);

    expect(screen.getByTestId('nightshiftTeamLink-opex-team')).toHaveAttribute(
      'href',
      '/app/nightshift/teams?team=opex-team'
    );
  });

  it('opens the team page inside the app without reloading the page', () => {
    mockNavigateToUrl.mockClear();
    wrap(<TeamLink slug="opex-team" name="Opex Team" />);

    fireEvent.click(screen.getByTestId('nightshiftTeamLink-opex-team'));

    expect(mockNavigateToUrl).toHaveBeenCalledWith('/app/nightshift/teams?team=opex-team');
  });

  it('leaves a new-tab click to the browser', () => {
    mockNavigateToUrl.mockClear();
    wrap(<TeamLink slug="opex-team" name="Opex Team" />);

    fireEvent.click(screen.getByTestId('nightshiftTeamLink-opex-team'), { metaKey: true });

    expect(mockNavigateToUrl).not.toHaveBeenCalled();
  });
});

describe('ServiceLink', () => {
  it('links to the service flyout over the Services list', () => {
    wrap(<ServiceLink service="ingress-proxy" />);

    expect(screen.getByTestId('nightshiftServiceLink-ingress-proxy')).toHaveAttribute(
      'href',
      '/app/nightshift/services?service=ingress-proxy'
    );
  });
});
