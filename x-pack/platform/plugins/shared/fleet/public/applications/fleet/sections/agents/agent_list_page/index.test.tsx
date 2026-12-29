/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import type { RenderResult } from '@testing-library/react';
import { act, fireEvent, waitFor } from '@testing-library/react';

import type { GetAgentPoliciesResponse } from '../../../../../../common';
import { ENABLE_AGENT_LIST_OVERVIEW_FLAG } from '../../../../../../common/constants';
import { createFleetTestRendererMock } from '../../../../../mock';
import { sendGetAgentsForRq, sendGetAgentStatus } from '../../../hooks';

import { AgentListPage } from '.';
import { useAgentInsights } from './hooks/use_agent_insights';
import { FAILED_UPGRADES_KUERY } from './utils/insight_signals';

jest.mock('../../../../integrations/hooks/use_confirm_force_install', () => ({
  useConfirmForceInstall: jest.fn(),
}));

jest.mock('./hooks/use_agent_insights');

jest.mock('./hooks/use_missing_encryption_key_callout', () => ({
  useMissingEncryptionKeyCallout: jest.fn().mockReturnValue([true, jest.fn()]),
}));

jest.mock('../../../hooks', () => ({
  ...jest.requireActual('../../../hooks'),
  UIExtensionsContext: {
    Provider: (props: any) => {
      return props.children;
    },
  },
  sendGetAgentsForRq: jest.fn(),
  useGetAgentPolicies: jest.fn().mockReturnValue({
    data: {
      items: [
        { id: 'policy1', is_managed: false },
        { id: 'managed_policy', is_managed: true },
      ],
    } as GetAgentPoliciesResponse,
    isLoading: false,
    resendRequest: jest.fn(),
  }),
  FleetStatusProvider: (props: any) => {
    return props.children;
  },
  useFleetStatus: jest.fn().mockReturnValue({}),
  sendGetAgentStatus: jest.fn(),
  sendBulkGetAgentPoliciesForRq: jest.fn().mockResolvedValue({
    items: [
      { id: 'policy1', is_managed: false },
      { id: 'managed_policy', is_managed: true },
      {
        id: 'fleet_server_policy',
        is_managed: false,
        package_policies: [{ package: { name: 'fleet_server' } }],
      },
    ],
  }),
  sendGetAgentPolicies: jest.fn().mockResolvedValue({ data: { items: [] } }),
  sendGetAgentTagsForRq: jest.fn().mockReturnValue({ items: ['tag1', 'tag2'] }),
  useAuthz: jest
    .fn()
    .mockReturnValue({ fleet: { all: true, allAgents: true, readAgents: true }, integrations: {} }),
  useStartServices: jest.fn().mockReturnValue({
    notifications: {
      toasts: {
        addError: jest.fn(),
      },
    },
    cloud: {},
    data: { dataViews: { getFieldsForWildcard: jest.fn() } },
    docLinks: { links: { kibana: { secureSavedObject: 'my-link' } } },
    uiSettings: {
      get: jest.fn(),
    },
    storage: {
      get: jest.fn(),
    },
  }),
  useBreadcrumbs: jest.fn(),
  useLink: jest.fn().mockReturnValue({ getHref: jest.fn() }),
  useUrlParams: jest
    .fn()
    .mockReturnValue({ urlParams: { kuery: '' }, toUrlParams: jest.fn(() => '') }),
  useKibanaVersion: jest.fn().mockReturnValue('8.3.0'),
  useFleetServerUnhealthy: jest.fn().mockReturnValue({
    isUnhealthy: false,
    isLoading: false,
  }),
}));

// Create a stateful mock for useSessionAgentListState
const mockSessionState = {
  search: '',
  selectedAgentPolicies: [],
  selectedStatus: ['healthy', 'unhealthy', 'orphaned', 'updating', 'offline'],
  selectedTags: [],
  showUpgradeable: false,
  sort: { field: 'enrolled_at', direction: 'desc' },
  page: { index: 0, size: 20 },
};

const mockUpdateTableState = jest.fn();

const mockOnTableChange = jest.fn((changes: any) => {
  if (changes.sort) {
    mockSessionState.sort = changes.sort;
  }
  if (changes.page) {
    mockSessionState.page = changes.page;
  }
});

jest.mock('./hooks/use_session_agent_list_state', () => ({
  useSessionAgentListState: jest.fn(() => ({
    ...mockSessionState,
    updateTableState: mockUpdateTableState,
    onTableChange: mockOnTableChange,
    clearFilters: jest.fn(),
    resetToDefaults: jest.fn(),
  })),
  getDefaultAgentListState: jest.fn(() => ({
    search: '',
    selectedAgentPolicies: [],
    selectedStatus: ['healthy', 'unhealthy', 'orphaned', 'updating', 'offline'],
    selectedTags: [],
    showUpgradeable: false,
    sort: { field: 'enrolled_at', direction: 'desc' },
    page: { index: 0, size: 20 },
  })),
  defaultAgentListState: {
    search: '',
    selectedAgentPolicies: [],
    selectedStatus: ['healthy', 'unhealthy', 'orphaned', 'updating', 'offline'],
    selectedTags: [],
    showUpgradeable: false,
    sort: { field: 'enrolled_at', direction: 'desc' },
    page: { index: 0, size: 20 },
  },
}));

jest.mock('./components/search_and_filter_bar', () => {
  return {
    SearchAndFilterBar: ({
      onClickAddCollector,
      selectionHasFleetServer,
    }: {
      onClickAddCollector: () => void;
      selectionHasFleetServer: boolean;
    }) => (
      <>
        SearchAndFilterBar
        <span data-test-subj="mockSelectionHasFleetServer">{String(selectionHasFleetServer)}</span>
        <button data-test-subj="mockAddCollectorButton" onClick={onClickAddCollector}>
          Add collector
        </button>
      </>
    ),
  };
});

jest.mock('./components/tags_add_remove', () => ({
  TagsAddRemove: ({ onClosePopover }: { onClosePopover: () => void }) => (
    <button data-test-subj="mockCloseTagsPopover" onClick={onClosePopover}>
      Close tags
    </button>
  ),
}));

jest.mock('./components/add_collector_flyout', () => ({
  AddCollectorFlyout: ({
    onClose,
    onClickViewAgents,
  }: {
    onClose: () => void;
    onClickViewAgents: () => void;
  }) => (
    <div data-test-subj="addCollectorFlyout">
      <button data-test-subj="mockViewCollectorsButton" onClick={onClickViewAgents}>
        View connected collectors
      </button>
      <button onClick={onClose}>Close</button>
    </div>
  ),
}));

const mockedSendGetAgentsForRq = sendGetAgentsForRq as jest.Mock;
const mockedSendGetAgentStatus = sendGetAgentStatus as jest.Mock;
const mockedUseAgentInsights = jest.mocked(useAgentInsights);

function renderAgentList({ isAgentListOverviewEnabled = false } = {}) {
  const renderer = createFleetTestRendererMock();
  (renderer.startServices.featureFlags.useBooleanValue as jest.Mock).mockImplementation(
    (flag: string, fallback: boolean) =>
      flag === ENABLE_AGENT_LIST_OVERVIEW_FLAG ? isAgentListOverviewEnabled : fallback
  );

  const utils = renderer.render(<AgentListPage />);

  return { utils };
}

describe('agent_list_page', () => {
  const mapAgents = (ids: string[]) =>
    ids.map((agent) => ({
      id: agent,
      active: true,
      policy_id: 'policy1',
      local_metadata: { host: { hostname: agent } },
    }));

  let utils: RenderResult;

  describe('handling slow agent status request', () => {
    beforeEach(async () => {
      mockedSendGetAgentsForRq
        .mockResolvedValueOnce({
          items: mapAgents(['agent1', 'agent2', 'agent3', 'agent4', 'agent5']),
          total: 6,
          statusSummary: {
            online: 6,
          },
        })
        .mockResolvedValueOnce({
          items: mapAgents(['agent1', 'agent2', 'agent3', 'agent4', 'agent6']),
          total: 6,
          statusSummary: {
            online: 6,
          },
        });
      jest.useFakeTimers({ legacyFakeTimers: true });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('should not send another agents status request if first one takes longer', () => {
      mockedSendGetAgentStatus.mockImplementation(async () => {
        const sleep = () => {
          return new Promise((res) => {
            setTimeout(() => res({}), 35000);
          });
        };
        await sleep();
        return {
          data: {
            results: {
              inactive: 0,
            },
          },
        };
      });
      ({ utils } = renderAgentList());

      act(() => {
        jest.advanceTimersByTime(65000);
      });

      expect(mockedSendGetAgentStatus).toHaveBeenCalledTimes(1);
    });
  });

  describe('agent list overview', () => {
    const mockListResponses = () => {
      // Drop the responses the previous tests left queued
      mockedSendGetAgentsForRq.mockReset();
      mockedSendGetAgentStatus.mockReset();
      mockedSendGetAgentsForRq.mockResolvedValue({
        items: mapAgents(['agent1', 'agent2']),
        total: 2,
        statusSummary: { online: 2 },
      });
      mockedSendGetAgentStatus.mockResolvedValue({
        data: { results: { inactive: 0 }, totalInactive: 0 },
      });
    };

    beforeEach(() => {
      mockedUseAgentInsights.mockReturnValue({
        tiles: [
          {
            id: 'upgradeProblems',
            count: 5,
            failedUpgrades: 5,
            stuckUpgrades: 0,
            action: { type: 'kuery', kuery: FAILED_UPGRADES_KUERY },
          },
          {
            id: 'upgradeAvailable',
            count: 9,
            versions: 1,
            action: { type: 'byVersion', behindLatestOnly: true },
          },
          {
            id: 'offline',
            count: 4,
            total: 20,
            action: { type: 'status', statuses: ['unhealthy'] },
          },
        ],
        enrolledAgents: 20,
        isLoading: false,
        isError: false,
      });
    });

    afterEach(() => {
      delete (mockSessionState as any).viewMode;
      delete (mockSessionState as any).insightsCollapsed;
      mockSessionState.search = '';
      mockUpdateTableState.mockClear();
    });

    it('shows no insights panel when the feature flag is off', async () => {
      mockListResponses();

      await act(async () => {
        ({ utils } = renderAgentList({ isAgentListOverviewEnabled: false }));
      });

      await waitFor(() => {
        expect(utils.getByText('Showing 2 agents')).toBeInTheDocument();
      });
      expect(utils.queryByTestId('fleetInsightsPanel')).not.toBeInTheDocument();
    });

    it('shows the insights panel when the feature flag is on', async () => {
      mockListResponses();

      await act(async () => {
        ({ utils } = renderAgentList({ isAgentListOverviewEnabled: true }));
      });

      await waitFor(() => {
        expect(utils.getByTestId('fleetInsightsPanel')).toBeInTheDocument();
      });
      expect(utils.getByTestId('fleetInsightTileCount-upgradeProblems')).toHaveTextContent('5');
    });

    it('shows the status legend with the flag off and hides it with the flag on', async () => {
      mockListResponses();

      await act(async () => {
        ({ utils } = renderAgentList({ isAgentListOverviewEnabled: false }));
      });
      await waitFor(() => {
        expect(utils.getByTestId('agentStatusLegend')).toBeInTheDocument();
      });
      utils.unmount();

      mockListResponses();
      await act(async () => {
        ({ utils } = renderAgentList({ isAgentListOverviewEnabled: true }));
      });
      await waitFor(() => {
        expect(utils.getByTestId('fleetInsightsPanel')).toBeInTheDocument();
      });
      expect(utils.queryByTestId('agentStatusLegend')).not.toBeInTheDocument();
    });

    it('lists the agents of a tile that has a query, within the search of the list', async () => {
      mockListResponses();
      mockSessionState.search = 'tags:prod';

      await act(async () => {
        ({ utils } = renderAgentList({ isAgentListOverviewEnabled: true }));
      });
      await waitFor(() => {
        expect(utils.getByTestId('fleetInsightTile-upgradeProblems')).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(utils.getByTestId('fleetInsightTile-upgradeProblems'));
      });

      expect(mockUpdateTableState).toHaveBeenCalledWith({
        viewMode: 'list',
        search: `(tags:prod) and ${FAILED_UPGRADES_KUERY}`,
        selectedInsight: {
          id: 'upgradeProblems',
          action: { type: 'kuery', kuery: FAILED_UPGRADES_KUERY },
        },
        // The Status filter, as it was
        selectedStatus: ['healthy', 'unhealthy', 'orphaned', 'updating', 'offline'],
        page: expect.objectContaining({ index: 0 }),
      });
    });

    it('does not add the query of a tile to the search a second time', async () => {
      mockListResponses();
      mockSessionState.search = FAILED_UPGRADES_KUERY;

      await act(async () => {
        ({ utils } = renderAgentList({ isAgentListOverviewEnabled: true }));
      });
      await waitFor(() => {
        expect(utils.getByTestId('fleetInsightTile-upgradeProblems')).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(utils.getByTestId('fleetInsightTile-upgradeProblems'));
      });

      expect(mockUpdateTableState).toHaveBeenCalledWith(
        expect.objectContaining({ search: FAILED_UPGRADES_KUERY })
      );
    });

    it('lists the agents with a status for a tile that filters by status', async () => {
      mockListResponses();

      await act(async () => {
        ({ utils } = renderAgentList({ isAgentListOverviewEnabled: true }));
      });
      await waitFor(() => {
        expect(utils.getByTestId('fleetInsightTile-offline')).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(utils.getByTestId('fleetInsightTile-offline'));
      });

      expect(mockUpdateTableState).toHaveBeenCalledWith(
        expect.objectContaining({ viewMode: 'list', selectedStatus: ['unhealthy'] })
      );
    });

    it('opens the by version view from the upgrade available tile', async () => {
      mockListResponses();

      await act(async () => {
        ({ utils } = renderAgentList({ isAgentListOverviewEnabled: true }));
      });
      await waitFor(() => {
        expect(utils.getByTestId('fleetInsightTile-upgradeAvailable')).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(utils.getByTestId('fleetInsightTile-upgradeAvailable'));
      });

      expect(mockUpdateTableState).toHaveBeenCalledWith({
        viewMode: 'byVersion',
        behindLatestOnly: true,
        selectedInsight: {
          id: 'upgradeAvailable',
          action: { type: 'byVersion', behindLatestOnly: true },
        },
        search: '',
        selectedStatus: ['healthy', 'unhealthy', 'orphaned', 'updating', 'offline'],
      });
    });

    it('remembers when the insights are collapsed', async () => {
      mockListResponses();

      await act(async () => {
        ({ utils } = renderAgentList({ isAgentListOverviewEnabled: true }));
      });
      await waitFor(() => {
        expect(utils.getByTestId('fleetInsightsToggle')).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(utils.getByTestId('fleetInsightsToggle'));
      });

      expect(mockUpdateTableState).toHaveBeenCalledWith({ insightsCollapsed: true });
    });

    it('shows no view toggle when the feature flag is off', async () => {
      mockListResponses();

      await act(async () => {
        ({ utils } = renderAgentList({ isAgentListOverviewEnabled: false }));
      });

      await waitFor(() => {
        expect(utils.getByText('Showing 2 agents')).toBeInTheDocument();
      });
      expect(utils.queryByTestId('agentListViewToggle')).not.toBeInTheDocument();
    });

    it('keeps the list when the feature flag is off even if the by version view was stored', async () => {
      mockListResponses();
      (mockSessionState as any).viewMode = 'byVersion';

      await act(async () => {
        ({ utils } = renderAgentList({ isAgentListOverviewEnabled: false }));
      });

      await waitFor(() => {
        expect(utils.getByText('Showing 2 agents')).toBeInTheDocument();
      });
      expect(utils.queryByTestId('agentVersionViewEmpty')).not.toBeInTheDocument();
    });

    it('switches to the by version view from the toggle when the feature flag is on', async () => {
      mockListResponses();

      await act(async () => {
        ({ utils } = renderAgentList({ isAgentListOverviewEnabled: true }));
      });

      await waitFor(() => {
        expect(utils.getByTestId('agentListViewToggle')).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(utils.getByTestId('agentListViewToggleByVersion'));
      });

      expect(mockUpdateTableState).toHaveBeenCalledWith({ viewMode: 'byVersion' });
    });

    it('shows the by version view instead of the table when it is selected', async () => {
      mockListResponses();
      (mockSessionState as any).viewMode = 'byVersion';

      await act(async () => {
        ({ utils } = renderAgentList({ isAgentListOverviewEnabled: true }));
      });

      await waitFor(() => {
        expect(utils.getByTestId('agentVersionViewEmpty')).toBeInTheDocument();
      });
      expect(utils.queryByText('Showing 2 agents')).not.toBeInTheDocument();
    });
  });

  describe('selection change', () => {
    beforeEach(async () => {
      mockedSendGetAgentsForRq.mockResolvedValue({
        items: mapAgents(['agent1', 'agent2', 'agent3', 'agent4', 'agent6']),
        total: 6,
        statusSummary: {
          online: 6,
        },
      });
      mockedSendGetAgentStatus.mockResolvedValue({
        data: {
          results: {
            inactive: 0,
          },
          totalInactive: 0,
        },
      });
      jest.useFakeTimers({ legacyFakeTimers: true });

      await act(async () => {
        ({ utils } = renderAgentList());
      });

      await waitFor(() => {
        expect(utils.getByText('Showing 6 agents')).toBeInTheDocument();
      });

      await act(async () => {
        const selectAll = utils.container.querySelector('[data-test-subj="checkboxSelectAll"]');
        fireEvent.click(selectAll!);
      });

      await waitFor(() => {
        utils.getByText('5 agents selected');
      });

      await act(async () => {
        fireEvent.click(utils.getByText('Select everything on all pages'));
      });

      utils.getByText('All agents selected');
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('should not set selection mode when agent selection changed automatically', async () => {
      act(() => {
        jest.runOnlyPendingTimers();
      });

      await waitFor(() => {
        expect(utils.getByText('agent6')).toBeInTheDocument();
      });

      utils.getByText('All agents selected');

      expect(
        utils
          .getByText('agent6')
          .closest('tr')!
          .getAttribute('class')!
          .includes('euiTableRow-isSelected')
      ).toBeTruthy();
    });

    it('should set selection mode when agent selection changed manually', async () => {
      await act(async () => {
        fireEvent.click(utils.getAllByRole('checkbox')[3]);
      });

      utils.getByText('4 agents selected');
    });

    it('should pass sort parameters on table sort', async () => {
      await act(async () => {
        fireEvent.click(utils.getByTitle('Last activity'));
      });

      expect(mockedSendGetAgentsForRq).toHaveBeenCalledWith(
        expect.objectContaining({
          sortField: 'last_checkin',
          sortOrder: 'asc',
        })
      );
    });

    it('should pass keyword field on table sort on version', async () => {
      await act(async () => {
        fireEvent.click(utils.getByTitle('Version'));
      });

      expect(mockedSendGetAgentsForRq).toHaveBeenCalledWith(
        expect.objectContaining({
          sortField: 'local_metadata.elastic.agent.version.keyword',
          sortOrder: 'asc',
        })
      );
    });

    it('should pass keyword field on table sort on hostname', async () => {
      await act(async () => {
        fireEvent.click(utils.getByTitle('Host'));
      });

      expect(mockedSendGetAgentsForRq).toHaveBeenCalledWith(
        expect.objectContaining({
          sortField: 'local_metadata.host.hostname.keyword',
          sortOrder: 'asc',
        })
      );
    });
  });

  describe('Fleet Server in a bulk selection', () => {
    let renderResult: RenderResult;

    const selectRow = async (hostname: string) => {
      const checkbox = renderResult
        .getByText(hostname)
        .closest('tr')!
        .querySelector('input[type="checkbox"]')!;
      await act(async () => {
        fireEvent.click(checkbox);
      });
    };

    beforeEach(async () => {
      mockedSendGetAgentsForRq.mockResolvedValue({
        items: [
          {
            id: 'agent1',
            active: true,
            policy_id: 'policy1',
            local_metadata: { host: { hostname: 'agent1' } },
          },
          {
            id: 'agent2',
            active: true,
            policy_id: 'fleet_server_policy',
            local_metadata: { host: { hostname: 'agent2' } },
          },
        ],
        total: 2,
        statusSummary: { online: 2 },
      });
      mockedSendGetAgentStatus.mockResolvedValue({
        data: { results: { inactive: 0 }, totalInactive: 0 },
      });

      const renderer = createFleetTestRendererMock();
      await act(async () => {
        renderResult = renderer.render(<AgentListPage />);
      });
      await waitFor(() => {
        expect(renderResult.queryByText('Showing 2 agents')).toBeInTheDocument();
      });
    });

    it('should flag a manual selection that includes a Fleet Server agent', async () => {
      await selectRow('agent1');
      await selectRow('agent2');

      expect(renderResult.getByTestId('mockSelectionHasFleetServer')).toHaveTextContent('true');
    });

    it('should not flag a manual selection without a Fleet Server agent', async () => {
      await selectRow('agent1');

      expect(renderResult.getByTestId('mockSelectionHasFleetServer')).toHaveTextContent('false');
    });
  });

  describe('Uninstall agent', () => {
    let renderResult: RenderResult;

    /**
     * Helper to navigate into a submenu panel in the hierarchical menu.
     */
    async function navigateToSubmenu(submenuText: string) {
      const submenuButton = renderResult.getByText(submenuText).closest('button');
      if (submenuButton) {
        await act(async () => {
          fireEvent.click(submenuButton);
        });
        // Wait a bit for panel transition
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }

    beforeEach(async () => {
      mockedSendGetAgentsForRq.mockResolvedValue({
        items: [
          {
            id: 'agent1',
            active: true,
            policy_id: 'policy1',
            local_metadata: { host: { hostname: 'agent1' } },
          },
          {
            id: 'agent2',
            active: true,
            policy_id: 'managed_policy',
            local_metadata: { host: { hostname: 'agent2' } },
          },
        ],
        total: 2,
        statusSummary: {
          online: 2,
        },
      });
      mockedSendGetAgentStatus.mockResolvedValue({
        data: { results: { inactive: 0 }, totalInactive: 0 },
      });

      const renderer = createFleetTestRendererMock();

      await act(async () => {
        renderResult = renderer.render(<AgentListPage />);
      });

      await waitFor(() => {
        expect(renderResult.queryByText('Showing 2 agents')).toBeInTheDocument();
      });
    });

    it('should not render "Uninstall agent" menu item for managed Agent', async () => {
      expect(renderResult.queryByTestId('uninstallAgentMenuItem')).not.toBeInTheDocument();

      // Open the actions menu for managed agent (agent2)
      await act(async () => {
        fireEvent.click(renderResult.getAllByTestId('agentActionsBtn')[1]);
      });

      // Navigate to "Security and removal" submenu
      await navigateToSubmenu('Security and removal');

      expect(renderResult.queryByTestId('uninstallAgentMenuItem')).not.toBeInTheDocument();
    });

    it('should render "Uninstall agent" menu item for not managed Agent', async () => {
      expect(renderResult.queryByTestId('uninstallAgentMenuItem')).not.toBeInTheDocument();

      // Open the actions menu for non-managed agent (agent1)
      await act(async () => {
        fireEvent.click(renderResult.getAllByTestId('agentActionsBtn')[0]);
      });

      // Navigate to "Security and removal" submenu
      await navigateToSubmenu('Security and removal');

      await waitFor(() => {
        expect(renderResult.queryByTestId('uninstallAgentMenuItem')).toBeInTheDocument();
      });
    });

    it('should open uninstall commands flyout when clicking on "Uninstall agent"', async () => {
      // Open the actions menu for non-managed agent (agent1)
      await act(async () => {
        fireEvent.click(renderResult.getAllByTestId('agentActionsBtn')[0]);
      });

      // Navigate to "Security and removal" submenu
      await navigateToSubmenu('Security and removal');

      await waitFor(() => {
        expect(renderResult.queryByTestId('uninstallAgentMenuItem')).toBeInTheDocument();
      });

      expect(renderResult.queryByTestId('uninstall-command-flyout')).not.toBeInTheDocument();

      await act(async () => {
        fireEvent.click(renderResult.getByTestId('uninstallAgentMenuItem'));
      });

      expect(renderResult.queryByTestId('uninstall-command-flyout')).toBeInTheDocument();
    });
  });

  describe('Add / remove tags', () => {
    it('should close the agent actions menu when the tags popover closes', async () => {
      mockedSendGetAgentsForRq.mockResolvedValue({
        items: mapAgents(['agent1']),
        total: 1,
        statusSummary: { online: 1 },
      });
      mockedSendGetAgentStatus.mockResolvedValue({
        data: { results: { inactive: 0 }, totalInactive: 0 },
      });

      const renderer = createFleetTestRendererMock();
      let renderResult!: RenderResult;
      await act(async () => {
        renderResult = renderer.render(<AgentListPage />);
      });
      await waitFor(() => {
        expect(renderResult.queryByText('Showing 1 agent')).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(renderResult.getByTestId('agentActionsBtn'));
      });
      await act(async () => {
        fireEvent.click(renderResult.getByText('Add / remove tags'));
      });
      expect(renderResult.getByText('View agent')).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(renderResult.getByTestId('mockCloseTagsPopover'));
      });

      await waitFor(() => {
        expect(renderResult.queryByText('View agent')).not.toBeInTheDocument();
      });
      expect(renderResult.queryByTestId('mockCloseTagsPopover')).not.toBeInTheDocument();
    });
  });

  describe('Add collector flyout', () => {
    beforeEach(async () => {
      mockUpdateTableState.mockClear();
      mockedSendGetAgentsForRq.mockResolvedValue({
        items: [],
        total: 0,
        statusSummary: {},
      });
      mockedSendGetAgentStatus.mockResolvedValue({
        data: { results: { inactive: 0 }, totalInactive: 0 },
      });
    });

    it('filters the agent list to OPAMP collectors when "View connected collectors" is clicked', async () => {
      const renderer = createFleetTestRendererMock();
      let renderResult: RenderResult;

      await act(async () => {
        renderResult = renderer.render(<AgentListPage />);
      });

      // Open the Add Collector flyout
      await act(async () => {
        fireEvent.click(renderResult!.getByTestId('mockAddCollectorButton'));
      });

      await waitFor(() => {
        expect(renderResult!.getByTestId('addCollectorFlyout')).toBeInTheDocument();
      });

      // Click "View connected collectors"
      await act(async () => {
        fireEvent.click(renderResult!.getByTestId('mockViewCollectorsButton'));
      });

      // The flyout should close and the search state should be updated with the OPAMP filter
      expect(renderResult!.queryByTestId('addCollectorFlyout')).not.toBeInTheDocument();
      expect(mockUpdateTableState).toHaveBeenCalledWith(
        expect.objectContaining({ search: 'fleet-agents.type:OPAMP' })
      );
    });
  });
});
