/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { useOnSelectionChange } from '@xyflow/react';
import { Graph, type EventNodeViewModel, type NodeProps } from '@kbn/cloud-security-posture-graph';
import { useHasGraphVisualizationLicense } from '../../../../common/hooks/use_has_graph_visualization_license';
import { useFlyoutApi } from '../../../../flyout_v2/use_flyout_api';
import { useRequesterPeople } from '../hooks/use_requester_people';
import type { ActionItem } from './action_model';
import { getActionNodeId } from './session_graph/build_session_graph';
import { SessionMap, SESSION_MAP_TEST_ID } from './session_map';

jest.mock('@xyflow/react', () => ({ useOnSelectionChange: jest.fn() }));
jest.mock('@kbn/cloud-security-posture-graph', () => ({
  Graph: jest.fn(({ children }) => <div>{children}</div>),
}));
jest.mock('../../../../common/hooks/use_has_graph_visualization_license');
jest.mock('../../../../flyout_v2/use_flyout_api');
jest.mock('../hooks/use_requester_people');

const openDocumentFlyoutFromIndexAsChild = jest.fn();
const openHostFlyoutAsChild = jest.fn();
const onSelectAction = jest.fn();
const first: ActionItem = {
  key: 'session-1|call-1',
  kind: 'tool_call',
  title: 'Ran first.sh',
  time: '2026-12-04T09:01:00.000Z',
  toolName: 'Bash',
  alerts: [],
  policyFindings: [],
  isMock: true,
};
const second: ActionItem = {
  ...first,
  key: 'session-1|call-2',
  title: 'Ran second.sh',
  sourceRecord: { index: 'logs-claude-code', id: 'doc-2' },
};
const props: React.ComponentProps<typeof SessionMap> = {
  session: {
    id: 'session-1',
    kind: 'conversation',
    agentName: 'claude_code',
    sources: ['claude_code'],
    start: '2026-12-04T09:00:00.000Z',
  },
  actions: [first, second],
  selectedActionKey: second.key,
  onSelectAction,
  scopeId: 'session-scope',
  partial: false,
};

describe('SessionMap', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useHasGraphVisualizationLicense).mockReturnValue(true);
    jest.mocked(useRequesterPeople).mockReturnValue({
      data: { installed: false, byAccount: new Map() },
    } as unknown as ReturnType<typeof useRequesterPeople>);
    jest.mocked(useFlyoutApi).mockReturnValue({
      openDocumentFlyoutFromIndexAsChild,
      openHostFlyoutAsChild,
    } as unknown as ReturnType<typeof useFlyoutApi>);
  });

  it('shows the requested action in focus, then all actions in the whole map', () => {
    render(<SessionMap {...props} />);
    expect(screen.getByTestId('aiSessionMapFocusedAction')).toHaveTextContent(second.title);
    expect(jest.mocked(Graph).mock.lastCall?.[0].nodes.map(({ id }) => id)).toEqual([
      'session',
      getActionNodeId(second.key),
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'View whole map' }));

    expect(jest.mocked(Graph).mock.lastCall?.[0].nodes.map(({ id }) => id)).toEqual([
      'session',
      getActionNodeId(first.key),
      getActionNodeId(second.key),
    ]);
    expect(screen.getByRole('button', { name: 'Focus on selected action' })).toBeInTheDocument();
  });

  it('selects the exact action from a node and opens the inspector source document', () => {
    render(<SessionMap {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'View whole map' }));
    const selectionHandler = jest.mocked(useOnSelectionChange).mock.lastCall?.[0].onChange;
    selectionHandler?.({
      nodes: [{ id: getActionNodeId(first.key), position: { x: 0, y: 0 }, data: {} }],
      edges: [],
    });
    expect(onSelectAction).toHaveBeenCalledWith(first.key);

    const node = jest
      .mocked(Graph)
      .mock.lastCall?.[0].nodes.find(
        ({ id }) => id === getActionNodeId(second.key)
      ) as EventNodeViewModel;
    const openRecord = node
      .toolbarItemsFn?.({ data: node } as NodeProps)
      .find(({ testSubject }) => testSubject === 'aiSessionMapOpenRecord');
    openRecord?.onClick();
    expect(onSelectAction).toHaveBeenLastCalledWith(second.key);
    expect(openDocumentFlyoutFromIndexAsChild).toHaveBeenCalledWith(
      {
        documentId: 'doc-2',
        indexName: 'logs-claude-code',
      },
      { useMainHistory: true }
    );
  });

  it('opens the host beside the map, as a child, and not in place of the flyout', () => {
    render(
      <SessionMap
        {...props}
        session={{ ...props.session, hostId: 'machine-id', hostName: 'ci-build-01' }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'View whole map' }));
    const host = jest.mocked(Graph).mock.lastCall?.[0].nodes.find(({ id }) => id === 'host');
    (host as { nodeClick?: () => void } | undefined)?.nodeClick?.();
    expect(openHostFlyoutAsChild).toHaveBeenCalledTimes(1);
    // one argument: no `useMainHistory`, so the flyout you were in stays
    expect(openHostFlyoutAsChild.mock.calls[0]).toHaveLength(1);
    expect(openHostFlyoutAsChild.mock.calls[0][0]).toMatchObject({ hostName: 'ci-build-01' });
  });

  it('marks partial reads and mock actions on the graph', () => {
    render(<SessionMap {...props} partial />);
    expect(screen.getByTestId(SESSION_MAP_TEST_ID)).toHaveTextContent('Mock data');
    expect(screen.getByTestId('aiSessionMapPartial')).toHaveTextContent('Partial source data');
  });

  it('uses the existing graph entitlement before drawing or looking up people', () => {
    jest.mocked(useHasGraphVisualizationLicense).mockReturnValue(false);
    render(<SessionMap {...props} />);
    expect(screen.queryByTestId(SESSION_MAP_TEST_ID)).not.toBeInTheDocument();
    expect(Graph).not.toHaveBeenCalled();
    expect(useRequesterPeople).not.toHaveBeenCalled();
  });
});
