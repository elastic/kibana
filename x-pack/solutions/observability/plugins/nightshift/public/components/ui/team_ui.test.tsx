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
import { TeamCell } from './team_cell';
import { TeamFilter } from './team_filter';
import { ServiceLink } from './service_link';
import { TeamLink } from './team_link';
import { useFetchInvestigationTeams } from '../../data/investigations/use_fetch_investigation_teams';
import { useTeams } from '../../data/ownership/use_ownership';

jest.mock('../../data/investigations/use_fetch_investigation_teams');
jest.mock('../../data/ownership/use_ownership');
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
  (useTeams as jest.Mock).mockReturnValue({
    data: {
      teams: [
        { slug: 'opex-team', name: 'Opex Team' },
        { slug: 'platform', name: 'Platform' },
      ],
    },
  });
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
  it('lists No team first, then team names with their counts, busiest first', () => {
    wrap(<TeamFilter selected={[]} onChange={jest.fn()} testSubject="teams" />);
    fireEvent.click(screen.getByTestId('teams'));

    const labels = screen.getAllByRole('option').map((option) => option.textContent);
    expect(labels[0]).toMatch(/^No team.*7$/);
    expect(labels[1]).toMatch(/Platform.*5$/);
    expect(labels[2]).toMatch(/Opex Team.*2$/);
  });

  it('lists Confirmed teams, then a Suggested heading with suggested teams, each with its badge', () => {
    (useTeams as jest.Mock).mockReturnValue({
      data: {
        teams: [
          { slug: 'opex-team', name: 'Opex Team', status: 'confirmed' },
          { slug: 'platform', name: 'Platform', status: 'confirmed' },
          { slug: 'maybe', name: 'Maybe Team', status: 'suggested' },
        ],
      },
    });
    wrap(<TeamFilter selected={[]} onChange={jest.fn()} testSubject="teams" />);
    fireEvent.click(screen.getByTestId('teams'));

    const text = screen.getByTestId('teamsPanel').textContent ?? '';
    expect(text.indexOf('Confirmed')).toBeLessThan(text.indexOf('Platform'));
    expect(text.indexOf('Opex Team')).toBeLessThan(text.indexOf('Suggested'));
    expect(text.indexOf('Suggested')).toBeLessThan(text.indexOf('Maybe Team'));
    expect(screen.getByTestId('teamsOption-platform')).toHaveTextContent('Confirmed');
    expect(screen.getByTestId('teamsOption-maybe')).toHaveTextContent(/Suggested.*Maybe Team.*0$/);
  });

  it('has no Suggested heading when no team is only suggested', () => {
    wrap(<TeamFilter selected={[]} onChange={jest.fn()} testSubject="teams" />);
    fireEvent.click(screen.getByTestId('teams'));

    expect(screen.getByTestId('teamsPanel').textContent).not.toContain('Suggested');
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
  it('shows a sure team as its name', () => {
    wrap(<TeamCell metadata={{ team: 'opex-team', team_status: 'confirmed' }} />);

    expect(screen.getByText('Opex Team')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftTeamCellSuggested')).not.toBeInTheDocument();
  });

  it('accepts a suggested team with a click', () => {
    const onAccept = jest.fn();
    wrap(
      <TeamCell metadata={{ team: 'platform', team_status: 'suggested' }} onAccept={onAccept} />
    );

    fireEvent.click(screen.getByTestId('nightshiftTeamCellSuggested'));

    expect(onAccept).toHaveBeenCalledWith('platform');
  });

  it('shows every team, accepted ones as links and suggested ones dashed', () => {
    (useTeams as jest.Mock).mockReturnValue({
      data: {
        teams: [
          { slug: 'opex-team', name: 'Opex Team', status: 'confirmed' },
          { slug: 'platform', name: 'Platform', status: 'suggested' },
        ],
      },
    });
    wrap(
      <TeamCell
        metadata={{
          team: 'opex-team',
          teams: ['opex-team'],
          team_status: 'confirmed',
          team_suggestions: ['platform'],
        }}
      />
    );

    expect(screen.getByTestId('nightshiftTeamLink-opex-team')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftTeamCellSuggested')).toHaveTextContent('Platform');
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
