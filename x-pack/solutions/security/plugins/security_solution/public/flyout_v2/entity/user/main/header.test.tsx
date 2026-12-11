/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ManagedUserDatasetKey } from '../../../../../common/search_strategy/security_solution/users/managed_details';
import { render } from '@testing-library/react';
import React from 'react';
import { TestProviders } from '../../../../common/mock';
import { Header } from './header';
import { managedUserDetails, mockManagedUserData } from '../mocks';
import { RiskSeverity } from '../../../../../common/search_strategy';

const defaultLastSeen = {
  date: '2023-02-23T20:03:17.489Z',
  isLoading: false,
};

const mockProps = {
  userName: 'test',
  managedUser: mockManagedUserData,
  lastSeen: defaultLastSeen,
};

jest.mock('../../../../common/components/visualization_actions/visualization_embeddable');

jest.mock('../../../shared/components/flyout_header_actions', () => ({
  FlyoutHeaderActions: ({ children }: { children?: React.ReactNode }) => (
    <div data-test-subj="mockFlyoutHeaderActions">{children}</div>
  ),
}));

describe('Header', () => {
  it('renders', () => {
    const { getByTestId } = render(
      <TestProviders>
        <Header {...mockProps} />
      </TestProviders>
    );

    expect(getByTestId('user-panel-header')).toBeInTheDocument();
    expect(getByTestId('mockFlyoutHeaderActions')).toBeInTheDocument();
  });

  it('renders observed user date when it is bigger than managed user date', () => {
    const futureDay = '2989-03-07T20:00:00.000Z';
    const { getByTestId } = render(
      <TestProviders>
        <Header {...mockProps} lastSeen={{ date: futureDay, isLoading: false }} />
      </TestProviders>
    );

    expect(getByTestId('user-panel-header-lastSeen').textContent).toContain('Mar 7, 2989');
  });

  it('renders managed user date when it is bigger than observed user date', () => {
    const futureDay = '2989-03-07T20:00:00.000Z';
    const entraManagedUser = managedUserDetails[ManagedUserDatasetKey.ENTRA]!;
    const { getByTestId } = render(
      <TestProviders>
        <Header
          {...mockProps}
          lastSeen={{ date: '2020-01-01T00:00:00.000Z', isLoading: false }}
          managedUser={{
            ...mockManagedUserData,
            data: {
              [ManagedUserDatasetKey.ENTRA]: {
                ...entraManagedUser,
                fields: {
                  ...entraManagedUser.fields,
                  '@timestamp': [futureDay],
                },
              },
            },
          }}
        />
      </TestProviders>
    );

    expect(getByTestId('user-panel-header-lastSeen').textContent).toContain('Mar 7, 2989');
  });

  it('renders observed and managed badges when lastSeen is defined', () => {
    const { getByTestId } = render(
      <TestProviders>
        <Header {...mockProps} />
      </TestProviders>
    );

    expect(getByTestId('user-panel-header-observed-badge')).toBeInTheDocument();
    expect(getByTestId('user-panel-header-managed-badge')).toBeInTheDocument();
  });

  it('does not render observed badge when lastSeen date is undefined', () => {
    const { queryByTestId } = render(
      <TestProviders>
        <Header {...mockProps} lastSeen={{ date: undefined, isLoading: false }} />
      </TestProviders>
    );

    expect(queryByTestId('user-panel-header-observed-badge')).not.toBeInTheDocument();
  });

  it('does not render managed badge when managed data is undefined', () => {
    const { queryByTestId } = render(
      <TestProviders>
        <Header
          {...mockProps}
          managedUser={{
            ...mockManagedUserData,
            data: {},
          }}
        />
      </TestProviders>
    );

    expect(queryByTestId('user-panel-header-managed-badge')).not.toBeInTheDocument();
  });

  it('renders skeleton when loading', () => {
    const { getByTestId, queryByTestId } = render(
      <TestProviders>
        <Header {...mockProps} lastSeen={{ date: undefined, isLoading: true }} />
      </TestProviders>
    );

    expect(getByTestId('user-panel-header-lastSeen-loading')).toBeInTheDocument();
    expect(getByTestId('user-panel-header-observed-badge-loading')).toBeInTheDocument();
    expect(queryByTestId('user-panel-header-observed-badge')).not.toBeInTheDocument();
  });

  it('does not render lastSeen element when isEntityInStore is true', () => {
    const { queryByTestId } = render(
      <TestProviders>
        <Header {...mockProps} isEntityInStore />
      </TestProviders>
    );

    expect(queryByTestId('user-panel-header-lastSeen')).not.toBeInTheDocument();
  });

  it('renders entity store badge when isEntityInStore is true', () => {
    const { getByTestId } = render(
      <TestProviders>
        <Header {...mockProps} isEntityInStore />
      </TestProviders>
    );

    expect(getByTestId('user-panel-header-observed-badge')).toHaveTextContent('Entity Store');
  });

  it('renders observed badge text when isEntityInStore is false', () => {
    const { getByTestId } = render(
      <TestProviders>
        <Header {...mockProps} />
      </TestProviders>
    );

    expect(getByTestId('user-panel-header-observed-badge')).toHaveTextContent('Observed');
  });

  it('orders badges as type, then criticality, then metadata', () => {
    const { getByTestId } = render(
      <TestProviders>
        <Header {...mockProps} isEntityInStore riskLevel={RiskSeverity.Critical} />
      </TestProviders>
    );

    const badges = getByTestId('user-panel-header-badges').textContent ?? '';
    expect(badges.indexOf('User')).toBeLessThan(badges.indexOf('Risk: Critical'));
    expect(badges.indexOf('Risk: Critical')).toBeLessThan(badges.indexOf('Entity Store'));
  });

  it('renders risk level badge when isEntityInStore and riskLevel are provided', () => {
    const { getByText } = render(
      <TestProviders>
        <Header {...mockProps} isEntityInStore riskLevel={RiskSeverity.High} />
      </TestProviders>
    );

    expect(getByText('Risk: High')).toBeInTheDocument();
  });

  it('does not render risk level badge when isEntityInStore is false', () => {
    const { queryByText } = render(
      <TestProviders>
        <Header {...mockProps} riskLevel={RiskSeverity.High} />
      </TestProviders>
    );

    expect(queryByText('Risk: High')).not.toBeInTheDocument();
  });

  it('renders the user name as a link to the details page when isEntityInStore is false', () => {
    const { getByTestId } = render(
      <TestProviders>
        <Header {...mockProps} isEntityInStore={false} />
      </TestProviders>
    );

    expect(getByTestId('flyoutTitleLinkIcon')).toBeInTheDocument();
  });

  it('renders the user name without a link when isEntityInStore is true', () => {
    const { queryByTestId } = render(
      <TestProviders>
        <Header {...mockProps} isEntityInStore />
      </TestProviders>
    );

    expect(queryByTestId('flyoutTitleLinkIcon')).not.toBeInTheDocument();
  });
});
