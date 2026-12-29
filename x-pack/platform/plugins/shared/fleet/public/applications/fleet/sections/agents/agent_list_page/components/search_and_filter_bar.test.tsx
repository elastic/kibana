/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent } from '@testing-library/react';

import type { Agent } from '../../../../types';
import { createFleetTestRendererMock } from '../../../../../../mock';
import { ExperimentalFeaturesService } from '../../../../services';
import { useAuthz, useStartServices } from '../../../../hooks';

import { SearchAndFilterBar } from './search_and_filter_bar';

jest.mock('../../../../components', () => {
  return {
    SearchBar: () => <div />,
  };
});

jest.mock('../../../../hooks', () => {
  const actual = jest.requireActual('../../../../hooks');
  return {
    ...actual,
    useAuthz: jest.fn(actual.useAuthz),
    useStartServices: jest.fn(actual.useStartServices),
  };
});

jest.mock('../../../../../../hooks/use_locator', () => {
  return {
    useDashboardLocator: jest.fn().mockImplementation(() => {
      return {
        id: 'DASHBOARD_APP_LOCATOR',
        getRedirectUrl: jest.fn().mockReturnValue('app/dashboards#/view/elastic_agent-a0002'),
      };
    }),
  };
});

describe('SearchAndFilterBar', () => {
  beforeAll(() => {
    // @ts-ignore - prevents us needing to mock the entire service
    ExperimentalFeaturesService.init({});
  });

  function render(props: any) {
    const renderer = createFleetTestRendererMock();

    return renderer.render(<SearchAndFilterBar {...props} />);
  }

  it('should show no Actions button when no agent is selected', async () => {
    const selectedAgents: Agent[] = [];
    const props: any = {
      nAgentsInTable: 10,
      totalInactiveAgents: 2,
      totalManagedAgentIds: [],
      selectionMode: 'manual',
      currentQuery: '',
      selectedAgents,
      refreshAgents: () => undefined,
      agentsOnCurrentPage: [],
      tags: [],
      agentPolicies: [],
      selectedStatus: [],
      selectedTags: [],
      selectedAgentPolicies: [],
      showAgentActivityTour: {},
    };
    const results = render(props);
    expect(results.queryByTestId('agentBulkActionsButton')).toBeNull();
  });

  it('should show an Actions button when at least an agent is selected', async () => {
    const selectedAgents: Agent[] = [
      {
        id: 'Agent1',
        status: 'online',
        packages: ['system'],
        type: 'PERMANENT',
        active: true,
        enrolled_at: `${Date.now()}`,
        user_provided_metadata: {},
        local_metadata: {},
      },
    ];
    const props: any = {
      nAgentsInTable: 10,
      totalInactiveAgents: 2,
      totalManagedAgentIds: [],
      selectionMode: 'manual',
      currentQuery: '',
      selectedAgents,
      refreshAgents: () => undefined,
      agentsOnCurrentPage: [],
      tags: [],
      agentPolicies: [],
      selectedStatus: [],
      selectedTags: [],
      selectedAgentPolicies: [],
      showAgentActivityTour: {},
    };
    const results = render(props);
    expect(results.queryByTestId('agentBulkActionsButton')).not.toBeNull();
  });

  it('should show an Actions button when agents selected in query mode', async () => {
    const props: any = {
      nAgentsInTable: 10,
      totalInactiveAgents: 2,
      totalManagedAgentIds: [],
      selectionMode: 'query',
      currentQuery: '',
      selectedAgents: [],
      refreshAgents: () => undefined,
      agentsOnCurrentPage: [],
      tags: [],
      agentPolicies: [],
      selectedStatus: [],
      selectedTags: [],
      selectedAgentPolicies: [],
      showAgentActivityTour: {},
    };
    const results = render(props);
    expect(results.queryByTestId('agentBulkActionsButton')).not.toBeNull();
  });

  describe('Add menu', () => {
    const { useAuthz: actualUseAuthz, useStartServices: actualUseStartServices } =
      jest.requireActual('../../../../hooks');

    const baseProps: any = {
      nAgentsInTable: 10,
      totalInactiveAgents: 2,
      totalManagedAgentIds: [],
      selectionMode: 'manual',
      currentQuery: '',
      selectedAgents: [],
      refreshAgents: () => undefined,
      agentsOnCurrentPage: [],
      tags: [],
      agentPolicies: [],
      selectedStatus: [],
      selectedTags: [],
      selectedAgentPolicies: [],
      showAgentActivityTour: {},
    };

    function mockAuthzAndServerless({
      addAgents,
      addFleetServers,
      isServerlessEnabled,
    }: {
      addAgents: boolean;
      addFleetServers: boolean;
      isServerlessEnabled: boolean;
    }) {
      jest.mocked(useAuthz).mockImplementation(() => {
        const authz = actualUseAuthz();
        return { ...authz, fleet: { ...authz.fleet, addAgents, addFleetServers } };
      });
      jest.mocked(useStartServices).mockImplementation(() => ({
        ...actualUseStartServices(),
        cloud: { isServerlessEnabled },
      }));
    }

    function getMenuItems(results: ReturnType<typeof render>) {
      const menuButton = results.queryByTestId('addAgentMenuButton');
      if (!menuButton) {
        return null;
      }
      fireEvent.click(menuButton);
      return ['addFleetServerButton', 'addAgentButton', 'addCollectorButton'].filter(
        (testSubj) => results.queryByTestId(testSubj) !== null
      );
    }

    afterEach(() => {
      jest.mocked(useAuthz).mockImplementation(actualUseAuthz);
      jest.mocked(useStartServices).mockImplementation(actualUseStartServices);
    });

    it.each([
      {
        addAgents: true,
        addFleetServers: true,
        isServerlessEnabled: false,
        expected: ['addFleetServerButton', 'addAgentButton', 'addCollectorButton'],
      },
      {
        addAgents: true,
        addFleetServers: true,
        isServerlessEnabled: true,
        expected: ['addAgentButton', 'addCollectorButton'],
      },
      {
        addAgents: true,
        addFleetServers: false,
        isServerlessEnabled: false,
        expected: ['addAgentButton', 'addCollectorButton'],
      },
      {
        addAgents: false,
        addFleetServers: true,
        isServerlessEnabled: false,
        expected: ['addFleetServerButton'],
      },
      {
        addAgents: false,
        addFleetServers: true,
        isServerlessEnabled: true,
        expected: null,
      },
      {
        addAgents: false,
        addFleetServers: false,
        isServerlessEnabled: false,
        expected: null,
      },
    ])(
      'shows $expected when addAgents=$addAgents, addFleetServers=$addFleetServers, serverless=$isServerlessEnabled',
      ({ expected, ...authzAndServerless }) => {
        mockAuthzAndServerless(authzAndServerless);
        const results = render(baseProps);
        expect(getMenuItems(results)).toEqual(expected);
      }
    );
  });
});
