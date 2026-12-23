/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SecurityPageName } from '../../../../app/types';
import { TestProviders } from '../../../../common/mock';
import { useAssetCriticalityPrivileges } from '../../asset_criticality/use_asset_criticality';
import { useResolvedLatestEntitiesIndexName } from '../../../../common/hooks/use_resolved_latest_entities_index_name';
import { createEsqlRunner } from '../../home/entities_grid/queries/esql';
import { AssetCriticalitySection } from './asset_criticality_section';

jest.mock('@kbn/security-solution-navigation/links', () => ({
  ...jest.requireActual('@kbn/security-solution-navigation/links'),
  useGetLinkProps:
    () =>
    ({ id, path = '' }: { id: string; path?: string }) => ({ href: `/${id}${path}` }),
}));
const mockNavigateTo = jest.fn();
jest.mock('@kbn/security-solution-navigation', () => ({
  ...jest.requireActual('@kbn/security-solution-navigation'),
  useNavigation: () => ({ navigateTo: mockNavigateTo }),
}));
jest.mock('../../../../agent_builder/hooks/use_agent_builder_availability', () => ({
  useAgentBuilderAvailability: () => ({
    isAgentBuilderEnabled: false,
    hasValidAgentBuilderLicense: false,
  }),
}));
jest.mock('../../../../common/hooks/use_space_id', () => ({ useSpaceId: () => 'default' }));
jest.mock('../../../../common/hooks/use_resolved_latest_entities_index_name', () => ({
  useResolvedLatestEntitiesIndexName: jest.fn(),
}));
jest.mock('../../asset_criticality/use_asset_criticality', () => ({
  useAssetCriticalityPrivileges: jest.fn(),
}));
// The ES|QL runner is the boundary: it answers each of the section's two reads.
jest.mock('../../home/entities_grid/queries/esql', () => ({
  ...jest.requireActual('../../home/entities_grid/queries/esql'),
  createEsqlRunner: jest.fn(),
}));

type Rows = Array<Record<string, unknown>>;

const setup = ({
  own = [
    { criticality: 'extreme_impact', level: 'Critical', n: 1 },
    { criticality: 'low_impact', level: 'High', n: 2 },
    { criticality: 'low_impact', level: 'Low', n: 1 },
    { criticality: 'unassigned', level: 'Low', n: 3 },
  ],
  // One group whose aliases make it extreme impact, though its main entity is low impact.
  groupsWithHigherCriticality = [
    { own_criticality: 'low_impact', group_criticality: 'extreme_impact', level: 'High', n: 1 },
  ],
  fails = false,
  canWrite = true,
  indexName = '.entities.v2.latest.security_default' as string | null,
}: {
  own?: Rows;
  groupsWithHigherCriticality?: Rows;
  fails?: boolean;
  canWrite?: boolean;
  indexName?: string | null;
} = {}) => {
  (useResolvedLatestEntitiesIndexName as jest.Mock).mockReturnValue({
    data: { indexName },
    isError: false,
    isInitialLoading: false,
  });
  (createEsqlRunner as jest.Mock).mockReturnValue(async (steps: string[]) => {
    if (fails) throw new Error('too many groups');
    return steps.join('\n').includes('group_criticality') ? groupsWithHigherCriticality : own;
  });
  (useAssetCriticalityPrivileges as jest.Mock).mockReturnValue({
    data: { has_write_permissions: canWrite },
  });
  return render(<AssetCriticalitySection timeRange="7d" />, { wrapper: TestProviders });
};

const ALL_ENTITIES = `/${SecurityPageName.entityAnalyticsHomePage}`;

const getRow = (label: string) => screen.getByText(label).closest('li') as HTMLElement;

describe('AssetCriticalitySection', () => {
  beforeEach(() => jest.clearAllMocks());

  it('counts entities by the criticality of their group and totals the high-risk ones of the important levels', async () => {
    setup();

    await waitFor(() => expect(getRow('Extreme Impact')).toHaveTextContent('Extreme Impact (2)'));
    expect(getRow('High Impact')).toHaveTextContent('High Impact (0)');
    expect(getRow('Low Impact')).toHaveTextContent('Low Impact (2)');
    expect(getRow('Unassigned')).toHaveTextContent('Unassigned (3)');

    const region = screen.getByRole('region', { name: 'Asset criticality' });
    expect(region).toHaveTextContent(
      '2 of 2 high- and extreme-impact entities are critical- or high-risk'
    );
  });

  it('opens All entities filtered by the criticality, and by the risk level for a part of the bar', async () => {
    setup();

    const extremeBarPart = await waitFor(() =>
      within(getRow('Extreme Impact')).getByRole('button', { name: /Critical/ })
    );
    expect(screen.getByText('Extreme Impact')).toHaveAttribute(
      'href',
      `${ALL_ENTITIES}?eaTimeRange=7d&eaAssetCriticality=extreme_impact`
    );
    fireEvent.click(extremeBarPart);
    expect(mockNavigateTo).toHaveBeenCalledWith({
      deepLinkId: SecurityPageName.entityAnalyticsHomePage,
      path: '?eaTimeRange=7d&eaAssetCriticality=extreme_impact&eaRiskLevels=Critical',
    });
    // No entity has high impact: no bar to click.
    expect(within(getRow('High Impact')).queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows Assign, linking to the asset criticality tab, only to users who can write criticality', async () => {
    const { unmount } = setup();
    expect(await screen.findByRole('link', { name: 'Assign' })).toHaveAttribute(
      'href',
      `/${SecurityPageName.entityAnalyticsManagement}/asset_criticality`
    );
    unmount();

    setup({ canWrite: false });
    await screen.findByText('Extreme Impact');
    expect(screen.queryByRole('link', { name: 'Assign' })).not.toBeInTheDocument();
  });

  it('says entities could not be counted, instead of showing zeros, when the query fails', async () => {
    setup({ fails: true });

    const region = screen.getByRole('region', { name: 'Asset criticality' });
    expect(await within(region).findAllByText('Entities could not be counted')).not.toHaveLength(0);
    within(region)
      .getAllByRole('listitem')
      .forEach((row) => {
        // No count and no bar: a count that is not known is not shown as 0.
        expect(row).not.toHaveTextContent(/\(\d+\)/);
        expect(within(row).queryByRole('button')).not.toBeInTheDocument();
      });
  });

  it('says entities could not be counted, instead of loading forever, when the user cannot read the entities index', async () => {
    setup({ indexName: null });

    const region = screen.getByRole('region', { name: 'Asset criticality' });
    expect(await within(region).findAllByText('Entities could not be counted')).not.toHaveLength(0);
  });
});
