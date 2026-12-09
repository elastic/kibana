/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { InvestigationServiceFilter, InvestigationTeamFilter } from './investigation_filters';

const mockTeamArgs = jest.fn();
const mockServiceArgs = jest.fn();
jest.mock('../../data/investigations/use_fetch_investigation_teams', () => ({
  useFetchInvestigationTeams: (args: unknown) => (
    mockTeamArgs(args),
    {
      counts: [
        { team: 'payments', count: 4 },
        { team: 'search', count: 2 },
        { team: 'ghost', count: 1 },
      ],
      none: 3,
      isLoading: false,
    }
  ),
}));
jest.mock('../../data/investigations/use_fetch_investigation_services', () => ({
  useFetchInvestigationServices: (args: unknown) => (
    mockServiceArgs(args),
    {
      services: [
        { service: 'checkout', count: 5 },
        { service: 'indexer', count: 2 },
        { service: 'seen', count: 1 },
        { service: 'orphan', count: 1 },
      ],
      isLoading: false,
    }
  ),
}));
jest.mock('../../data/ownership/use_ownership_api', () => ({
  useOwnershipTeams: () => ({
    data: {
      teams: [
        { slug: 'payments', name: 'Payments', status: 'accepted', services: [] },
        { slug: 'search', name: 'Search', status: 'suggested', services: [] },
        { slug: 'gone', name: 'Gone', status: 'dismissed', services: [] },
      ],
    },
  }),
  useOwnershipServices: () => ({
    data: {
      services: [
        { name: 'checkout', status: 'accepted' },
        { name: 'indexer', status: 'suggested' },
        {
          name: 'seen',
          status: 'suggested',
          seen_in_data: { last_seen: '2026-01-01', signals: [] },
        },
      ],
    },
  }),
}));

const wrap = (ui: React.ReactElement) =>
  render(
    <EuiProvider>
      <I18nProvider>{ui}</I18nProvider>
    </EuiProvider>
  );

const rows = (panel: string) =>
  Array.from(screen.getByTestId(panel).querySelectorAll('li')).map((row) =>
    (row.textContent ?? '').replace(/\s+/g, ' ').trim()
  );

describe('InvestigationTeamFilter', () => {
  it('reads Team: Any and splits teams into Active, Suggested and Other', () => {
    wrap(<InvestigationTeamFilter selected={[]} onChange={jest.fn()} testSubject="team" />);
    expect(screen.getByTestId('team')).toHaveTextContent('Team: Any');
    fireEvent.click(screen.getByTestId('team'));

    expect(rows('teamPanel')).toEqual([
      'No team3',
      'Active',
      'Payments4',
      'Suggested',
      'Search2',
      'Other',
      'ghost1',
    ]);
    expect(screen.getByTestId('teamGroup-active')).toBeInTheDocument();
    expect(screen.getByTestId('teamGroup-suggested')).toBeInTheDocument();
  });

  it('is multi-select and reports the picked slugs', () => {
    const onChange = jest.fn();
    wrap(
      <InvestigationTeamFilter selected={['payments']} onChange={onChange} testSubject="team" />
    );
    expect(screen.getByTestId('team')).toHaveTextContent('Team: Payments');
    fireEvent.click(screen.getByTestId('team'));
    fireEvent.click(screen.getByTestId('teamOption-search'));
    expect(onChange).toHaveBeenLastCalledWith(expect.arrayContaining(['payments', 'search']));
  });
});

describe('InvestigationServiceFilter', () => {
  it('splits services into Active (confirmed and known), Suggested and Other', () => {
    wrap(<InvestigationServiceFilter selected={[]} onChange={jest.fn()} testSubject="svc" />);
    expect(screen.getByTestId('svc')).toHaveTextContent('Service: Any');
    fireEvent.click(screen.getByTestId('svc'));

    expect(rows('svcPanel')).toEqual([
      'Active',
      'checkout5',
      'seen1',
      'Suggested',
      'indexer2',
      'Other',
      'orphan1',
    ]);
  });
});

describe('lazy filter options', () => {
  beforeEach(() => {
    mockTeamArgs.mockClear();
    mockServiceArgs.mockClear();
  });

  it('fetches nothing until a dropdown is opened, unless something is already picked', () => {
    wrap(<InvestigationTeamFilter selected={[]} onChange={jest.fn()} testSubject="lazyTeam" />);
    expect(mockTeamArgs).toHaveBeenLastCalledWith({ enabled: false });
    fireEvent.click(screen.getByTestId('lazyTeam'));
    expect(mockTeamArgs).toHaveBeenLastCalledWith({ enabled: true });
    wrap(<InvestigationServiceFilter selected={[]} onChange={jest.fn()} testSubject="lazySvc" />);
    expect(mockServiceArgs).toHaveBeenLastCalledWith({ enabled: false });
    fireEvent.click(screen.getByTestId('lazySvc'));
    expect(mockServiceArgs).toHaveBeenLastCalledWith({ enabled: true });
  });

  it('fetches at once to name a team that is already picked', () => {
    wrap(
      <InvestigationTeamFilter selected={['payments']} onChange={jest.fn()} testSubject="named" />
    );
    expect(mockTeamArgs).toHaveBeenLastCalledWith({ enabled: true });
  });
});
