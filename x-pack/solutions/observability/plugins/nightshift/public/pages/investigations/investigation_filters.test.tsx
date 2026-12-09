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
import {
  InvestigationServiceFilter,
  InvestigationTeamFilter,
  matchesTeamFilter,
} from './investigation_filters';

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
        // An investigation that spells the team by its name still counts under the slug.
        { team: 'Payments', count: 1 },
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
        // No investigation has it, and it is still listed (with a count of 0).
        { name: 'idle', status: 'accepted' },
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

const mockConfirm = jest.fn();
const mockOpen = jest.fn();
jest.mock('../ownership/use_confirm_ownership_record', () => ({
  useConfirmOwnershipRecord: () => ({ confirm: mockConfirm, canManage: true }),
}));
jest.mock('../ownership/use_open_object_in_place', () => ({
  useOpenObjectInPlace: () => mockOpen,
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
  it('reads Team: Any and splits teams into Active, Discovered and Other', () => {
    wrap(<InvestigationTeamFilter selected={[]} onChange={jest.fn()} testSubject="team" />);
    expect(screen.getByTestId('team')).toHaveTextContent('Team: Any');
    fireEvent.click(screen.getByTestId('team'));

    expect(rows('teamPanel')).toEqual([
      'No team3',
      'Active',
      'Payments5',
      'Discovered',
      'Search2Confirm',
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

describe('matchesTeamFilter', () => {
  const meta = (metadata: Record<string, unknown>) =>
    ({ status: 'open', ...metadata }) as Parameters<typeof matchesTeamFilter>[0];

  it('matches everything when no team is picked', () => {
    expect(matchesTeamFilter(meta({}), undefined)).toBe(true);
    expect(matchesTeamFilter(meta({ team: 'a' }), [])).toBe(true);
  });

  it('matches a team that is responsible or affected, whatever the role', () => {
    expect(matchesTeamFilter(meta({ team: 'a' }), ['a'])).toBe(true);
    expect(matchesTeamFilter(meta({ team: 'a', teams: ['a', 'b'] }), ['b'])).toBe(true);
    expect(matchesTeamFilter(meta({ team: 'a', affected_teams: ['b'] }), ['b'])).toBe(true);
    expect(matchesTeamFilter(meta({ team: 'a', affected_teams: ['b'] }), ['c'])).toBe(false);
    expect(matchesTeamFilter(meta({ team: 'a' }), ['c', 'a'])).toBe(true);
  });

  it('matches by slug or normalised name through the ownership records', () => {
    const records = [{ slug: 'control-plane-serverless', name: 'Control Plane Serverless' }];
    // The investigation spells the team as a name; the filter holds the record's slug.
    expect(
      matchesTeamFilter(
        meta({ team: 'Control Plane Serverless' }),
        ['control-plane-serverless'],
        records
      )
    ).toBe(true);
    expect(
      matchesTeamFilter(
        meta({ affected_teams: ['control_plane serverless'] }),
        ['control-plane-serverless'],
        records
      )
    ).toBe(true);
    expect(
      matchesTeamFilter(
        meta({ team: 'control-plane-serverless' }),
        ['Control Plane Serverless'],
        records
      )
    ).toBe(true);
    expect(matchesTeamFilter(meta({ team: 'other' }), ['control-plane-serverless'], records)).toBe(
      false
    );
  });

  it('ignores a team a person removed', () => {
    expect(
      matchesTeamFilter(meta({ team: 'a', teams: ['a', 'b'], removed_teams: ['b'] }), ['b'])
    ).toBe(false);
  });

  it('matches "no team" only when there is neither a responsible nor an affected team', () => {
    expect(matchesTeamFilter(meta({}), ['none'])).toBe(true);
    expect(matchesTeamFilter(meta({ affected_teams: ['b'] }), ['none'])).toBe(false);
    expect(matchesTeamFilter(meta({ team: 'a' }), ['none'])).toBe(false);
  });
});

describe('Confirm and View in the filters', () => {
  beforeEach(() => jest.clearAllMocks());

  it('confirms a suggested team from the Team filter without picking it', () => {
    const onChange = jest.fn();
    wrap(<InvestigationTeamFilter selected={[]} onChange={onChange} testSubject="team" />);
    fireEvent.click(screen.getByTestId('team'));

    expect(screen.queryByTestId('teamConfirm-payments')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('teamConfirm-search'));

    expect(mockConfirm).toHaveBeenCalledWith('team', 'search', 'Search');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('views a team and a service in their flyouts without picking them', () => {
    const onChange = jest.fn();
    wrap(<InvestigationTeamFilter selected={[]} onChange={onChange} testSubject="team" />);
    fireEvent.click(screen.getByTestId('team'));
    fireEvent.click(screen.getByTestId('teamView-payments'));
    expect(mockOpen).toHaveBeenCalledWith({ kind: 'team', id: 'payments' });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('confirms a suggested service from the Service filter', () => {
    wrap(<InvestigationServiceFilter selected={[]} onChange={jest.fn()} testSubject="svc" />);
    fireEvent.click(screen.getByTestId('svc'));

    fireEvent.click(screen.getByTestId('svcConfirm-indexer'));
    expect(mockConfirm).toHaveBeenCalledWith('service', 'indexer', 'indexer');
    fireEvent.click(screen.getByTestId('svcView-checkout'));
    expect(mockOpen).toHaveBeenCalledWith({ kind: 'service', id: 'checkout' });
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
      'idle0',
      'Discovered',
      'indexer2Confirm',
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
