/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutHeader,
  EuiHorizontalRule,
  EuiIcon,
  EuiLoadingSpinner,
  EuiPanel,
  EuiPortal,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiOverflowScroll,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { TimeAwareMarkdown } from '@kbn/agentic-investigations-common';
import {
  Background,
  BackgroundVariant,
  ControlButton,
  Controls,
  MarkerType,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useReactFlow,
  useStore,
  type EdgeTypes,
  type NodeChange,
  type NodeMouseHandler,
  type NodeTypes,
  type ReactFlowState,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY } from '@kbn/agent-builder-browser';
import { SubjectList } from '../../subjects/attachments/subject_view';
import { HypothesisDetail, LikelyCause } from '../attachments/hypotheses_view';
import { ProposalDecision } from './proposal_decision';
import {
  ACTIONS_REVEAL_BATCH,
  buildHypothesisGraph,
  COLLAPSED_ACTIONS_LIMIT,
  getHypothesisNodeId,
  getPathToNode,
  HYPOTHESIS_TREE_NODE_IDS,
  rankHypotheses,
  type HypothesisTreeInput,
  type HypothesisTreeNodeData,
} from './build_hypothesis_graph';
import { layoutHypothesisGraph, type NodeSize } from './layout_hypothesis_graph';
import {
  HypothesisStatusBadge,
  HypothesisTreeActionsContext,
  HypothesisTreeNode,
  type HypothesisTreeFlowNode,
} from './hypothesis_tree_nodes';
import { HypothesisTreeEdge, type HypothesisTreeFlowEdge } from './hypothesis_tree_edge';
import {
  CLOSE_DETAILS_LABEL,
  FIT_VIEW_LABEL,
  HYPOTHESIS_TREE_TITLE,
  INVESTIGATING_LABEL,
  NEXT_HYPOTHESIS_LABEL,
  NODE_LABELS,
  PREVIOUS_HYPOTHESIS_LABEL,
  hypothesesAnalyzedLabel,
  hypothesisPositionLabel,
} from './translations';

const nodeTypes: NodeTypes = { hypothesisTree: HypothesisTreeNode };
const edgeTypes: EdgeTypes = { hypothesisTree: HypothesisTreeEdge };

const FIT_VIEW_OPTIONS = { padding: 0.08, maxZoom: 1, duration: 300 } as const;
const DETAIL_PANEL_WIDTH = 380;
/** Gap React Flow's `Panel` leaves between the detail panel and the canvas edge. */
const DETAIL_PANEL_MARGIN = 15;
const CENTRE_DURATION_MS = 300;
const DIMMED_EDGE_OPACITY = 0.25;
const HAPPY_EDGE_WIDTH = 1.75;
const SIDE_EDGE_WIDTH = 1.15;
const EDGE_MARKER_SIZE = 18;
/** Dots rather than dashes for the branches off the happy path. */
const SIDE_EDGE_DASH = '2 6';
/** Keeps the happy path on top where it shares a run with the branches beside it. */
const HAPPY_EDGE_Z_INDEX = 1;
/** Edges converging on these nodes share one run just above them. */
const FAN_IN_TARGETS: ReadonlySet<string> = new Set([
  HYPOTHESIS_TREE_NODE_IDS.conclusion,
  HYPOTHESIS_TREE_NODE_IDS.actions,
]);
/** How long the node that should take focus after the "+N more" chip is used waits to be shown. */
const HYPOTHESES_FOCUS_TIMEOUT_MS = 2000;

const selectCanvasWidth = ({ width }: ReactFlowState): number => width;
const selectCanvasHeight = ({ height }: ReactFlowState): number => height;

export interface HypothesisTreeFlyoutProps {
  input: HypothesisTreeInput;
  onClose: () => void;
}

const getDetailTitle = (data: HypothesisTreeNodeData): string => {
  switch (data.kind) {
    case 'trigger':
      return NODE_LABELS.trigger;
    case 'hypothesis':
      return data.hypothesis.candidate;
    case 'conclusion':
      return NODE_LABELS.conclusion;
    case 'actions':
      return NODE_LABELS.proposedAction;
    case 'hypotheses':
    case 'moreHypotheses':
      return '';
    default: {
      const exhaustive: never = data;
      throw new Error(`Unhandled hypothesis tree node: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const NodeDetail = ({
  investigationId,
  data,
  selectedActionIndex,
  isRunning,
}: {
  investigationId: string;
  data: HypothesisTreeNodeData;
  selectedActionIndex: number | null;
  isRunning: boolean;
}): React.ReactElement | null => {
  switch (data.kind) {
    case 'trigger':
      return data.subjects.length > 0 ? (
        <SubjectList subjects={[...data.subjects]} />
      ) : (
        <EuiText size="s">
          <p>{data.title}</p>
        </EuiText>
      );
    case 'hypothesis': {
      const { candidate, status, confidence, reason, checks, unknowns, evidence } = data.hypothesis;
      return (
        <>
          <EuiTitle size="s">
            <h3>{candidate}</h3>
          </EuiTitle>
          <EuiSpacer size="s" />
          <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
            <EuiFlexItem grow={false}>
              <HypothesisStatusBadge status={status} isRunning={isRunning} />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <LikelyCause confidence={confidence} />
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="l" />
          <HypothesisDetail
            reason={reason}
            checks={checks}
            unknowns={unknowns}
            evidence={evidence}
          />
        </>
      );
    }
    case 'conclusion':
      return <TimeAwareMarkdown textSize="s">{data.conclusion}</TimeAwareMarkdown>;
    case 'actions': {
      const { id } = data.proposals[Math.min(selectedActionIndex ?? 0, data.proposals.length - 1)];
      return <ProposalDecision key={id} investigationId={investigationId} proposalId={id} />;
    }
    case 'hypotheses':
    case 'moreHypotheses':
      return null;
    default: {
      const exhaustive: never = data;
      throw new Error(`Unhandled hypothesis tree node: ${JSON.stringify(exhaustive)}`);
    }
  }
};

/** "‹ Hypothesis 2 of 6 ›": steps through the hypotheses in the order the tree draws them. */
const HypothesisPager = ({
  position,
  total,
  onSelect,
}: {
  /** From 1. */
  position: number;
  total: number;
  onSelect: (position: number) => void;
}): React.ReactElement => (
  <EuiFlexGroup
    alignItems="center"
    gutterSize="xs"
    responsive={false}
    data-test-subj="investigationHypothesisTreeDetailPager"
  >
    <EuiFlexItem grow={false}>
      <EuiToolTip content={PREVIOUS_HYPOTHESIS_LABEL} disableScreenReaderOutput>
        <EuiButtonIcon
          iconType="chevronSingleLeft"
          color="text"
          aria-label={PREVIOUS_HYPOTHESIS_LABEL}
          isDisabled={position <= 1}
          onClick={() => onSelect(position - 1)}
          data-test-subj="investigationHypothesisTreeDetailPrevious"
        />
      </EuiToolTip>
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiText size="s">{hypothesisPositionLabel(position, total)}</EuiText>
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiToolTip content={NEXT_HYPOTHESIS_LABEL} disableScreenReaderOutput>
        <EuiButtonIcon
          iconType="chevronSingleRight"
          color="text"
          aria-label={NEXT_HYPOTHESIS_LABEL}
          isDisabled={position >= total}
          onClick={() => onSelect(position + 1)}
          data-test-subj="investigationHypothesisTreeDetailNext"
        />
      </EuiToolTip>
    </EuiFlexItem>
  </EuiFlexGroup>
);

const HypothesisTreeCanvas = ({ input }: { input: HypothesisTreeInput }): React.ReactElement => {
  const { euiTheme, colorMode } = useEuiTheme();
  const detailBodyScroll = useEuiOverflowScroll('y');
  const { fitView, getViewport, getZoom, setCenter } = useReactFlow();
  const canvasWidth = useStore(selectCanvasWidth);
  const canvasHeight = useStore(selectCanvasHeight);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedActionIndex, setSelectedActionIndex] = useState<number | null>(null);
  const [measuredSizes, setMeasuredSizes] = useState<Record<string, NodeSize>>({});
  const [isHypothesesHidden, setIsHypothesesHidden] = useState(false);
  const [isHypothesesExpanded, setIsHypothesesExpanded] = useState(false);
  const [actionsShownCount, setActionsShownCount] = useState(COLLAPSED_ACTIONS_LIMIT);
  const [nodes, setNodes, onNodesChange] = useNodesState<HypothesisTreeFlowNode>([]);
  const { isRunning } = input;

  const graph = useMemo(
    () =>
      buildHypothesisGraph(input, { isHypothesesHidden, isHypothesesExpanded, actionsShownCount }),
    [input, isHypothesesHidden, isHypothesesExpanded, actionsShownCount]
  );
  const positioned = useMemo(
    () => layoutHypothesisGraph(graph, measuredSizes),
    [graph, measuredSizes]
  );

  const selectedNode = graph.nodes.find(({ id }) => id === selectedNodeId);
  const selectedPath = useMemo(
    () => (selectedNode ? getPathToNode(graph.edges, selectedNode.id) : undefined),
    [graph.edges, selectedNode]
  );

  // A live update can drop the open node, for example by ranking a hypothesis out of the folded
  // row, so expanding the row again must not bring its details back.
  useEffect(() => {
    if (selectedNodeId !== null && selectedNode === undefined) {
      setSelectedNodeId(null);
      setSelectedActionIndex(null);
    }
  }, [selectedNode, selectedNodeId]);

  useEffect(() => {
    // Spread the previous node so React Flow keeps its measured size instead of re-measuring.
    setNodes((previous) => {
      const previousById = new Map(previous.map((node) => [node.id, node]));
      return positioned.map(({ id, data, position }) => ({
        ...previousById.get(id),
        id,
        type: 'hypothesisTree' as const,
        position,
        draggable: false,
        connectable: false,
        data: {
          ...data,
          isSelected: id === selectedNode?.id,
          isDimmed: selectedPath !== undefined && !selectedPath.nodeIds.has(id),
          isRunning,
          selectedActionIndex:
            id === HYPOTHESIS_TREE_NODE_IDS.actions && id === selectedNode?.id
              ? selectedActionIndex
              : null,
        },
      }));
    });
  }, [isRunning, positioned, selectedActionIndex, selectedNode?.id, selectedPath, setNodes]);

  const happyEdgeColor = euiTheme.colors.borderStrongText;
  // Between the subdued border and the strong text border: readable, but lighter than the path.
  const sideEdgeColor = `color-mix(in srgb, ${euiTheme.colors.borderBaseSubdued} 65%, ${euiTheme.colors.borderStrongText})`;
  const edges = useMemo<HypothesisTreeFlowEdge[]>(
    () =>
      graph.edges.map(({ id, source, target, isHappyPath }) => {
        const isOffPath = selectedPath !== undefined && !selectedPath.edgeIds.has(id);
        const stroke = isHappyPath ? happyEdgeColor : sideEdgeColor;
        return {
          id,
          source,
          target,
          type: 'hypothesisTree',
          // While the agent runs, every edge flows; once it is done, the branches are dotted.
          animated: isRunning,
          zIndex: isHappyPath ? HAPPY_EDGE_Z_INDEX : 0,
          data: { busAnchor: FAN_IN_TARGETS.has(target) ? 'target' : 'source' },
          style: {
            stroke,
            strokeWidth: isHappyPath ? HAPPY_EDGE_WIDTH : SIDE_EDGE_WIDTH,
            strokeLinecap: 'round',
            ...(!isHappyPath && !isRunning && { strokeDasharray: SIDE_EDGE_DASH }),
            opacity: isOffPath ? DIMMED_EDGE_OPACITY : 1,
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: stroke,
            width: EDGE_MARKER_SIZE,
            height: EDGE_MARKER_SIZE,
            markerUnits: 'userSpaceOnUse',
          },
        };
      }),
    [graph.edges, happyEdgeColor, isRunning, selectedPath, sideEdgeColor]
  );

  const handleNodesChange = useCallback(
    (changes: Array<NodeChange<HypothesisTreeFlowNode>>) => {
      onNodesChange(changes);
      const measured: Record<string, NodeSize> = {};
      changes.forEach((change) => {
        if (change.type === 'dimensions' && change.dimensions) {
          measured[change.id] = change.dimensions;
        }
      });
      if (Object.keys(measured).length === 0) {
        return;
      }
      setMeasuredSizes((previous) =>
        Object.entries(measured).every(
          ([id, { width, height }]) =>
            Math.abs((previous[id]?.width ?? 0) - width) < 1 &&
            Math.abs((previous[id]?.height ?? 0) - height) < 1
        )
          ? previous
          : { ...previous, ...measured }
      );
    },
    [onNodesChange]
  );

  const layoutKey = `${graph.nodes.map(({ id }) => id).join('|')}#${JSON.stringify(measuredSizes)}`;
  const fitAll = useCallback(() => void fitView(FIT_VIEW_OPTIONS), [fitView]);

  /** Returns false when the node is no longer in the tree. */
  const centreOnNode = useCallback(
    (
      nodeId: string,
      {
        keepBottomInView = false,
        isBesidePanel = true,
      }: { keepBottomInView?: boolean; isBesidePanel?: boolean } = {}
    ): boolean => {
      const node = positioned.find(({ id }) => id === nodeId);
      if (!node) {
        return false;
      }
      const zoom = getZoom();
      const { height } = node;
      // The detail panel overlays the left of the canvas, so centre in the strip to its right when
      // the canvas is wide enough to leave one; otherwise centre on the whole canvas.
      const panelSpace = DETAIL_PANEL_WIDTH + DETAIL_PANEL_MARGIN;
      const hasFreeStrip = canvasWidth - panelSpace >= node.width * zoom + DETAIL_PANEL_MARGIN * 2;
      const detailPanelOffset = isBesidePanel && hasFreeStrip ? panelSpace / 2 / zoom : 0;
      // A node taller than the canvas is aligned to its bottom, where its Show more button is.
      const bottomAlignedY =
        node.position.y + height + DETAIL_PANEL_MARGIN / zoom - canvasHeight / 2 / zoom;
      const centreY = node.position.y + height / 2;
      void setCenter(
        node.position.x + node.width / 2 - detailPanelOffset,
        keepBottomInView ? Math.max(centreY, bottomAlignedY) : centreY,
        { zoom, duration: CENTRE_DURATION_MS }
      );
      return true;
    },
    [canvasHeight, canvasWidth, getZoom, positioned, setCenter]
  );
  const centreOnNodeRef = useRef(centreOnNode);
  centreOnNodeRef.current = centreOnNode;

  /** Whether the node is wholly inside the canvas; a node that is gone counts as in view. */
  const isNodeInView = useCallback(
    (nodeId: string): boolean => {
      const node = positioned.find(({ id }) => id === nodeId);
      if (!node) {
        return true;
      }
      const { x, y, zoom } = getViewport();
      const left = x + node.position.x * zoom;
      const top = y + node.position.y * zoom;
      return (
        left >= 0 &&
        top >= 0 &&
        left + node.width * zoom <= canvasWidth &&
        top + node.height * zoom <= canvasHeight
      );
    },
    [canvasHeight, canvasWidth, getViewport, positioned]
  );
  const isNodeInViewRef = useRef(isNodeInView);
  isNodeInViewRef.current = isNodeInView;

  /**
   * The fold toggled while the detail panel is open. Fitting the whole tree would put it
   * under the panel, so the canvas centres it beside the panel instead.
   */
  const toggledFoldIdRef = useRef<string | null>(null);
  /**
   * The node a toggle made the user's next stop while no panel is open: the hypothesis that took
   * focus, or the actions whose toggles sit at their bottom. The canvas still fits the whole tree,
   * then centres this node when the fit, held back by the minimum zoom, leaves it out of view.
   */
  const keepInViewIdRef = useRef<string | null>(null);

  const keepNodeInView = useCallback((nodeId: string, isPanelOpen: boolean) => {
    toggledFoldIdRef.current = isPanelOpen ? nodeId : null;
    keepInViewIdRef.current = isPanelOpen ? null : nodeId;
  }, []);

  useEffect(() => {
    // Waits for React Flow to measure the new nodes before fitting them. Also refits when the
    // flyout is resized, so no node is left out of view.
    const toggledFoldId = toggledFoldIdRef.current;
    if (
      toggledFoldId !== null &&
      centreOnNodeRef.current(toggledFoldId, {
        keepBottomInView: toggledFoldId === HYPOTHESIS_TREE_NODE_IDS.actions,
      })
    ) {
      return;
    }
    // An update can remove the fold, for example when the row gets too short to fold.
    toggledFoldIdRef.current = null;
    const keepInViewId = keepInViewIdRef.current;
    void fitView(FIT_VIEW_OPTIONS).then(() => {
      if (
        keepInViewId === null ||
        keepInViewIdRef.current !== keepInViewId ||
        isNodeInViewRef.current(keepInViewId)
      ) {
        return;
      }
      centreOnNodeRef.current(keepInViewId, {
        keepBottomInView: keepInViewId === HYPOTHESIS_TREE_NODE_IDS.actions,
        isBesidePanel: false,
      });
    });
  }, [layoutKey, canvasWidth, canvasHeight, fitView]);

  // Selecting a node centres it beside the detail panel; closing the panel shows the whole tree again.
  const clearSelection = useCallback(() => {
    toggledFoldIdRef.current = null;
    keepInViewIdRef.current = null;
    if (selectedNodeId === null) {
      return;
    }
    setSelectedNodeId(null);
    setSelectedActionIndex(null);
    void fitView(FIT_VIEW_OPTIONS);
  }, [fitView, selectedNodeId]);

  // Expanding the row removes the "+N more" chip, so focus moves on to the first hypothesis it
  // revealed.
  const hypothesesFocusTargetRef = useRef<string | null>(null);
  const hypothesesFocusTimeoutRef = useRef<ReturnType<typeof setTimeout>>();
  const isHypothesesFocusTarget = useCallback(
    (nodeId: string): boolean => hypothesesFocusTargetRef.current === nodeId,
    []
  );
  const clearHypothesesFocusTarget = useCallback(() => {
    clearTimeout(hypothesesFocusTimeoutRef.current);
    hypothesesFocusTargetRef.current = null;
  }, []);
  // A request the target never took, for example because it was removed before React Flow showed
  // it, must not steal focus when a later update brings the same node back.
  const setHypothesesFocusTarget = useCallback(
    (nodeId: string | null) => {
      clearHypothesesFocusTarget();
      hypothesesFocusTargetRef.current = nodeId;
      hypothesesFocusTimeoutRef.current = setTimeout(
        clearHypothesesFocusTarget,
        HYPOTHESES_FOCUS_TIMEOUT_MS
      );
    },
    [clearHypothesesFocusTarget]
  );
  useEffect(() => clearHypothesesFocusTarget, [clearHypothesesFocusTarget]);

  // Hiding the row also folds it, so showing it again starts from its top hypotheses.
  const toggleHypotheses = useCallback(() => {
    const isHidingOpenHypothesis =
      !isHypothesesHidden &&
      graph.nodes.some(({ id, data }) => id === selectedNodeId && data.kind === 'hypothesis');
    if (isHidingOpenHypothesis) {
      clearSelection();
    } else {
      keepNodeInView(HYPOTHESIS_TREE_NODE_IDS.hypotheses, selectedNodeId !== null);
    }
    clearHypothesesFocusTarget();
    setIsHypothesesHidden(!isHypothesesHidden);
    setIsHypothesesExpanded(false);
  }, [
    clearHypothesesFocusTarget,
    clearSelection,
    graph.nodes,
    isHypothesesHidden,
    keepNodeInView,
    selectedNodeId,
  ]);

  const expandHypotheses = useCallback(() => {
    const focusTargetId =
      buildHypothesisGraph(input, { isHypothesesExpanded: true }).nodes.find(
        ({ id, data }) =>
          data.kind === 'hypothesis' && !graph.nodes.some((shown) => shown.id === id)
      )?.id ?? null;
    // Keep the node that takes focus in view.
    keepNodeInView(focusTargetId ?? HYPOTHESIS_TREE_NODE_IDS.hypotheses, selectedNodeId !== null);
    setHypothesesFocusTarget(focusTargetId);
    setIsHypothesesExpanded(true);
  }, [graph.nodes, input, keepNodeInView, selectedNodeId, setHypothesesFocusTarget]);

  const showMoreActions = useCallback(() => {
    const actions = graph.nodes.find(({ data }) => data.kind === 'actions')?.data;
    if (actions?.kind !== 'actions') {
      return;
    }
    keepNodeInView(HYPOTHESIS_TREE_NODE_IDS.actions, selectedNodeId !== null);
    setActionsShownCount(actions.shownCount + ACTIONS_REVEAL_BATCH);
  }, [graph.nodes, keepNodeInView, selectedNodeId]);

  const showFewerActions = useCallback(() => {
    const isFoldingOpenAction =
      selectedNodeId === HYPOTHESIS_TREE_NODE_IDS.actions &&
      (selectedActionIndex ?? 0) >= COLLAPSED_ACTIONS_LIMIT;
    if (isFoldingOpenAction) {
      clearSelection();
    }
    keepNodeInView(
      HYPOTHESIS_TREE_NODE_IDS.actions,
      selectedNodeId !== null && !isFoldingOpenAction
    );
    setActionsShownCount(COLLAPSED_ACTIONS_LIMIT);
  }, [clearSelection, keepNodeInView, selectedActionIndex, selectedNodeId]);

  /**
   * Opens a node's detail panel and centres the node beside it. A node not drawn yet, such as a
   * hypothesis in a folded row the caller is unfolding, is centred by the layout effect once drawn.
   */
  const openNode = useCallback(
    (id: string, actionIndex: number | null) => {
      const isDrawn = graph.nodes.some((node) => node.id === id);
      toggledFoldIdRef.current = isDrawn ? null : id;
      keepInViewIdRef.current = null;
      setSelectedNodeId(id);
      setSelectedActionIndex(actionIndex);
      if (isDrawn) {
        centreOnNode(id);
      }
    },
    [centreOnNode, graph.nodes]
  );

  const selectNode = useCallback(
    (id: string) => {
      const node = graph.nodes.find((candidate) => candidate.id === id);
      if (!node) {
        return;
      }
      // The chips only toggle the row below them.
      if (node.data.kind === 'hypotheses') {
        if (node.data.total > 0) {
          toggleHypotheses();
        }
        return;
      }
      if (node.data.kind === 'moreHypotheses') {
        expandHypotheses();
        return;
      }
      if (selectedNodeId === id) {
        clearSelection();
        return;
      }
      openNode(id, node.data.kind === 'actions' ? 0 : null);
    },
    [clearSelection, expandHypotheses, graph.nodes, openNode, selectedNodeId, toggleHypotheses]
  );

  /** The hypotheses in the order the tree draws them, which the detail panel's pager follows. */
  const rankedHypotheses = useMemo(() => rankHypotheses(input.hypotheses), [input.hypotheses]);

  /** Opens a hypothesis's details from the pager, unfolding the row when it is folded away. */
  const selectHypothesis = useCallback(
    (index: number) => {
      const id = getHypothesisNodeId(index);
      if (!graph.nodes.some((node) => node.id === id)) {
        setIsHypothesesExpanded(true);
      }
      openNode(id, null);
    },
    [graph.nodes, openNode]
  );

  const handleNodeClick: NodeMouseHandler<HypothesisTreeFlowNode> = useCallback(
    (_, { id }) => selectNode(id),
    [selectNode]
  );

  const actionsContext = useMemo(
    () => ({
      onSelectNode: selectNode,
      onSelectAction: (index: number) => {
        if (selectedNodeId === HYPOTHESIS_TREE_NODE_IDS.actions && selectedActionIndex === index) {
          clearSelection();
          return;
        }
        if (selectedNodeId !== HYPOTHESIS_TREE_NODE_IDS.actions) {
          toggledFoldIdRef.current = null;
          keepInViewIdRef.current = null;
          centreOnNode(HYPOTHESIS_TREE_NODE_IDS.actions);
        }
        setSelectedNodeId(HYPOTHESIS_TREE_NODE_IDS.actions);
        setSelectedActionIndex(index);
      },
      onShowMoreActions: showMoreActions,
      onShowFewerActions: showFewerActions,
      onToggleHypotheses: toggleHypotheses,
      onExpandHypotheses: expandHypotheses,
      isHypothesesFocusTarget,
      onHypothesesFocusTargetFocused: clearHypothesesFocusTarget,
    }),
    [
      centreOnNode,
      clearHypothesesFocusTarget,
      clearSelection,
      expandHypotheses,
      isHypothesesFocusTarget,
      selectNode,
      selectedActionIndex,
      selectedNodeId,
      showFewerActions,
      showMoreActions,
      toggleHypotheses,
    ]
  );

  return (
    <HypothesisTreeActionsContext.Provider value={actionsContext}>
      <ReactFlow<HypothesisTreeFlowNode, HypothesisTreeFlowEdge>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={handleNodesChange}
        onNodeClick={handleNodeClick}
        onPaneClick={clearSelection}
        nodesDraggable={false}
        nodesConnectable={false}
        // The nodes that open details are buttons themselves, so React Flow's own focusable node
        // wrapper would only add a second tab stop that Enter and Space do nothing on.
        nodesFocusable={false}
        elementsSelectable={false}
        minZoom={0.2}
        maxZoom={1}
        colorMode={colorMode === 'DARK' ? 'dark' : 'light'}
        proOptions={{ hideAttribution: true }}
        data-test-subj="investigationHypothesisTreeCanvas"
      >
        <Background
          variant={BackgroundVariant.Dots}
          bgColor={euiTheme.colors.backgroundBaseSubdued}
          color={euiTheme.colors.borderBaseProminent}
          gap={16}
          size={1}
        />
        <Controls showInteractive={false} showFitView={false} position="bottom-right">
          <ControlButton
            onClick={fitAll}
            title={FIT_VIEW_LABEL}
            aria-label={FIT_VIEW_LABEL}
            data-test-subj="investigationHypothesisTreeFitView"
          >
            <EuiIcon type="bullseye" size="s" aria-hidden={true} />
          </ControlButton>
        </Controls>
        {isRunning && (
          <Panel position="top-right">
            <EuiPanel paddingSize="s" hasShadow={false} hasBorder>
              <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiLoadingSpinner size="s" />
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiText size="xs">{INVESTIGATING_LABEL}</EuiText>
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiPanel>
          </Panel>
        )}
        {selectedNode && selectedNode.data.kind !== 'hypotheses' && (
          <Panel position="top-left">
            <EuiPanel
              hasShadow
              paddingSize="m"
              data-test-subj="investigationHypothesisTreeDetail"
              css={css`
                display: flex;
                flex-direction: column;
                width: ${DETAIL_PANEL_WIDTH}px;
                max-height: calc(100vh - ${euiTheme.size.xxxxl} * 4);
              `}
            >
              <EuiFlexGroup
                alignItems={selectedNode.data.kind === 'hypothesis' ? 'center' : 'flexStart'}
                gutterSize="s"
                responsive={false}
              >
                <EuiFlexItem>
                  {selectedNode.data.kind === 'hypothesis' ? (
                    <HypothesisPager
                      position={rankedHypotheses.indexOf(selectedNode.data.index) + 1}
                      total={rankedHypotheses.length}
                      onSelect={(position) => selectHypothesis(rankedHypotheses[position - 1])}
                    />
                  ) : (
                    <EuiTitle size="xs">
                      <h3>{getDetailTitle(selectedNode.data)}</h3>
                    </EuiTitle>
                  )}
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiToolTip content={CLOSE_DETAILS_LABEL} disableScreenReaderOutput>
                    <EuiButtonIcon
                      iconType="cross"
                      color="text"
                      aria-label={CLOSE_DETAILS_LABEL}
                      onClick={clearSelection}
                      data-test-subj="investigationHypothesisTreeDetailClose"
                    />
                  </EuiToolTip>
                </EuiFlexItem>
              </EuiFlexGroup>
              {selectedNode.data.kind === 'hypothesis' ? (
                <EuiHorizontalRule margin="s" />
              ) : (
                <EuiSpacer size="s" />
              )}
              {/* The body scrolls, not the panel, so the panel's border and the header stay put. */}
              <div
                css={css`
                  ${detailBodyScroll}
                  min-height: 0;
                `}
                data-test-subj="investigationHypothesisTreeDetailBody"
              >
                <NodeDetail
                  investigationId={input.id}
                  data={selectedNode.data}
                  selectedActionIndex={selectedActionIndex}
                  isRunning={isRunning}
                />
              </div>
            </EuiPanel>
          </Panel>
        )}
      </ReactFlow>
    </HypothesisTreeActionsContext.Provider>
  );
};

/**
 * Returns focus to the element that opened the flyout when it closes with focus stranded on
 * `<body>`. With `ownFocus={false}`, the first outside click disables EUI's focus trap for good,
 * and EUI only returns focus itself for push flyouts (elastic/eui#10448). Does nothing when the
 * element is gone, for example when the whole flyout session closes.
 */
const useReturnFocusOnClose = (): void => {
  const triggerRef = useRef<Element | null>(document.activeElement);
  useEffect(
    () => () => {
      const trigger = triggerRef.current;
      // Waits for whatever closes with the flyout, such as the Back button it holds, to unmount.
      setTimeout(() => {
        const { activeElement } = document;
        const isStranded =
          !activeElement || activeElement === document.body || !activeElement.isConnected;
        if (isStranded && trigger instanceof HTMLElement && trigger.isConnected) {
          trigger.focus();
        }
      });
    },
    []
  );
};

/**
 * Draws the investigation as a hypothesis tree in an overlay flyout. It opens as a new main flyout
 * in the conversation details flyout's history group, so the flyout menu offers Back to it, and
 * without a mask it leaves the page behind it readable and usable.
 */
export const HypothesisTreeFlyout = ({
  input,
  onClose,
}: HypothesisTreeFlyoutProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  useReturnFocusOnClose();
  const titleId = useGeneratedHtmlId({ prefix: 'investigationHypothesisTreeTitle' });

  return (
    // Rendered from inside the conversation details flyout, whose transformed body would otherwise
    // contain this fixed-position flyout.
    <EuiPortal>
      <EuiFlyout
        onClose={onClose}
        aria-labelledby={titleId}
        data-test-subj="investigationHypothesisTreeFlyout"
        session="start"
        historyKey={CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY}
        flyoutMenuProps={{ title: HYPOTHESIS_TREE_TITLE, hideTitle: true }}
        type="overlay"
        // No mask, so the investigation and chat behind the tree stay readable and usable. Outside
        // clicks must not close it: the tree shares a flyout session with the investigation, so
        // closing it would close the investigation too.
        ownFocus={false}
        outsideClickCloses={false}
        size="m"
        resizable
      >
        <EuiFlyoutHeader>
          <EuiTitle size="s">
            <h2 id={titleId}>{HYPOTHESIS_TREE_TITLE}</h2>
          </EuiTitle>
          <EuiText size="xs" color="subdued">
            {hypothesesAnalyzedLabel(input.hypotheses.length)}
          </EuiText>
        </EuiFlyoutHeader>
        <div
          css={css`
            flex: 1 1 auto;
            min-block-size: 0;
            position: relative;
            margin: ${euiTheme.size.base};
            border: ${euiTheme.border.thin};
            border-radius: ${euiTheme.border.radius.medium};
            overflow: hidden;
          `}
        >
          <ReactFlowProvider>
            <HypothesisTreeCanvas input={input} />
          </ReactFlowProvider>
        </div>
      </EuiFlyout>
    </EuiPortal>
  );
};
