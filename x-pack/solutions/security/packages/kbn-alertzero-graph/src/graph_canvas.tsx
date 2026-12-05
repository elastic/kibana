/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import {
  Background,
  Handle,
  Panel,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  useReactFlow,
} from '@xyflow/react';
import type { Edge, FitViewOptions, Node, NodeProps, NodeTypes } from '@xyflow/react';
import { css } from '@emotion/react';
import { EuiScreenReaderOnly, useEuiTheme, useGeneratedHtmlId } from '@elastic/eui';
import { isEqual, mapValues } from 'lodash';
import { Controls } from './controls';
import { DefaultEdge } from './default_edge';
import type { DefaultEdgeData } from './default_edge';
import { SvgDefsMarker } from './edge_markers';
import { getAsideAnchors } from './aside_nodes';
import { GRID_SIZE, PATH_EDGE_Z_INDEX } from './constants';
import { getFitAllOptions, getInitialFitOptions } from './fit_view_options';
import { layoutGraph } from './layout_graph';
import { Minimap } from './minimap';
import type {
  CanvasDirection,
  CanvasEdge,
  CanvasFocusTarget,
  CanvasNode,
  CanvasNodeSize,
} from './types';
import { useFocusTargets } from './use_focus_targets';
import type { FocusRequest } from './use_focus_targets';

import '@xyflow/react/dist/style.css';

export interface GraphCanvasProps {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  /** Component to render for each `CanvasNode.type`. Keep the object referentially stable. */
  nodeTypes: Record<string, React.ComponentType<NodeProps>>;
  /** Size reserved for a node by the layout. */
  getNodeSize: (node: CanvasNode) => CanvasNodeSize;
  direction?: CanvasDirection;
  /** Space between ranks used by the layout; defaults to the package's own spacing. */
  rankSeparation?: number;
  /** When false the canvas is a static, non-focusable view with no controls. Defaults to true. */
  interactive?: boolean;
  /** Disables pan, zoom and drag while keeping nodes themselves interactive. */
  isLocked?: boolean;
  showMinimap?: boolean;
  /** Ids of nodes drawn as highlighted; edges between two highlighted nodes are highlighted too. */
  highlightedNodeIds?: string[];
  /**
   * Ids of the edges drawn as a path: a thicker stroke in the primary color with an arrowhead of the same
   * color (`data-edge-path="true"`), above every other edge. Nothing else changes: no node and no other
   * edge is restyled. Ids that are not in the graph are ignored; unset or empty draws no path. A style
   * change only (compared by value): it never lays the graph out or fits the view again. Independent of
   * `highlightedNodeIds`, whose edge look it overrides on an edge that is both.
   */
  highlightedEdgeIds?: readonly string[];
  /**
   * Ids of the nodes the INITIAL view (on mount and whenever the set of node ids changes) is
   * centered on, instead of all nodes. Ids that are not in the graph are ignored; the "fit view"
   * control still fits every node. Without it the initial view fits every node.
   */
  initialFitNodeIds?: string[];
  /** Highest zoom of the initial view (it never zooms in beyond it); the "fit view" control is not capped by it. */
  initialMaxZoom?: number;
  /**
   * Places the view can jump to, the first being where the initial view is (pass its nodes as
   * `initialFitNodeIds`). With two or more that have nodes in the graph, a control button and the Space
   * key (while the canvas itself has focus) fit the view to the next one, wrapping around, and a
   * polite live region announces the jump. The cycle starts over when the ids of the targets change.
   */
  focusTargets?: CanvasFocusTarget[];
  /** Called on a click on the canvas background (not on a node, and not after a pan or drag). */
  onPaneClick?: () => void;
  children?: React.ReactNode;
  'data-test-subj'?: string;
}

const DEFAULT_TEST_SUBJ = 'alertzeroGraphCanvas';
const EMPTY_IDS: string[] = [];
const NO_FOCUS_TARGETS: CanvasFocusTarget[] = [];
const SNAP_GRID: [number, number] = [GRID_SIZE, GRID_SIZE];
const PRO_OPTIONS = { hideAttribution: true };
const EDGE_TYPES = { default: DefaultEdge };
const HANDLE_STYLE = css`
  opacity: 0;
  pointer-events: none;
`;

/** Handle id shared by the Top source handle of an anchor and the Bottom target handle of its side note. */
const ASIDE_HANDLE_ID = 'aside';

const HighlightedNodeIdsContext = createContext<ReadonlySet<string>>(new Set());

interface AsideRoles {
  /** Ids of the side notes (nodes with a present `asideOf`): they render only the aside handle. */
  noteIds: ReadonlySet<string>;
  /** Ids of the nodes that have at least one side note: they render one more handle, on top. */
  anchorIds: ReadonlySet<string>;
}

const NO_ASIDE_ROLES: AsideRoles = { noteIds: new Set(), anchorIds: new Set() };

const AsideRolesContext = createContext<AsideRoles>(NO_ASIDE_ROLES);

const withCanvasNode = (
  Component: React.ComponentType<NodeProps>,
  direction: CanvasDirection
): React.ComponentType<NodeProps> => {
  const [targetPosition, sourcePosition] =
    direction === 'LR' ? [Position.Left, Position.Right] : [Position.Top, Position.Bottom];

  const CanvasNodeWrapper = (props: NodeProps) => {
    const isHighlighted = useContext(HighlightedNodeIdsContext).has(props.id);
    const { noteIds, anchorIds } = useContext(AsideRolesContext);

    if (noteIds.has(props.id)) {
      return (
        <div data-test-subj="alertzeroGraphNode" data-highlighted={isHighlighted}>
          <Component {...props} />
          <Handle
            id={ASIDE_HANDLE_ID}
            type="target"
            position={Position.Bottom}
            isConnectable={false}
            css={HANDLE_STYLE}
          />
        </div>
      );
    }

    return (
      <div data-test-subj="alertzeroGraphNode" data-highlighted={isHighlighted}>
        <Handle type="target" position={targetPosition} isConnectable={false} css={HANDLE_STYLE} />
        <Component {...props} />
        <Handle type="source" position={sourcePosition} isConnectable={false} css={HANDLE_STYLE} />
        {anchorIds.has(props.id) ? (
          <Handle
            id={ASIDE_HANDLE_ID}
            type="source"
            position={Position.Top}
            isConnectable={false}
            css={HANDLE_STYLE}
          />
        ) : null}
      </div>
    );
  };
  CanvasNodeWrapper.displayName = 'CanvasNodeWrapper';

  return memo(CanvasNodeWrapper);
};

/** Returns the previous reference while the value stays deeply equal, so effects do not re-run. */
const useStableValue = <T,>(value: T): T => {
  const ref = useRef(value);
  if (!isEqual(ref.current, value)) {
    ref.current = value;
  }
  return ref.current;
};

/**
 * Fits the view to `options` once the nodes of a new id set are in React Flow's store: on mount and
 * whenever `nodeIdsKey` or the options change.
 */
const FitViewOnNodesChange = ({
  nodeIdsKey,
  options,
}: {
  nodeIdsKey: string;
  options: FitViewOptions;
}) => {
  const { fitView } = useReactFlow();

  useEffect(() => {
    const timeout = setTimeout(() => fitView(options), 0);
    return () => clearTimeout(timeout);
  }, [fitView, nodeIdsKey, options]);

  return null;
};

/** Fits the view to the nodes of the last jump to a focus target, with the options of the "fit view" control. */
const FitViewOnFocusRequest = ({
  request,
  options,
}: {
  request: FocusRequest | undefined;
  options: FitViewOptions;
}) => {
  const { fitView } = useReactFlow();

  useEffect(() => {
    if (request) fitView({ ...options, nodes: request.nodeIds.map((id) => ({ id })) });
  }, [fitView, request, options]);

  return null;
};

/**
 * Generic React Flow canvas: lays the nodes out with dagre, renders each node with the component
 * registered for its type and draws edges with arrow markers and a per-state style.
 */
export const GraphCanvas = memo(
  ({
    nodes,
    edges,
    nodeTypes,
    getNodeSize,
    direction = 'LR',
    rankSeparation,
    interactive = true,
    isLocked = false,
    showMinimap = false,
    highlightedNodeIds = EMPTY_IDS,
    highlightedEdgeIds,
    initialFitNodeIds,
    initialMaxZoom,
    focusTargets = NO_FOCUS_TARGETS,
    onPaneClick,
    children,
    'data-test-subj': dataTestSubj = DEFAULT_TEST_SUBJ,
  }: GraphCanvasProps) => {
    const backgroundId = useGeneratedHtmlId();
    const stableNodes = useStableValue(nodes);
    const stableEdges = useStableValue(edges);
    const stableHighlightedIds = useStableValue(highlightedNodeIds);
    const stableHighlightedEdgeIds = useStableValue(highlightedEdgeIds);
    const stableInitialFitNodeIds = useStableValue(initialFitNodeIds);
    const getNodeSizeRef = useRef(getNodeSize);
    getNodeSizeRef.current = getNodeSize;

    const asideRoles = useMemo<AsideRoles>(() => {
      const anchors = getAsideAnchors(stableNodes);
      return anchors.size === 0
        ? NO_ASIDE_ROLES
        : { noteIds: new Set(anchors.keys()), anchorIds: new Set(anchors.values()) };
    }, [stableNodes]);
    const highlightedSet = useMemo(() => new Set(stableHighlightedIds), [stableHighlightedIds]);
    const pathEdgeIds = useMemo(
      () => new Set(stableHighlightedEdgeIds),
      [stableHighlightedEdgeIds]
    );
    const wrappedNodeTypes = useMemo<NodeTypes>(
      () => mapValues(nodeTypes, (component) => withCanvasNode(component, direction)),
      [nodeTypes, direction]
    );

    const flowNodes = useMemo<Node[]>(
      () =>
        layoutGraph(stableNodes, stableEdges, {
          direction,
          rankSeparation,
          getNodeSize: (node) => getNodeSizeRef.current(node),
        }).map(({ id, type, data, position }) => ({ id, type, data, position })),
      [stableNodes, stableEdges, direction, rankSeparation]
    );

    const flowEdges = useMemo<Array<Edge<DefaultEdgeData>>>(() => {
      const nodeIds = new Set(stableNodes.map(({ id }) => id));
      const asideAnchors = getAsideAnchors(stableNodes);

      return stableEdges
        .filter(({ source, target }) => nodeIds.has(source) && nodeIds.has(target))
        .map(({ id, source, target, label, state, showArrow }) => {
          // An edge from an anchor to its side note: it leaves the anchor's top and enters the note's bottom.
          const isAside = asideAnchors.get(target) === source;
          const isPath = pathEdgeIds.has(id);

          return {
            id,
            type: 'default',
            source,
            target,
            ...(isAside ? { sourceHandle: ASIDE_HANDLE_ID, targetHandle: ASIDE_HANDLE_ID } : {}),
            focusable: false,
            selectable: false,
            deletable: false,
            // React Flow draws an edge with a `zIndex` above the ones without: a path is never hidden.
            ...(isPath ? { zIndex: PATH_EDGE_Z_INDEX } : {}),
            data: {
              label,
              state,
              showArrow,
              aside: isAside,
              highlighted: highlightedSet.has(source) && highlightedSet.has(target),
              path: isPath,
            },
          };
        });
    }, [stableNodes, stableEdges, highlightedSet, pathEdgeIds]);

    const [nodesState, setNodes, onNodesChange] = useNodesState<Node>(flowNodes);
    const [edgesState, setEdges, onEdgesChange] = useEdgesState<Edge<DefaultEdgeData>>(flowEdges);

    useEffect(() => {
      setNodes(flowNodes);
    }, [flowNodes, setNodes]);

    useEffect(() => {
      setEdges(flowEdges);
    }, [flowEdges, setEdges]);

    // The "fit view" control always fits every node; only the initial fit can be narrowed.
    const fitAllOptions = useMemo(() => getFitAllOptions(interactive), [interactive]);
    const nodeIdsKey = useMemo(() => stableNodes.map(({ id }) => id).join('\u0000'), [stableNodes]);
    const initialFitOptions = useMemo(
      () =>
        getInitialFitOptions({
          interactive,
          nodeIds: nodeIdsKey === '' ? [] : nodeIdsKey.split('\u0000'),
          initialFitNodeIds: stableInitialFitNodeIds,
          initialMaxZoom,
        }),
      [interactive, nodeIdsKey, stableInitialFitNodeIds, initialMaxZoom]
    );

    const { euiTheme } = useEuiTheme();
    const rootRef = useRef<HTMLDivElement | null>(null);
    const stableFocusTargets = useStableValue(focusTargets);
    const knownNodeIds = useMemo(() => new Set(stableNodes.map(({ id }) => id)), [stableNodes]);
    const focus = useFocusTargets(stableFocusTargets, knownNodeIds, initialFitOptions);
    // A canvas that cannot jump anywhere is not a keyboard stop, and keeps the focus behaviour it had.
    const hasFocusCycle = interactive && focus.enabled;

    // Space cycles only while the canvas itself has focus: on a node, a button or a link it keeps its own meaning.
    const onKeyDown = useCallback(
      (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (!hasFocusCycle || event.target !== event.currentTarget) return;
        if (event.code !== 'Space' && event.key !== ' ') return;
        if (event.repeat || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey)
          return;
        event.preventDefault();
        focus.cycle();
      },
      [hasFocusCycle, focus]
    );

    // A click on the background moves the focus to the canvas, so that Space works right after it.
    const handlePaneClick = useCallback(() => {
      if (hasFocusCycle) rootRef.current?.focus();
      onPaneClick?.();
    }, [hasFocusCycle, onPaneClick]);

    const isFreeToMove = interactive && !isLocked;

    return (
      <HighlightedNodeIdsContext.Provider value={highlightedSet}>
        <AsideRolesContext.Provider value={asideRoles}>
          <div
            ref={rootRef}
            data-test-subj={dataTestSubj}
            tabIndex={hasFocusCycle ? 0 : undefined}
            aria-keyshortcuts={hasFocusCycle ? 'Space' : undefined}
            onKeyDown={onKeyDown}
            css={css`
              width: 100%;
              height: 100%;

              &:focus-visible {
                outline: ${euiTheme.border.width.thick} solid ${euiTheme.colors.primary};
                outline-offset: -${euiTheme.border.width.thick};
              }
            `}
          >
            <SvgDefsMarker />
            <ReactFlow
              fitView
              fitViewOptions={initialFitOptions}
              nodeTypes={wrappedNodeTypes}
              edgeTypes={EDGE_TYPES}
              nodes={nodesState}
              edges={edgesState}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onPaneClick={handlePaneClick}
              nodesConnectable={false}
              edgesFocusable={false}
              nodesFocusable={interactive}
              elementsSelectable={interactive}
              snapToGrid
              snapGrid={SNAP_GRID}
              proOptions={PRO_OPTIONS}
              panOnDrag={isFreeToMove}
              zoomOnScroll={isFreeToMove}
              zoomOnPinch={isFreeToMove}
              zoomOnDoubleClick={isFreeToMove}
              preventScrolling={interactive}
              nodesDraggable={isFreeToMove}
              minZoom={0.1}
              maxZoom={1.3}
            >
              {interactive ? (
                <Panel position="bottom-left">
                  <Controls
                    fitViewOptions={fitAllOptions}
                    nodeIdsToCenterOn={stableHighlightedIds}
                    onFocusNext={hasFocusCycle ? focus.cycle : undefined}
                    focusNextTooltip={focus.nextTooltip}
                  />
                </Panel>
              ) : null}
              <FitViewOnNodesChange nodeIdsKey={nodeIdsKey} options={initialFitOptions} />
              <FitViewOnFocusRequest request={focus.request} options={fitAllOptions} />
              {children}
              <Background id={backgroundId} />
              {interactive && showMinimap ? (
                <Minimap
                  zoomable={!isLocked}
                  pannable={!isLocked}
                  highlightedNodeIds={stableHighlightedIds}
                />
              ) : null}
            </ReactFlow>
            {hasFocusCycle ? (
              <EuiScreenReaderOnly>
                <div
                  role="status"
                  aria-live="polite"
                  data-test-subj="alertzeroGraphFocusAnnouncement"
                >
                  {focus.announcement}
                </div>
              </EuiScreenReaderOnly>
            ) : null}
          </div>
        </AsideRolesContext.Provider>
      </HighlightedNodeIdsContext.Provider>
    );
  }
);

GraphCanvas.displayName = 'GraphCanvas';
