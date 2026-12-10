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
import { ServicesCell } from './service_link';
import { useOwnershipTeams } from '../../data/ownership/use_ownership_api';

jest.mock('../../data/ownership/use_ownership_api');
jest.mock('../../data/investigations/use_fetch_investigation_services', () => ({
  useFetchInvestigationServices: () => ({ services: [], isLoading: false }),
}));
jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: {
        navigateToUrl: jest.fn(),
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

const LONG = 'Obs - Streams - Managed Inputs';

beforeEach(() => {
  (useOwnershipTeams as jest.Mock).mockReturnValue({
    data: {
      teams: [
        { slug: 'streams', name: LONG, status: 'confirmed' },
        { slug: 'cloud', name: 'Cloud', status: 'confirmed' },
        { slug: 'platform', name: 'Platform', status: 'suggested' },
      ],
    },
  });
});

describe('TeamCell on one line', () => {
  it('truncates a long team name with an ellipsis and keeps the full name as a title', () => {
    wrap(<TeamCell metadata={{ team: 'streams' }} />);

    const first = screen.getByTestId('nightshiftTeamCellFirst');
    expect(first).toHaveAttribute('title', LONG);
    expect(first).toHaveStyle({
      overflow: 'hidden',
      whiteSpace: 'nowrap',
      textOverflow: 'ellipsis',
    });
    expect(screen.queryByTestId('nightshiftTeamCellMore')).not.toBeInTheDocument();
  });

  it('does not wrap or overflow its cell', () => {
    wrap(<TeamCell metadata={{ team: 'streams' }} />);

    const cell = screen.getByTestId('nightshiftTeamCell');
    expect(cell).toHaveStyle({ flexWrap: 'nowrap', overflow: 'hidden', minWidth: '0' });
  });

  it('shows two team badges, with +N for the rest listed in a tooltip', async () => {
    wrap(<TeamCell metadata={{ team: 'streams', teams: ['streams', 'cloud', 'platform'] }} />);

    expect(screen.getByTestId('nightshiftTeamCellChip')).toHaveTextContent(LONG);
    expect(screen.getByTestId('nightshiftTeamCellChip-cloud')).toHaveTextContent('Cloud');
    const more = screen.getByTestId('nightshiftTeamCellMore');
    expect(more).toHaveTextContent('+1');
    fireEvent.mouseOver(more);

    const list = await screen.findByTestId('nightshiftTeamCellAll');
    expect(list).toHaveTextContent(LONG);
    expect(list).toHaveTextContent('Cloud');
    expect(list).toHaveTextContent('Platform');
    expect(list).not.toHaveTextContent(/confirmed|suggested/);
  });

  it('shows responsible and impacted as badges together', () => {
    wrap(
      <TeamCell
        metadata={{ team: 'cloud', teams: ['cloud'], affected_teams: ['platform'] }}
      />
    );

    expect(screen.getByTestId('nightshiftTeamCellChip')).toHaveTextContent('Cloud');
    expect(screen.getByTestId('nightshiftTeamCellChip-platform')).toHaveTextContent('Platform');
    expect(screen.queryByTestId('nightshiftTeamCellMore')).not.toBeInTheDocument();
  });

  it('shows a plain name link with no suggested styling or accept click', () => {
    wrap(<TeamCell metadata={{ team: 'platform' }} />);

    expect(screen.getByRole('link', { name: 'Platform' })).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftTeamCellSuggested')).not.toBeInTheDocument();
  });

  it('shows the responsible team as a solid chip', () => {
    wrap(<TeamCell metadata={{ team: 'cloud', teams: ['cloud'], routing: 'routed' }} />);

    expect(screen.getByTestId('nightshiftTeamCellChip')).toHaveTextContent('Cloud');
  });

  it('shows a dashed "Name?" when the owner of the alerted service is not confirmed', () => {
    wrap(
      <TeamCell metadata={{ routing: 'owner_not_confirmed', suggested_owners: ['platform'] }} />
    );

    expect(screen.getByTestId('nightshiftTeamCellSuggested')).toHaveTextContent('Platform?');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('shows nothing for an unrouted investigation with no suggested owner', () => {
    const { container } = wrap(<TeamCell metadata={{ routing: 'no_owner' }} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('skips a removed team', () => {
    const { container } = wrap(
      <TeamCell metadata={{ team: 'platform', removed_teams: ['platform'] }} />
    );

    expect(container).toBeEmptyDOMElement();
  });
});

describe('ServicesCell on one line', () => {
  const services = ['agentless', 'cloudbeat', 'kibana', 'fleet', 'apm'];

  it('shows one link with an ellipsis and keeps the full list as a title', () => {
    wrap(<ServicesCell services={services} />);

    const list = screen.getByTestId('nightshiftServicesCellList');
    expect(list).toHaveAttribute('title', services.join(', '));
    expect(list).toHaveStyle({
      overflow: 'hidden',
      whiteSpace: 'nowrap',
      textOverflow: 'ellipsis',
    });
    expect(screen.getByTestId('nightshiftInvestigationsPageServices')).toHaveStyle({
      flexWrap: 'nowrap',
      overflow: 'hidden',
    });
    // One service is a link; the others are behind the +N.
    expect(screen.getByTestId('nightshiftServiceLink-agentless')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftServiceLink-cloudbeat')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftServiceLink-fleet')).not.toBeInTheDocument();
  });

  it('shows +N and lists the rest in its tooltip', async () => {
    wrap(<ServicesCell services={services} />);

    const more = screen.getByTestId('nightshiftServicesCellMore');
    expect(more).toHaveTextContent('+4');
    fireEvent.mouseOver(more);

    const rest = await screen.findByTestId('nightshiftServicesCellRest');
    expect(rest).toHaveTextContent('cloudbeat');
    expect(rest).toHaveTextContent('fleet');
    expect(rest).toHaveTextContent('apm');
  });

  it('has no +N for a single service', () => {
    wrap(<ServicesCell services={['agentless']} />);

    expect(screen.queryByTestId('nightshiftServicesCellMore')).not.toBeInTheDocument();
  });
});
