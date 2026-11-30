/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, memo, useContext, useEffect, useMemo, useRef } from 'react';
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
import { useGeneratedHtmlId } from '@elastic/eui';
import { isEqual, mapValues } from 'lodash';
import { Controls } from './controls';
import { DefaultEdge } from './default_edge';
import type { DefaultEdgeData } from './default_edge';
import { SvgDefsMarker } from './edge_markers';
import { GRID_SIZE } from './constants';
import { getFitAllOptions, getInitialFitOptions } from './fit_view_options';
import { layoutGraph } from './layout_graph';
import { Minimap } from './minimap';
import type { CanvasDirection, CanvasEdge, CanvasNode, CanvasNodeSize } from './types';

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
   * Ids of the nodes the INITIAL view (on mount and whenever the set of node ids changes) is
   * centered on, instead of all nodes. Ids that are not in the graph are ignored; the "fit view"
   * control still fits every node. Without it the initial view fits every node.
   */
  initialFitNodeIds?: string[];
  /** Highest zoom of the initial view (it never zooms in beyond it); the "fit view" control is not capped by it. */
  initialMaxZoom?: number;
  children?: React.ReactNode;
  'data-test-subj'?: string;
}

const DEFAULT_TEST_SUBJ = 'alertzeroGraphCanvas';
const EMPTY_IDS: string[] = [];
const SNAP_GRID: [number, number] = [GRID_SIZE, GRID_SIZE];
const PRO_OPTIONS = { hideAttribution: true };
const EDGE_TYPES = { default: DefaultEdge };
const HANDLE_STYLE = css`
  opacity: 0;
  pointer-events: none;
`;

const HighlightedNodeIdsContext = createContext<ReadonlySet<string>>(new Set());

const withCanvasNode = (
  Component: React.ComponentType<NodeProps>,
  direction: CanvasDirection
): React.ComponentType<NodeProps> => {
  const [targetPosition, sourcePosition] =
    direction === 'LR' ? [Position.Left, Position.Right] : [Position.Top, Position.Bottom];

  const CanvasNodeWrapper = (props: NodeProps) => {
    const isHighlighted = useContext(HighlightedNodeIdsContext).has(props.id);

    return (
      <div data-test-subj="alertzeroGraphNode" data-highlighted={isHighlighted}>
        <Handle type="target" position={targetPosition} isConnectable={false} css={HANDLE_STYLE} />
        <Component {...props} />
        <Handle type="source" position={sourcePosition} isConnectable={false} css={HANDLE_STYLE} />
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
    initialFitNodeIds,
    initialMaxZoom,
    children,
    'data-test-subj': dataTestSubj = DEFAULT_TEST_SUBJ,
  }: GraphCanvasProps) => {
    const backgroundId = useGeneratedHtmlId();
    const stableNodes = useStableValue(nodes);
    const stableEdges = useStableValue(edges);
    const stableHighlightedIds = useStableValue(highlightedNodeIds);
    const stableInitialFitNodeIds = useStableValue(initialFitNodeIds);
    const getNodeSizeRef = useRef(getNodeSize);
    getNodeSizeRef.current = getNodeSize;

    const highlightedSet = useMemo(() => new Set(stableHighlightedIds), [stableHighlightedIds]);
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
    console.log('flowNodes1 ', flowNodes);

    const flowEdges = useMemo<Array<Edge<DefaultEdgeData>>>(() => {
      const nodeIds = new Set(stableNodes.map(({ id }) => id));

      return stableEdges
        .filter(({ source, target }) => nodeIds.has(source) && nodeIds.has(target))
        .map(({ id, source, target, label, state, showArrow }) => ({
          id,
          type: 'default',
          source,
          target,
          focusable: false,
          selectable: false,
          deletable: false,
          data: {
            label,
            state,
            showArrow,
            highlighted: highlightedSet.has(source) && highlightedSet.has(target),
          },
        }));
    }, [stableNodes, stableEdges, highlightedSet]);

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

    const isFreeToMove = interactive && !isLocked;

    return (
      <HighlightedNodeIdsContext.Provider value={highlightedSet}>
        <div
          data-test-subj={dataTestSubj}
          css={css`
            width: 100%;
            height: 100%;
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
                <Controls fitViewOptions={fitAllOptions} nodeIdsToCenterOn={stableHighlightedIds} />
              </Panel>
            ) : null}
            <FitViewOnNodesChange nodeIdsKey={nodeIdsKey} options={initialFitOptions} />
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
        </div>
      </HighlightedNodeIdsContext.Provider>
    );
  }
);

GraphCanvas.displayName = 'GraphCanvas';
