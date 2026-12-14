/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, waitFor } from '@testing-library/react';

import { createFleetTestRendererMock } from '../../../../../../../mock';
import { sendGetAgentsForRq } from '../../../../../hooks';
import { useAgentVersionSummary } from '../../hooks/use_agent_version_summary';
import { groupAgentVersions } from '../../utils/group_agent_versions';

import { AgentVersionGroupedView } from '.';

jest.mock('../../hooks/use_agent_version_summary');
jest.mock('../../../../../hooks', () => ({
  ...jest.requireActual('../../../../../hooks'),
  sendGetAgentsForRq: jest.fn().mockResolvedValue({ items: [], total: 0 }),
}));

const mockedUseAgentVersionSummary = jest.mocked(useAgentVersionSummary);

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
    refetch: jest.fn(),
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
    const { getByTestId } = render();

    expect(getByTestId('agentVersionGroup-9.2')).toHaveTextContent('9.2.x');
    expect(getByTestId('agentVersionGroup-9.2')).toHaveTextContent('Latest');
    expect(getByTestId('agentVersionGroup-9.1')).toHaveTextContent('9.1.x');
    expect(getByTestId('agentVersionGroup-9.1')).toHaveTextContent('5 agents');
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

  it('loads the agents of a patch version only once it is opened', async () => {
    const { getByTestId, getByText } = render();

    expect(sendGetAgentsForRq).not.toHaveBeenCalled();

    // Expand all opens the minor groups, not the patch tables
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
