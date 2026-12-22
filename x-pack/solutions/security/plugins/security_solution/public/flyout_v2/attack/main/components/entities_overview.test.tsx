/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { EntitiesOverview } from './entities_overview';
import { INSIGHTS_ENTITIES_TEST_ID } from '../constants/test_ids';
import { useAttackEntitiesCounts } from '../hooks/use_attack_entities_counts';

jest.mock('../hooks/use_attack_entities_counts', () => ({
  useAttackEntitiesCounts: jest.fn(),
}));

const renderWithEui = (ui: React.ReactElement) =>
  render(
    <EuiProvider>
      <IntlProvider locale="en">{ui}</IntlProvider>
    </EuiProvider>
  );

describe('EntitiesOverview (v2)', () => {
  const mockUseAttackEntitiesCounts = jest.mocked(useAttackEntitiesCounts);

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseAttackEntitiesCounts.mockReturnValue({
      relatedUsers: 0,
      relatedHosts: 0,
      loading: false,
      error: false,
    });
  });

  it('renders the section with the entities test id', () => {
    renderWithEui(<EntitiesOverview alertIds={['alert-1']} onShowEntities={jest.fn()} />);

    expect(screen.getByTestId(`${INSIGHTS_ENTITIES_TEST_ID}Panel`)).toBeInTheDocument();
  });

  it('passes alertIds to useAttackEntitiesCounts', () => {
    const alertIds = ['id-1', 'id-2'];
    renderWithEui(<EntitiesOverview alertIds={alertIds} onShowEntities={jest.fn()} />);

    expect(mockUseAttackEntitiesCounts).toHaveBeenCalledWith(alertIds);
  });

  it('renders Related users and Related hosts labels', () => {
    renderWithEui(<EntitiesOverview alertIds={['alert-1']} onShowEntities={jest.fn()} />);

    expect(screen.getByText('Related users')).toBeInTheDocument();
    expect(screen.getByText('Related hosts')).toBeInTheDocument();
  });

  it('renders user and host counts in badges', () => {
    mockUseAttackEntitiesCounts.mockReturnValue({
      relatedUsers: 3,
      relatedHosts: 5,
      loading: false,
      error: false,
    });

    renderWithEui(<EntitiesOverview alertIds={['alert-1']} onShowEntities={jest.fn()} />);

    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('5')).toBeInTheDocument();
  });

  it('renders skeleton text while loading', () => {
    mockUseAttackEntitiesCounts.mockReturnValue({
      relatedUsers: 0,
      relatedHosts: 0,
      loading: true,
      error: false,
    });

    renderWithEui(<EntitiesOverview alertIds={['alert-1']} onShowEntities={jest.fn()} />);

    expect(screen.queryByText('0')).not.toBeInTheDocument();
  });

  it('renders a plain title and a Show entities link on the right that invokes onShowEntities', () => {
    const onShowEntities = jest.fn();
    renderWithEui(<EntitiesOverview alertIds={['alert-1']} onShowEntities={onShowEntities} />);

    expect(screen.getByTestId(`${INSIGHTS_ENTITIES_TEST_ID}TitleText`)).toHaveTextContent(
      'Entities'
    );
    const link = screen.getByTestId(`${INSIGHTS_ENTITIES_TEST_ID}TitleLink`);
    expect(link).toHaveTextContent('Show entities');
    link.click();
    expect(onShowEntities).toHaveBeenCalledTimes(1);
  });

  it('opens the entities when a count is clicked', () => {
    const onShowEntities = jest.fn();
    mockUseAttackEntitiesCounts.mockReturnValue({
      relatedUsers: 9,
      relatedHosts: 2,
      loading: false,
      error: false,
    });
    renderWithEui(<EntitiesOverview alertIds={['alert-1']} onShowEntities={onShowEntities} />);

    screen.getByTestId(`${INSIGHTS_ENTITIES_TEST_ID}RelatedUsersButton`).click();

    expect(onShowEntities).toHaveBeenCalledTimes(1);
  });
});
