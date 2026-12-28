/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { ReactFlowProvider } from '@xyflow/react';
import React from 'react';
import { MAX_TYPES_PER_GROUP } from './constants';
import type { DiscoveryGraphCanvasProps } from './graph/canvas/graph_canvas';
import type { DiscoveryEdge, DiscoveryLayout, DiscoveryNode, KiNode } from './types';
import type { DiscoveryGraphNotice } from './graph/canvas/discovery_graph_notices';
import { DiscoveryGraphExplorer } from './discovery_graph_explorer';

const mockGoToFocus = jest.fn();
const mockFocusUp = jest.fn();
const mockRevealFromViewport = jest.fn();
const mockSelectKi = jest.fn();
const mockDeselectKi = jest.fn();
const mockUseDiscoveryFocus = jest.fn();
const mockUseDiscoveryKiNodes = jest.fn();
const mockUseSelectedKiNode = jest.fn();
const mockUseDiscoveryKiEdges = jest.fn();
const mockUseLinkedKi = jest.fn();
const mockUseFlyToLinkedKi = jest.fn();

type MockCanvasProps = DiscoveryGraphCanvasProps & {
  edges?: readonly DiscoveryEdge[];
  onKiSelect?: (kiNodeId: string) => void;
  onEdgeNavigate?: (edge: DiscoveryEdge) => void;
};

const mockDiscoveryGraphCanvas = jest.fn(
  ({ isLoading, canFocusUp, notices, renderedNodes }: MockCanvasProps) => (
    <div
      data-test-subj="mockDiscoveryGraphCanvas"
      data-loading={isLoading ? 'true' : 'false'}
      data-can-focus-up={canFocusUp ? 'true' : 'false'}
      data-rendered-count={renderedNodes.length}
      data-dimmed-ids={renderedNodes
        .filter(({ isDimmed }) => isDimmed)
        .map(({ node }) => node.id)
        .join(',')}
    >
      <div data-test-subj="mockCanvasNotices">{notices}</div>
    </div>
  )
);
const mockDiscoveryBreadcrumbs = jest.fn(
  ({
    layout,
    focus,
  }: {
    layout: DiscoveryLayout;
    focus: string | undefined;
    onFocusChange: (focus: string | undefined) => void;
  }) => (
    <div
      data-test-subj="mockDiscoveryBreadcrumbs"
      data-node-count={layout.nodes.length}
      data-focus={focus ?? ''}
    />
  )
);
const mockDiscoveryDetailsPanel = jest.fn(({ isLoading }: { isLoading: boolean }) => (
  <div data-test-subj="mockDiscoveryDetailsPanel" data-loading={isLoading ? 'true' : 'false'} />
));

jest.mock('./graph/canvas/graph_canvas', () => ({
  DiscoveryGraphCanvas: (props: MockCanvasProps) => mockDiscoveryGraphCanvas(props),
}));

jest.mock('./side_panel_layout', () => ({
  SidePanelLayout: ({ main, side }: { main: React.ReactNode; side: React.ReactNode }) => (
    <div>
      {main}
      {side}
    </div>
  ),
}));

jest.mock('./details/discovery_details_panel', () => ({
  DiscoveryDetailsPanel: (props: { isLoading: boolean }) => mockDiscoveryDetailsPanel(props),
}));

jest.mock('./graph/canvas/hover_card/discovery_hover_card_provider', () => ({
  DiscoveryHoverCardProvider: ({
    aiIndexId,
    layout: hoverCardLayout,
    children,
  }: {
    aiIndexId: string;
    layout: DiscoveryLayout;
    children: React.ReactNode;
  }) => (
    <div
      data-test-subj="mockDiscoveryHoverCardProvider"
      data-hover-card-ai-index-id={aiIndexId}
      data-hover-card-node-count={hoverCardLayout.nodes.length}
    >
      {children}
    </div>
  ),
}));

jest.mock('./graph/canvas/discovery_breadcrumbs', () => ({
  DiscoveryBreadcrumbs: (props: {
    layout: DiscoveryLayout;
    focus: string | undefined;
    onFocusChange: (focus: string | undefined) => void;
  }) => mockDiscoveryBreadcrumbs(props),
}));

const mockDiscoveryGraphNotices = jest.fn(({ notices }: { notices: readonly { id: string }[] }) => (
  <span data-test-subj="mockDiscoveryGraphNotices">{notices.map((n) => n.id).join(',')}</span>
));

jest.mock('./graph/canvas/discovery_graph_notices', () => ({
  DiscoveryGraphNotices: (props: { notices: readonly { id: string }[] }) =>
    mockDiscoveryGraphNotices(props),
}));

jest.mock('./hooks/use_discovery_focus', () => ({
  useDiscoveryFocus: (...args: Parameters<typeof mockUseDiscoveryFocus>) =>
    mockUseDiscoveryFocus(...args),
}));

jest.mock('./hooks/use_discovery_ki_nodes', () => ({
  useDiscoveryKiNodes: (...args: Parameters<typeof mockUseDiscoveryKiNodes>) =>
    mockUseDiscoveryKiNodes(...args),
}));

jest.mock('./hooks/use_selected_ki_node', () => ({
  useSelectedKiNode: (...args: Parameters<typeof mockUseSelectedKiNode>) =>
    mockUseSelectedKiNode(...args),
}));

jest.mock('./hooks/use_discovery_ki_edges', () => ({
  useDiscoveryKiEdges: (...args: Parameters<typeof mockUseDiscoveryKiEdges>) =>
    mockUseDiscoveryKiEdges(...args),
}));

jest.mock('./hooks/use_linked_ki', () => ({
  useLinkedKi: (...args: Parameters<typeof mockUseLinkedKi>) => mockUseLinkedKi(...args),
}));

jest.mock('./hooks/use_fly_to_linked_ki', () => ({
  useFlyToLinkedKi: (...args: Parameters<typeof mockUseFlyToLinkedKi>) =>
    mockUseFlyToLinkedKi(...args),
}));

const typeNode: DiscoveryNode = {
  id: 'type:playbook',
  level: 'type',
  groupId: 'fact',
  key: 'playbook',
  label: 'Playbook',
  count: 2,
  parentId: 'group:facts',
  cx: 100,
  cy: 200,
  r: 50,
};

const layout: DiscoveryLayout = {
  nodes: [typeNode],
  byId: new Map([[typeNode.id, typeNode]]),
};

const groupNode = (id: string): DiscoveryNode => ({
  id,
  level: 'group',
  groupId: 'fact',
  key: id,
  label: id,
  cx: 0,
  cy: 0,
  r: 100,
});

const typeNodesOf = (group: DiscoveryNode, count: number): DiscoveryNode[] =>
  Array.from({ length: count }, (_, index) => ({
    ...typeNode,
    id: `${group.id}:type-${index}`,
    parentId: group.id,
  }));

const cappedGroup = groupNode('group:capped');
const fittingGroup = groupNode('group:fitting');
const cappedTypeNodes = typeNodesOf(cappedGroup, MAX_TYPES_PER_GROUP);
const [cappedTypeNode] = cappedTypeNodes;
const groupsNodes = [
  cappedGroup,
  fittingGroup,
  ...cappedTypeNodes,
  ...typeNodesOf(fittingGroup, 1),
];

const groupsLayout: DiscoveryLayout = {
  nodes: groupsNodes,
  byId: new Map(groupsNodes.map((node) => [node.id, node])),
};

const emptyKiHookResult = {
  kiNodes: [],
  isPending: false,
  notices: [] as DiscoveryGraphNotice[],
};

const mockFocusHookResult = (focus: string | undefined) => ({
  focus,
  goToFocus: mockGoToFocus,
  focusUp: mockFocusUp,
  revealFromViewport: mockRevealFromViewport,
});

const renderExplorer = (
  notices?: readonly DiscoveryGraphNotice[],
  explorerLayout: DiscoveryLayout = layout,
  isLoading = false
) =>
  render(
    <I18nProvider>
      <ReactFlowProvider>
        <DiscoveryGraphExplorer
          aiIndexId="sample-ki"
          layout={explorerLayout}
          notices={notices}
          isLoading={isLoading}
        />
      </ReactFlowProvider>
    </I18nProvider>
  );

const defaultSelectionHook = () => ({
  selectedKiId: undefined,
  selectedKi: undefined,
  selectKi: mockSelectKi,
  deselectKi: mockDeselectKi,
});

const emptyLinkedKiHook = () => ({
  linkedTypeId: undefined,
  notices: [] as DiscoveryGraphNotice[],
});

describe('DiscoveryGraphExplorer', () => {
  beforeEach(() => {
    mockUseLinkedKi.mockReturnValue(emptyLinkedKiHook());
    mockUseSelectedKiNode.mockReturnValue(defaultSelectionHook());
    mockUseDiscoveryKiEdges.mockReturnValue({ edges: [], notices: [], isLoading: false });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('shows KI connection loading on the canvas while edges are loading', () => {
    mockUseDiscoveryFocus.mockReturnValue(mockFocusHookResult(typeNode.id));
    mockUseDiscoveryKiNodes.mockReturnValue(emptyKiHookResult);
    mockUseDiscoveryKiEdges.mockReturnValue({ edges: [], notices: [], isLoading: true });

    renderExplorer();

    expect(screen.getByTestId('mockDiscoveryGraphCanvas')).toHaveAttribute('data-loading', 'true');
  });

  it('passes layout loading to the canvas and details panel', () => {
    mockUseDiscoveryFocus.mockReturnValue(mockFocusHookResult(undefined));
    mockUseDiscoveryKiNodes.mockReturnValue(emptyKiHookResult);

    renderExplorer(undefined, layout, true);

    expect(screen.getByTestId('mockDiscoveryGraphCanvas')).toHaveAttribute('data-loading', 'true');
    expect(screen.getByTestId('mockDiscoveryDetailsPanel')).toHaveAttribute('data-loading', 'true');
  });

  it('passes ki pending loading only to the canvas', () => {
    mockUseDiscoveryFocus.mockReturnValue(mockFocusHookResult(typeNode.id));
    mockUseDiscoveryKiNodes.mockReturnValue({
      kiNodes: [],
      isPending: true,
      notices: [],
    });

    renderExplorer();

    expect(screen.getByTestId('mockDiscoveryGraphCanvas')).toHaveAttribute('data-loading', 'true');
    expect(screen.getByTestId('mockDiscoveryDetailsPanel')).toHaveAttribute(
      'data-loading',
      'false'
    );
  });

  it('passes isLoading and merged notices to the canvas', () => {
    mockUseDiscoveryFocus.mockReturnValue(mockFocusHookResult(typeNode.id));
    mockUseDiscoveryKiNodes.mockReturnValue({
      kiNodes: [],
      isPending: true,
      notices: [
        {
          id: 'kiListError',
          severity: 'danger',
          'data-test-subj': 'contextDiscoveryGraphKiListError',
          title: 'err',
        },
        {
          id: 'kiListCap',
          severity: 'warning',
          'data-test-subj': 'contextDiscoveryGraphKiListCap',
          title: 'cap',
        },
      ],
    });

    renderExplorer();

    const canvas = screen.getByTestId('mockDiscoveryGraphCanvas');
    expect(canvas).toHaveAttribute('data-loading', 'true');
    expect(screen.getByTestId('mockDiscoveryGraphNotices')).toHaveTextContent(
      'kiListError,kiListCap'
    );
    expect(mockUseDiscoveryKiNodes).toHaveBeenCalledWith('sample-ki', layout, typeNode.id);
  });

  it('merges prop notices before ki hook notices', () => {
    mockUseDiscoveryFocus.mockReturnValue(mockFocusHookResult(undefined));
    mockUseDiscoveryKiNodes.mockReturnValue({
      ...emptyKiHookResult,
      notices: [
        {
          id: 'kiListError',
          severity: 'danger',
          'data-test-subj': 'contextDiscoveryGraphKiListError',
          title: 'err',
        },
        {
          id: 'kiListCap',
          severity: 'warning',
          'data-test-subj': 'contextDiscoveryGraphKiListCap',
          title: 'cap',
        },
      ],
    });

    const typesTruncatedNotice: DiscoveryGraphNotice = {
      id: 'typesTruncated',
      severity: 'warning',
      'data-test-subj': 'contextDiscoveryGraphTypeCountsTruncated',
      title: 'truncated',
    };

    renderExplorer([typesTruncatedNotice]);

    expect(screen.getByTestId('mockDiscoveryGraphNotices')).toHaveTextContent(
      'typesTruncated,kiListError,kiListCap'
    );
  });

  it('merges linked KI notices after types capped and before ki hook notices', () => {
    mockUseDiscoveryFocus.mockReturnValue(mockFocusHookResult(cappedGroup.id));
    mockUseDiscoveryKiNodes.mockReturnValue({
      ...emptyKiHookResult,
      notices: [
        {
          id: 'kiListError',
          severity: 'danger',
          'data-test-subj': 'contextDiscoveryGraphKiListError',
          title: 'err',
        },
      ],
    });
    mockUseLinkedKi.mockReturnValue({
      linkedTypeId: undefined,
      notices: [
        {
          id: 'linkedKiError',
          severity: 'danger',
          'data-test-subj': 'contextDiscoveryGraphLinkedKiError',
          title: 'linked',
        },
      ],
    });
    mockUseDiscoveryKiEdges.mockReturnValue({
      edges: [],
      notices: [
        {
          id: 'kiConnectionsError',
          severity: 'danger',
          'data-test-subj': 'contextDiscoveryGraphKiConnectionsError',
          title: 'edges',
        },
      ],
      isLoading: false,
    });

    const propNotice: DiscoveryGraphNotice = {
      id: 'propNotice',
      severity: 'warning',
      'data-test-subj': 'prop',
      title: 'prop',
    };

    renderExplorer([propNotice], groupsLayout);

    expect(screen.getByTestId('mockDiscoveryGraphNotices')).toHaveTextContent(
      'propNotice,typesCapped,linkedKiError,kiListError,kiConnectionsError'
    );
  });

  it('merges ki edges hook notices after ki hook notices', () => {
    mockUseDiscoveryFocus.mockReturnValue(mockFocusHookResult(undefined));
    mockUseDiscoveryKiNodes.mockReturnValue({
      ...emptyKiHookResult,
      notices: [
        {
          id: 'kiListError',
          severity: 'danger',
          'data-test-subj': 'contextDiscoveryGraphKiListError',
          title: 'err',
        },
      ],
    });
    mockUseDiscoveryKiEdges.mockReturnValue({
      edges: [],
      notices: [
        {
          id: 'kiConnectionsError',
          severity: 'danger',
          'data-test-subj': 'contextDiscoveryGraphKiConnectionsError',
          title: 'Unable to load connections',
        },
      ],
      isLoading: false,
    });

    renderExplorer();

    expect(screen.getByTestId('mockDiscoveryGraphNotices')).toHaveTextContent(
      'kiListError,kiConnectionsError'
    );
  });

  describe('types capped notice', () => {
    const renderWithFocus = (focus: string | undefined) => {
      mockUseDiscoveryFocus.mockReturnValue(mockFocusHookResult(focus));
      mockUseDiscoveryKiNodes.mockReturnValue(emptyKiHookResult);
      renderExplorer(undefined, groupsLayout);
    };

    it('is hidden when nothing is focused', () => {
      renderWithFocus(undefined);
      expect(screen.getByTestId('mockDiscoveryGraphNotices')).toBeEmptyDOMElement();
    });

    it('is shown when a group with hidden types is focused', () => {
      renderWithFocus(cappedGroup.id);
      expect(screen.getByTestId('mockDiscoveryGraphNotices')).toHaveTextContent('typesCapped');
    });

    it('is shown when a type inside that group is focused', () => {
      renderWithFocus(cappedTypeNode.id);
      expect(screen.getByTestId('mockDiscoveryGraphNotices')).toHaveTextContent('typesCapped');
    });

    it('is hidden when the focused group has no hidden types', () => {
      renderWithFocus(fittingGroup.id);
      expect(screen.getByTestId('mockDiscoveryGraphNotices')).toBeEmptyDOMElement();
    });
  });

  it.each([
    { focus: typeNode.id, expectedCanFocusUp: 'true' },
    { focus: undefined, expectedCanFocusUp: 'false' },
  ])(
    'passes canFocusUp=$expectedCanFocusUp when focus is $focus',
    ({ focus, expectedCanFocusUp }) => {
      mockUseDiscoveryFocus.mockReturnValue(mockFocusHookResult(focus));
      mockUseDiscoveryKiNodes.mockReturnValue(emptyKiHookResult);

      renderExplorer();

      expect(screen.getByTestId('mockDiscoveryGraphCanvas')).toHaveAttribute(
        'data-can-focus-up',
        expectedCanFocusUp
      );
    }
  );

  it('dims unrelated KIs on the canvas when a KI is selected', () => {
    const kiFixture = (id: string): KiNode => ({
      id,
      level: 'ki',
      groupId: 'fact',
      key: `${id}-key`,
      label: id,
      parentId: typeNode.id,
      cx: 10,
      cy: 20,
      r: 15,
      dotR: 3,
      ki: { id: `${id}-doc` },
    });

    const sourceKi = kiFixture('ki:source');
    const connectedKi = kiFixture('ki:connected');
    const unrelatedKi = kiFixture('ki:unrelated');

    mockUseDiscoveryFocus.mockReturnValue(mockFocusHookResult(typeNode.id));
    mockUseDiscoveryKiNodes.mockReturnValue({
      ...emptyKiHookResult,
      kiNodes: [sourceKi, connectedKi, unrelatedKi],
    });
    mockUseSelectedKiNode.mockReturnValue({
      selectedKiId: sourceKi.ki.id,
      selectedKi: sourceKi,
      selectKi: mockSelectKi,
      deselectKi: mockDeselectKi,
    });
    mockUseDiscoveryKiEdges.mockReturnValue({
      edges: [
        {
          id: 'edge-1',
          sourceId: sourceKi.id,
          targetId: connectedKi.id,
          targetGroupId: 'fact',
          label: 'Ref',
          relation: 'about',
          count: 1,
          destination: { focusId: typeNode.id, kiNodeId: connectedKi.id },
        },
      ],
      notices: [],
      isLoading: false,
    });

    renderExplorer();

    expect(screen.getByTestId('mockDiscoveryGraphCanvas')).toHaveAttribute(
      'data-dimmed-ids',
      unrelatedKi.id
    );
  });

  it('passes onUserMove from revealFromViewport to the canvas', () => {
    mockUseDiscoveryFocus.mockReturnValue(mockFocusHookResult(typeNode.id));
    mockUseDiscoveryKiNodes.mockReturnValue(emptyKiHookResult);

    renderExplorer();

    expect(mockDiscoveryGraphCanvas).toHaveBeenCalledWith(
      expect.objectContaining({
        onUserMove: mockRevealFromViewport,
        onFocusChange: mockGoToFocus,
        onFocusUp: mockFocusUp,
        onKiSelect: mockSelectKi,
        onKiDeselect: mockDeselectKi,
      })
    );
  });

  const selectedKiFixture: KiNode = {
    id: 'ki:remote',
    level: 'ki',
    groupId: 'fact',
    key: 'remote-key',
    label: 'remote',
    parentId: typeNode.id,
    cx: 10,
    cy: 20,
    r: 15,
    dotR: 3,
    ki: { id: 'doc-remote' },
  };

  it.each([
    {
      caseName: 'the selected KI is drawn',
      selectedKi: selectedKiFixture,
      isPending: false,
      expectedLinkedKiLookupId: undefined,
      expectedIsShown: true,
    },
    {
      caseName: 'the selected KI is not drawn and the list is pending',
      selectedKi: undefined,
      isPending: true,
      expectedLinkedKiLookupId: undefined,
      expectedIsShown: false,
    },
    {
      caseName: 'the selected KI is not drawn and the list has loaded',
      selectedKi: undefined,
      isPending: false,
      expectedLinkedKiLookupId: 'doc-remote',
      expectedIsShown: false,
    },
  ])(
    'passes the right kiId to useLinkedKi when $caseName',
    ({ selectedKi, isPending, expectedLinkedKiLookupId, expectedIsShown }) => {
      mockUseDiscoveryFocus.mockReturnValue(mockFocusHookResult(typeNode.id));
      mockUseDiscoveryKiNodes.mockReturnValue({
        ...emptyKiHookResult,
        isPending,
        kiNodes: selectedKi === undefined ? [] : [selectedKi],
      });
      mockUseSelectedKiNode.mockReturnValue({
        selectedKiId: 'doc-remote',
        selectedKi,
        selectKi: mockSelectKi,
        deselectKi: mockDeselectKi,
      });
      mockUseLinkedKi.mockReturnValue({
        linkedTypeId: typeNode.id,
        notices: [],
      });

      renderExplorer();

      expect(mockUseLinkedKi).toHaveBeenCalledWith({
        aiIndexId: 'sample-ki',
        kiId: expectedLinkedKiLookupId,
        layout,
        focus: typeNode.id,
      });
      expect(mockUseFlyToLinkedKi).toHaveBeenCalledWith({
        kiId: 'doc-remote',
        linkedTypeId: typeNode.id,
        isShown: expectedIsShown,
        focus: typeNode.id,
        goToFocus: mockGoToFocus,
      });
    }
  );

  it('wraps the canvas in the hover card provider with the AI index and layout', () => {
    mockUseDiscoveryFocus.mockReturnValue(mockFocusHookResult(undefined));
    mockUseDiscoveryKiNodes.mockReturnValue(emptyKiHookResult);

    renderExplorer();

    const provider = screen.getByTestId('mockDiscoveryHoverCardProvider');
    expect(provider).toHaveAttribute('data-hover-card-ai-index-id', 'sample-ki');
    expect(provider).toHaveAttribute('data-hover-card-node-count', String(layout.nodes.length));
    expect(provider).toContainElement(screen.getByTestId('mockDiscoveryGraphCanvas'));
  });

  describe('edge navigation', () => {
    const sampleEdge = (
      focusId: string,
      kiNodeId: string | undefined,
      count = 1
    ): DiscoveryEdge => ({
      id: 'edge-1',
      sourceId: 'ki:source',
      targetId: 'ki:target',
      targetGroupId: 'fact',
      label: 'Ref',
      relation: 'about',
      count,
      destination: kiNodeId === undefined ? { focusId } : { focusId, kiNodeId },
    });

    const canvasEdgeNavigate = (): ((edge: DiscoveryEdge) => void) => {
      const lastCall = mockDiscoveryGraphCanvas.mock.calls.at(-1)?.[0];
      const navigate = lastCall?.onEdgeNavigate;
      if (navigate === undefined) {
        throw new Error('expected onEdgeNavigate on canvas');
      }
      return navigate;
    };

    it('focuses another type and selects the KI when the edge targets it', () => {
      mockUseDiscoveryFocus.mockReturnValue(mockFocusHookResult(typeNode.id));
      mockUseDiscoveryKiNodes.mockReturnValue(emptyKiHookResult);

      renderExplorer();

      canvasEdgeNavigate()(sampleEdge('type:other', 'ki:remote'));

      expect(mockGoToFocus).toHaveBeenCalledWith('type:other');
      expect(mockSelectKi).toHaveBeenCalledWith('ki:remote');
    });

    it('only selects the KI when the edge is within the current type focus', () => {
      mockUseDiscoveryFocus.mockReturnValue(mockFocusHookResult(typeNode.id));
      mockUseDiscoveryKiNodes.mockReturnValue(emptyKiHookResult);

      renderExplorer();

      canvasEdgeNavigate()(sampleEdge(typeNode.id, 'ki:local'));

      expect(mockGoToFocus).not.toHaveBeenCalled();
      expect(mockSelectKi).toHaveBeenCalledWith('ki:local');
    });

    it('focuses the target type without selecting a KI for a merged edge', () => {
      mockUseDiscoveryFocus.mockReturnValue(mockFocusHookResult(typeNode.id));
      mockUseDiscoveryKiNodes.mockReturnValue(emptyKiHookResult);

      renderExplorer();

      canvasEdgeNavigate()(sampleEdge('type:other', undefined, 2));

      expect(mockGoToFocus).toHaveBeenCalledWith('type:other');
      expect(mockSelectKi).not.toHaveBeenCalled();
    });
  });
});
