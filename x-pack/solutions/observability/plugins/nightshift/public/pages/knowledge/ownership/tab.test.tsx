/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { useFetchInvestigationServices } from '../../../data/investigations/use_fetch_investigation_services';
import { useOwnershipActions, useTeams } from '../../../data/ownership/use_ownership';
import { OwnershipTab } from './tab';

jest.mock('../../../data/investigations/use_fetch_investigation_services');
jest.mock('../../../data/ownership/use_ownership');
jest.mock('../../../components/ui/team_link', () => ({
  TeamLink: ({ name, slug }: { name?: string; slug: string }) => <span>{name ?? slug}</span>,
}));
jest.mock('../../../components/ui/service_link', () => ({
  ServiceLink: ({ service }: { service: string }) => <span>{service}</span>,
}));
jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: { application: { capabilities: { nightshift: { manage: true, show: true } } } },
  }),
}));
jest.mock('@kbn/nightshift-shared', () => ({
  getNightshiftCapabilities: () => ({ canManage: true }),
}));

const teams = [
  {
    slug: 'opex',
    name: 'Opex',
    status: 'confirmed',
    aliases: [],
    history: [],
    services: [
      { name: 'autoops', status: 'confirmed' },
      { name: 'analyzer', status: 'suggested', source: 'PagerDuty' },
    ],
  },
  {
    slug: 'platform',
    name: 'Platform',
    status: 'confirmed',
    aliases: [],
    history: [],
    services: [],
  },
];

const setServiceOwner = { mutateAsync: jest.fn().mockResolvedValue({}) };
const confirmService = { mutate: jest.fn(), mutateAsync: jest.fn().mockResolvedValue({}) };

beforeEach(() => {
  jest.clearAllMocks();
  (useTeams as jest.Mock).mockReturnValue({ data: { teams } });
  (useFetchInvestigationServices as jest.Mock).mockReturnValue({
    services: [
      { service: 'shipping', count: 18 },
      { service: 'autoops', count: 2 },
    ],
  });
  (useOwnershipActions as jest.Mock).mockReturnValue({ setServiceOwner, confirmService });
});

const renderTab = () =>
  render(
    <EuiProvider>
      <I18nProvider>
        <OwnershipTab />
      </I18nProvider>
    </EuiProvider>
  );

describe('OwnershipTab', () => {
  it('lists services from the records and from investigations, with counts per state', () => {
    renderTab();

    expect(screen.getByText('shipping')).toBeInTheDocument();
    expect(screen.getByText('autoops')).toBeInTheDocument();
    expect(screen.getByText('analyzer')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftOwnershipFilter-no_owner')).toHaveTextContent(
      'No owner 1'
    );
    expect(screen.getByTestId('nightshiftOwnershipFilter-suggested')).toHaveTextContent(
      'Suggested 1'
    );
  });

  it('narrows to services with no owner', () => {
    renderTab();

    fireEvent.click(screen.getByTestId('nightshiftOwnershipFilter-no_owner'));

    expect(screen.getByText('shipping')).toBeInTheDocument();
    expect(screen.queryByText('autoops')).not.toBeInTheDocument();
  });

  it('sets the owner of a service', async () => {
    renderTab();

    fireEvent.click(screen.getByTestId('nightshiftOwnershipSetOwner-shipping'));
    // The team picker is an EUI popover list, not the browser's own select menu.
    fireEvent.click(screen.getByTestId('nightshiftOwnershipSetOwnerSelect'));
    fireEvent.click(screen.getByTestId('nightshiftOwnershipSetOwnerSelectOption-platform'));
    fireEvent.click(screen.getByTestId('nightshiftOwnershipSetOwnerApply'));

    await waitFor(() =>
      expect(setServiceOwner.mutateAsync).toHaveBeenCalledWith({
        service: 'shipping',
        team: 'platform',
      })
    );
  });

  it('accepts the clear suggestions in one go', async () => {
    renderTab();

    fireEvent.click(screen.getByTestId('nightshiftOwnershipAcceptAll'));

    await waitFor(() =>
      expect(confirmService.mutateAsync).toHaveBeenCalledWith({ team: 'opex', service: 'analyzer' })
    );
  });
});
