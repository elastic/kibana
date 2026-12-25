/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, waitFor, within } from '@testing-library/react';

import { createFleetTestRendererMock } from '../../../../../../../mock';
import { sendGetActionStatus, sendGetAgentsForRq, useAuthz } from '../../../../../hooks';
import { useAgentVersionSummary } from '../../hooks/use_agent_version_summary';
import { groupAgentVersions } from '../../utils/group_agent_versions';

import { AgentVersionGroupedView } from '.';

jest.mock('../../hooks/use_agent_version_summary');
jest.mock('../../../../../hooks', () => ({
  ...jest.requireActual('../../../../../hooks'),
  sendGetAgentsForRq: jest.fn().mockResolvedValue({ items: [], total: 0 }),
  useAuthz: jest.fn(),
  sendGetActionStatus: jest.fn(),
}));
jest.mock('../../../components', () => ({
  ...jest.requireActual('../../../components'),
  AgentUpgradeAgentModal: ({ agents, agentCount, onClose, onActionCreated }: any) => (
    <div data-test-subj="mockUpgradeModal" data-agents={agents} data-count={agentCount}>
      <button
        data-test-subj="mockUpgradeModalCreateAction"
        onClick={() => onActionCreated({ actionId: 'action-1', version: '9.2.1', agentCount })}
      />
      <button data-test-subj="mockUpgradeModalClose" onClick={onClose} />
    </div>
  ),
}));

const mockedUseAgentVersionSummary = jest.mocked(useAgentVersionSummary);
const mockedUseAuthz = jest.mocked(useAuthz);
const mockedSendGetActionStatus = jest.mocked(sendGetActionStatus);

const statusSummary = {
  online: 0,
  error: 0,
  inactive: 0,
  offline: 0,
  updating: 0,
  unenrolled: 0,
  degraded: 0,
  enrolling: 0,
  unenrolling: 0,
  orphaned: 0,
  uninstalled: 0,
};

const refetch = jest.fn();

const mockSummary = (overrides: Partial<ReturnType<typeof useAgentVersionSummary>> = {}) => {
  const groups = groupAgentVersions(
    [
      { version: '9.2.1', total: 7, statusSummary: { ...statusSummary, online: 7 } },
      { version: '9.1.3', total: 3, statusSummary: { ...statusSummary, online: 2, error: 1 } },
      { version: '9.1.2', total: 2, statusSummary: { ...statusSummary, offline: 2 } },
    ],
    '9.2.1'
  );
  mockedUseAgentVersionSummary.mockReturnValue({
    groups,
    latestVersion: '9.2.1',
    totalAgents: 12,
    otherAgents: 0,
    isLoading: false,
    isError: false,
    refetch,
    ...overrides,
  });
};

const render = (props: Partial<React.ComponentProps<typeof AgentVersionGroupedView>> = {}) => {
  const onShowInList = jest.fn();
  const renderer = createFleetTestRendererMock();
  const result = renderer.render(
    <AgentVersionGroupedView
      kuery="tags:prod"
      showInactive={false}
      showAgentless={true}
      showUpgradeable={false}
      agentPoliciesIndexedById={{}}
      onShowInList={onShowInList}
      {...props}
    />
  );
  return { ...result, onShowInList };
};

describe('AgentVersionGroupedView', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    sessionStorage.clear();
    mockedSendGetActionStatus.mockResolvedValue({ data: { items: [] } } as any);
    mockedUseAuthz.mockReturnValue({ fleet: { allAgents: true } } as any);
    mockSummary();
  });

  it('requests the summary with the filters of the list', () => {
    render();

    expect(mockedUseAgentVersionSummary).toHaveBeenCalledWith({
      kuery: 'tags:prod',
      showInactive: false,
      showAgentless: true,
    });
  });

  it('lists the minor groups newest first, with the latest and behind badges', () => {
    const { getByTestId, queryByTestId } = render();

    expect(getByTestId('agentVersionGroup-9.2')).toHaveTextContent('9.2.x');
    expect(getByTestId('agentVersionGroup-9.2')).toHaveTextContent('Latest');
    expect(getByTestId('agentVersionGroup-9.1')).toHaveTextContent('9.1.x');
    expect(getByTestId('agentVersionGroup-9.1')).toHaveTextContent(
      '5 agents across 2 patch versions'
    );
    // A single patch version has no row of its own: the group says which version it is
    expect(getByTestId('agentVersionGroup-9.2')).toHaveTextContent('7 agents on 9.2.1');
    expect(queryByTestId('agentVersionPatch-9.2.1')).not.toBeInTheDocument();
    expect(getByTestId('agentVersionGroup-9.1')).toHaveTextContent('Behind latest');
    expect(getByTestId('agentVersionViewSummary')).toHaveTextContent('12 agents across 2 versions');
    expect(getByTestId('agentVersionViewSummary')).toHaveTextContent('9.2.1');
  });

  it('shows a loading state', () => {
    mockSummary({ isLoading: true, groups: [] });

    const { getByTestId } = render();

    expect(getByTestId('agentVersionViewLoading')).toBeInTheDocument();
  });

  it('shows an error', () => {
    mockSummary({ isError: true, groups: [] });

    const { getByTestId } = render();

    expect(getByTestId('agentVersionViewError')).toBeInTheDocument();
  });

  it('shows an empty state when no agent matches', () => {
    mockSummary({ groups: [] });

    const { getByTestId } = render();

    expect(getByTestId('agentVersionViewEmpty')).toBeInTheDocument();
  });

  it('warns that some versions are not shown when agents are beyond the version limit', () => {
    mockSummary({ otherAgents: 130 });

    const { getByTestId } = render();

    expect(getByTestId('agentVersionViewOtherAgentsCallout')).toHaveTextContent(
      "Some versions aren't shown"
    );
    expect(getByTestId('agentVersionViewOtherAgentsCallout')).toHaveTextContent(
      '130 agents run other versions'
    );
    expect(getByTestId('agentVersionViewSummary')).toHaveTextContent('12 of 142 agents');
  });

  it('shows no warning when every version is listed', () => {
    const { queryByTestId } = render();

    expect(queryByTestId('agentVersionViewOtherAgentsCallout')).not.toBeInTheDocument();
  });

  it('explains that the upgrade available filter does not apply', () => {
    const { getByTestId } = render({ showUpgradeable: true });

    expect(getByTestId('agentVersionViewUpgradeableNote')).toBeInTheDocument();
  });

  it('adds the versions of a group to the search with "Show in list"', () => {
    const { getByTestId, onShowInList } = render();

    fireEvent.click(getByTestId('agentVersionShowInList-9.1'));

    expect(onShowInList).toHaveBeenCalledWith(
      'fleet-agents.local_metadata.elastic.agent.version : ("9.1.3" or "9.1.2")'
    );
  });

  describe('upgrading a group', () => {
    it('shows the upgrade button only on groups with agents behind the latest version', () => {
      const { getByTestId, queryByTestId } = render();

      expect(queryByTestId('agentVersionUpgrade-9.2')).not.toBeInTheDocument();
      expect(getByTestId('agentVersionUpgrade-9.1')).toHaveTextContent('Upgrade 5 agents');
    });

    it('does not show the upgrade button to users who cannot upgrade agents', () => {
      mockedUseAuthz.mockReturnValue({ fleet: { allAgents: false } } as any);

      const { queryByTestId } = render();

      expect(queryByTestId('agentVersionUpgrade-9.1')).not.toBeInTheDocument();
    });

    it('opens the upgrade modal for the agents of the group within the current filters', () => {
      const { getByTestId } = render();

      fireEvent.click(getByTestId('agentVersionUpgrade-9.1'));

      const modal = getByTestId('mockUpgradeModal');
      expect(modal).toHaveAttribute(
        'data-agents',
        '(tags:prod) and fleet-agents.local_metadata.elastic.agent.version : ("9.1.3" or "9.1.2")'
      );
      expect(modal).toHaveAttribute('data-count', '5');
    });

    it('only upgrades the versions behind the latest one in a group that has both', () => {
      mockSummary({
        groups: groupAgentVersions(
          [
            { version: '9.2.1', total: 6, statusSummary },
            { version: '9.2.0', total: 4, statusSummary },
          ],
          '9.2.1'
        ),
      });

      const { getByTestId } = render();
      fireEvent.click(getByTestId('agentVersionUpgrade-9.2'));

      const modal = getByTestId('mockUpgradeModal');
      expect(modal).toHaveAttribute(
        'data-agents',
        '(tags:prod) and fleet-agents.local_metadata.elastic.agent.version : ("9.2.0")'
      );
      expect(modal).toHaveAttribute('data-count', '4');
    });

    it('closes the modal and refreshes the counts when it is closed', () => {
      const { getByTestId, queryByTestId } = render();

      fireEvent.click(getByTestId('agentVersionUpgrade-9.1'));
      fireEvent.click(getByTestId('mockUpgradeModalClose'));

      expect(queryByTestId('mockUpgradeModal')).not.toBeInTheDocument();
      expect(refetch).toHaveBeenCalled();
    });

    describe('following the progress', () => {
      const startUpgrade = async (getByTestId: (id: string) => HTMLElement) => {
        fireEvent.click(getByTestId('agentVersionUpgrade-9.1'));
        await act(async () => {
          fireEvent.click(getByTestId('mockUpgradeModalCreateAction'));
        });
        fireEvent.click(getByTestId('mockUpgradeModalClose'));
      };

      it('shows the progress of the upgrade in its group and disables the upgrade there', async () => {
        mockedSendGetActionStatus.mockResolvedValue({
          data: {
            items: [
              {
                actionId: 'action-1',
                status: 'IN_PROGRESS',
                nbAgentsActioned: 5,
                nbAgentsAck: 2,
                nbAgentsFailed: 0,
              },
            ],
          },
        } as any);
        const { getByTestId } = render();

        await startUpgrade(getByTestId);

        await waitFor(() =>
          expect(getByTestId('agentVersionUpgradeProgress-minor:9.1')).toHaveTextContent(
            'Upgrading to 9.2.1 · 2 of 5'
          )
        );
        expect(getByTestId('agentVersionUpgrade-9.1')).toBeDisabled();
      });

      it('disables the upgrade of the patch versions while their group is upgraded', async () => {
        const { getByTestId } = render();

        await startUpgrade(getByTestId);
        await act(async () => {
          fireEvent.click(getByTestId('agentVersionViewExpandAll'));
        });

        expect(getByTestId('agentVersionUpgrade-9.1.3')).toBeDisabled();
        expect(getByTestId('agentVersionUpgrade-9.1.2')).toBeDisabled();
      });

      it('keeps the progress of a group that has no agents left, until it is dismissed', async () => {
        sessionStorage.setItem(
          'fleet.agentListTrackedUpgrades',
          JSON.stringify({
            'minor:8.19': {
              actionId: 'action-8',
              targetVersion: '9.2.1',
              label: '8.19.x',
              agentCount: 4,
              startedAt: new Date().toISOString(),
            },
          })
        );
        mockedSendGetActionStatus.mockResolvedValue({
          data: {
            items: [
              {
                actionId: 'action-8',
                status: 'COMPLETE',
                nbAgentsActioned: 4,
                nbAgentsAck: 4,
                nbAgentsFailed: 0,
              },
            ],
          },
        } as any);

        const { getByTestId, getByRole, queryByTestId } = render();

        await waitFor(() =>
          expect(getByTestId('agentVersionUpgradeProgress-minor:8.19')).toHaveTextContent(
            '8.19.x: Upgraded to 9.2.1 · 4 of 4'
          )
        );

        fireEvent.click(getByRole('button', { name: 'Dismiss' }));

        expect(queryByTestId('agentVersionUpgradeProgress-minor:8.19')).not.toBeInTheDocument();
      });
    });

    it('offers the upgrade on a patch version too, from its own header', async () => {
      const { getByTestId, getByText } = render();

      await act(async () => {
        fireEvent.click(getByTestId('agentVersionViewExpandAll'));
      });
      expect(getByText('9.1.3')).toBeInTheDocument();

      fireEvent.click(getByTestId('agentVersionUpgrade-9.1.3'));

      const modal = getByTestId('mockUpgradeModal');
      expect(modal).toHaveAttribute(
        'data-agents',
        '(tags:prod) and fleet-agents.local_metadata.elastic.agent.version : ("9.1.3")'
      );
      expect(modal).toHaveAttribute('data-count', '3');
    });
  });

  describe('behind latest only', () => {
    const renderBehindOnly = (
      props: Partial<React.ComponentProps<typeof AgentVersionGroupedView>> = {}
    ) => {
      const onBehindLatestOnlyChange = jest.fn();
      const result = render({ behindLatestOnly: true, onBehindLatestOnlyChange, ...props });
      return { ...result, onBehindLatestOnlyChange };
    };

    it('lists every version when it is off', () => {
      const { getByTestId } = render({
        behindLatestOnly: false,
        onBehindLatestOnlyChange: jest.fn(),
      });

      expect(getByTestId('agentVersionGroup-9.2')).toBeInTheDocument();
      expect(getByTestId('agentVersionGroup-9.1')).toBeInTheDocument();
      expect(getByTestId('agentVersionViewBehindOnly')).not.toBeChecked();
    });

    it('hides the versions that are up to date when it is on', () => {
      const { getByTestId, queryByTestId } = renderBehindOnly();

      expect(queryByTestId('agentVersionGroup-9.2')).not.toBeInTheDocument();
      expect(getByTestId('agentVersionGroup-9.1')).toBeInTheDocument();
      expect(getByTestId('agentVersionViewBehindOnly')).toBeChecked();
    });

    it('says how many agents are behind and across how many versions', () => {
      const { getByTestId } = renderBehindOnly();

      expect(getByTestId('agentVersionViewSummary')).toHaveTextContent(
        'Showing 5 agents behind the latest version across 1 version.'
      );
    });

    it('can be turned off and on from the switch', () => {
      const { getByTestId, onBehindLatestOnlyChange } = renderBehindOnly();

      fireEvent.click(getByTestId('agentVersionViewBehindOnly'));

      expect(onBehindLatestOnlyChange).toHaveBeenCalledWith(false);
    });

    it('lists every version, and has no switch, when the latest version is not known', () => {
      mockSummary({ latestVersion: undefined });

      const { getByTestId, queryByTestId } = renderBehindOnly();

      expect(getByTestId('agentVersionGroup-9.2')).toBeInTheDocument();
      expect(queryByTestId('agentVersionViewBehindOnly')).not.toBeInTheDocument();
    });

    it('says so when no agent is behind, and offers to show every version', () => {
      mockSummary({
        groups: groupAgentVersions([{ version: '9.2.1', total: 3, statusSummary }], '9.2.1'),
      });

      const { getByTestId, getByText, onBehindLatestOnlyChange } = renderBehindOnly();

      expect(getByTestId('agentVersionViewNoneBehind')).toBeInTheDocument();

      fireEvent.click(getByText('Show all versions'));

      expect(onBehindLatestOnlyChange).toHaveBeenCalledWith(false);
    });
  });

  describe('a group with a single patch version', () => {
    it('lists its agents right under the group, only once the group is opened', async () => {
      const { getByTestId, getByText } = render();
      expect(sendGetAgentsForRq).not.toHaveBeenCalled();

      // The header is the toggle: the group has no row for its patch version
      await act(async () => {
        fireEvent.click(getByText('9.2.x'));
      });

      await waitFor(() =>
        expect(sendGetAgentsForRq).toHaveBeenCalledWith(
          expect.objectContaining({
            kuery: '(tags:prod) and fleet-agents.local_metadata.elastic.agent.version : ("9.2.1")',
          })
        )
      );
      expect(
        within(getByTestId('agentVersionGroup-9.2')).getByTestId('agentVersionGroupTable')
      ).toBeInTheDocument();
    });

    it('is not opened by "Expand all", which would load a table of agents for each group', async () => {
      const { getByTestId } = render();

      await act(async () => {
        fireEvent.click(getByTestId('agentVersionViewExpandAll'));
      });

      // 9.1.x has two patch versions and opens; 9.2.x has one and does not
      expect(getByTestId('agentVersionPatch-9.1.3')).toBeInTheDocument();
      expect(sendGetAgentsForRq).not.toHaveBeenCalled();
    });

    it('can still be upgraded from the group', () => {
      mockSummary({
        groups: groupAgentVersions([{ version: '9.1.3', total: 4, statusSummary }], '9.2.1'),
      });

      const { getByTestId } = render();
      fireEvent.click(getByTestId('agentVersionUpgrade-9.1'));

      expect(getByTestId('mockUpgradeModal')).toHaveAttribute('data-count', '4');
    });
  });

  it('loads the agents of a patch version only once it is opened', async () => {
    const { getByTestId, getByText } = render();

    expect(sendGetAgentsForRq).not.toHaveBeenCalled();

    // Expand all opens the groups that list their versions, not the tables of agents
    await act(async () => {
      fireEvent.click(getByTestId('agentVersionViewExpandAll'));
    });
    expect(sendGetAgentsForRq).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(getByText('9.1.3'));
    });

    await waitFor(() =>
      expect(sendGetAgentsForRq).toHaveBeenCalledWith(
        expect.objectContaining({
          kuery: '(tags:prod) and fleet-agents.local_metadata.elastic.agent.version : ("9.1.3")',
          page: 1,
          perPage: 20,
        })
      )
    );
  });
});
