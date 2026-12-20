/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState, useCallback, useEffect, useRef, memo, useMemo } from 'react';
import useLocalStorage from 'react-use/lib/useLocalStorage';
import { size, isEmpty, isEqual, xorWith } from 'lodash';
import {
  Background,
  Panel,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
} from '@xyflow/react';
import type { Edge, FitViewOptions, Node, ReactFlowInstance, FitView } from '@xyflow/react';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPopover,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { CommonProps } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { TimeRange } from '@kbn/es-query';
import { SvgDefsMarker } from '../edge/markers';
import { EntityCardNode, EventNode, EdgeGroupNode, RelationshipNode } from '../node';
import { layoutGraph } from './layout_graph';
import { DefaultEdge } from '../edge';
import { Minimap } from '../minimap/minimap';
import type { EdgeViewModel, NodeViewModel } from '../types';
import { isConnectorKind } from '../utils';
import { ONLY_RENDER_VISIBLE_ELEMENTS, GRID_SIZE } from '../constants';
import { GRAPH_DISPLAY_OPTIONS_STORAGE_KEY } from '../../common/constants';

import '@xyflow/react/dist/style.css';
import { GlobalGraphStyles } from './styles';
import { Controls } from '../controls/controls';
import { LayersPanel } from '../controls/layers_panel';
import { KeyboardShortcutsPanel } from '../controls/keyboard_shortcuts_panel';
import { GraphKeyboardShortcuts } from '../controls/graph_keyboard_shortcuts';
import { GRAPH_KEYBOARD_SHORTCUTS, KEYBOARD_SHORTCUTS_TITLE } from '../controls/keyboard_shortcuts';
import {
  GraphDisplayOptionsContext,
  DEFAULT_GRAPH_DISPLAY_OPTIONS,
  type GraphDisplayOptions,
} from './graph_display_options_context';
import {
  GRAPH_CONTROLS_KEYBOARD_SHORTCUTS_ID,
  GRAPH_CONTROLS_LAYERS_ID,
  GRAPH_ID,
} from '../test_ids';

export interface GraphProps extends CommonProps {
  /**
   * Array of node view models to be rendered in the graph.
   */
  nodes: NodeViewModel[];
  /**
   * Array of edge view models to be rendered in the graph.
   */
  edges: EdgeViewModel[];
  /**
   * Determines whether the graph is interactive (allows panning, zooming, etc.).
   * When set to false, the graph is locked and user interactions are disabled, effectively putting it in view-only mode.
   */
  interactive: boolean;
  /**
   * Determines whether the graph is locked. Nodes and edges are still interactive, but the graph itself is not.
   */
  isLocked?: boolean;
  /**
   * Determines whether the minimap is visible or not in interactive graphs
   */
  showMinimap?: boolean;
  /**
   * Additional children to be rendered inside the graph component.
   */
  children?: React.ReactNode;
  /**
   * Callback invoked when the graph is updated with new nodes.
   * Receives one argument with the list of newly added nodes.
   * When callback is undefined, graph will center on new nodes (default behavior).
   * Based on the return value of this callback:
   * - Returning undefined will center the graph on new nodes (default behavior)
   * - Returning "fit-view" will fit entire graph into view
   * - Returning empty array or list of non-existent node ids will keep the graph with its current position
   * - Returning list of existent node ids will center the graph on those nodes
   */
  onCenterGraphAfterRefresh?: (newNodes: NodeViewModel[]) => 'fit-view' | string[] | void;
  /**
   * Callback invoked by the "Toggle search" keyboard shortcut in interactive graphs.
   * When undefined, the shortcut is disabled and hidden from the keyboard shortcuts panel.
   */
  onToggleSearch?: () => void;
  /**
   * Time range the nodes and edges were fetched for. Nodes use it to label time-bound values,
   * such as the risk score change.
   */
  timeRange?: TimeRange;
}

const nodeTypes = {
  entity: EntityCardNode,
  event: EventNode,
  connectorGroup: EdgeGroupNode,
  relationship: RelationshipNode,
};

const edgeTypes = {
  default: DefaultEdge,
};

const fitViewOptions: FitViewOptions<Node<NodeViewModel>> = {
  duration: 200,
};

const LayersLabel = i18n.translate('securitySolutionPackages.csp.graph.controls.layers', {
  defaultMessage: 'Layers',
});
const nonInteractiveFitViewOptions: FitViewOptions<Node<NodeViewModel>> = {
  ...fitViewOptions,
  maxZoom: 0.85,
};

/**
 * Graph component renders a graph visualization using ReactFlow.
 * It takes nodes and edges as input and provides interactive controls
 * for panning, zooming, and manipulating the graph.
 *
 * @component
 * @param {GraphProps} props - The properties for the Graph component.
 * @param {NodeViewModel[]} props.nodes - Array of node view models to be rendered in the graph.
 * @param {EdgeViewModel[]} props.edges - Array of edge view models to be rendered in the graph.
 * @param {boolean} props.interactive - Flag to enable or disable interactivity (panning, zooming, etc.).
 * @param {CommonProps} [props.rest] - Additional common properties.
 *
 * @returns {JSX.Element} The rendered Graph component.
 */
export const Graph = memo<GraphProps>(
  ({
    nodes,
    edges,
    interactive,
    isLocked = false,
    showMinimap = false,
    children,
    onCenterGraphAfterRefresh,
    onToggleSearch,
    timeRange,
    ...rest
  }: GraphProps) => {
    const { euiTheme } = useEuiTheme();
    const backgroundId = useGeneratedHtmlId();
    const [storedDisplayOptions, setStoredDisplayOptions] = useLocalStorage(
      GRAPH_DISPLAY_OPTIONS_STORAGE_KEY,
      DEFAULT_GRAPH_DISPLAY_OPTIONS
    );
    // Merge with defaults so new fields added in future releases are always visible
    // even for users who have an older stored value missing those keys.
    const displayOptions: GraphDisplayOptions = {
      highlightOrigin:
        storedDisplayOptions?.highlightOrigin ?? DEFAULT_GRAPH_DISPLAY_OPTIONS.highlightOrigin,
      entity: { ...DEFAULT_GRAPH_DISPLAY_OPTIONS.entity, ...storedDisplayOptions?.entity },
      event: { ...DEFAULT_GRAPH_DISPLAY_OPTIONS.event, ...storedDisplayOptions?.event },
    };
    // Kept out of `displayOptions` so the layers panel never writes it to local storage.
    const nodeDisplayOptions: GraphDisplayOptions = { ...displayOptions, timeRange };
    const [isLayersPanelOpen, setIsLayersPanelOpen] = useState(false);
    const [isKeyboardShortcutsPanelOpen, setIsKeyboardShortcutsPanelOpen] = useState(false);
    const graphRootRef = useRef<HTMLDivElement | null>(null);
    const layersPanelRef = useRef<HTMLElement | null>(null);
    const keyboardShortcutsPanelRef = useRef<HTMLElement | null>(null);
    const ownPanelRefs = useMemo(() => [layersPanelRef, keyboardShortcutsPanelRef], []);
    const setLayersPanelRef = useCallback((node: HTMLElement | null) => {
      layersPanelRef.current = node;
    }, []);
    const setKeyboardShortcutsPanelRef = useCallback((node: HTMLElement | null) => {
      keyboardShortcutsPanelRef.current = node;
    }, []);
    const toggleDisplayOptions = useCallback(() => {
      setIsKeyboardShortcutsPanelOpen(false);
      setIsLayersPanelOpen((prev) => !prev);
    }, []);
    const setDisplayOptions = (opts: GraphDisplayOptions) => setStoredDisplayOptions(opts);
    const fitViewRef = useRef<FitView<Node<NodeViewModel>> | null>(null);
    const currNodesRef = useRef<NodeViewModel[]>([]);
    const currEdgesRef = useRef<EdgeViewModel[]>([]);
    const isInitialRenderRef = useRef(true);
    const [isGraphInteractive, setIsGraphInteractive] = useState(interactive);
    const [nodesState, setNodes, onNodesChange] = useNodesState<Node<NodeViewModel>>([]);
    const [edgesState, setEdges, onEdgesChange] = useEdgesState<Edge<EdgeViewModel>>([]);
    const [reactFlowKey, setReactFlowKey] = useState(0);

    // Sync isGraphInteractive with interactive prop and re-process nodes when it changes
    useEffect(() => {
      setIsGraphInteractive(interactive);

      // Re-process graph with new interactive state if nodes exist
      if (currNodesRef.current.length > 0) {
        const { initialNodes, initialEdges } = processGraph(
          currNodesRef.current,
          currEdgesRef.current,
          interactive
        );
        const { nodes: layoutedNodes } = layoutGraph(initialNodes, initialEdges);

        // Force ReactFlow to remount to apply new className
        setReactFlowKey((prev) => prev + 1);

        setTimeout(() => {
          setNodes(layoutedNodes);
          setEdges(initialEdges);
        }, 0);
      }
    }, [interactive, setNodes, setEdges]);

    // Filter the ids of those nodes that are origin events
    const originNodeIds = useMemo(
      () => nodes.filter((node) => node.isOrigin || node.isOriginAlert).map((node) => node.id),
      [nodes]
    );

    const hasToggleSearch = onToggleSearch !== undefined;
    const hasOriginNodes = originNodeIds.length > 0;
    const availableKeyboardShortcuts = useMemo(
      () =>
        GRAPH_KEYBOARD_SHORTCUTS.filter(
          ({ id }) =>
            (id !== 'toggleSearch' || hasToggleSearch) && (id !== 'focusOnOrigin' || hasOriginNodes)
        ),
      [hasToggleSearch, hasOriginNodes]
    );

    useEffect(() => {
      // On nodes or edges changes, or interactive state changes, reset the graph and re-layout
      if (
        !isArrayOfObjectsEqual(nodes, currNodesRef.current) ||
        !isArrayOfObjectsEqual(edges, currEdgesRef.current)
      ) {
        // Identify new nodes by comparing node IDs
        const previousNodeIds = new Set<NodeViewModel['id']>(
          currNodesRef.current.map((node) => node.id)
        );
        const newNodes = nodes.filter((node) => !previousNodeIds.has(node.id));

        const { initialNodes, initialEdges } = processGraph(nodes, edges, isGraphInteractive);
        const { nodes: layoutedNodes } = layoutGraph(initialNodes, initialEdges);
        // Force ReactFlow to remount by changing the key first
        setReactFlowKey((prev) => prev + 1);

        // Then set nodes and edges after a microtask to ensure ReactFlow has remounted
        setTimeout(() => {
          setNodes(layoutedNodes);
          setEdges(initialEdges);
        }, 0);

        currNodesRef.current = nodes;
        currEdgesRef.current = edges;

        const fitIntoView = () => {
          fitViewRef.current?.(fitViewOptions);
        };

        const centerGraphOn = async (nodeIds: string[]) => {
          await fitViewRef.current?.({
            ...fitViewOptions,
            nodes: nodeIds.map((nodeId) => ({ id: nodeId })),
          });
        };

        const filterExistingNodeIds = (nodeIds: string[]) => {
          const existingNodeIds = new Set(nodes.map((node) => node.id));
          return nodeIds.filter((nodeId) => existingNodeIds.has(nodeId));
        };

        setTimeout(() => {
          if (isInitialRenderRef.current) {
            isInitialRenderRef.current = false;
            return;
          }

          // If nodes haven't changed, do nothing
          if (newNodes.length === 0) {
            return;
          }

          // If nodes have changed but callback is undefined, default to center on new nodes
          if (!onCenterGraphAfterRefresh) {
            centerGraphOn(newNodes.map((node) => node.id));
            return;
          }

          // Get node IDs given by consumer to center the graph on
          const callbackRetValue = onCenterGraphAfterRefresh(newNodes);

          // If callback returns undefined, default to center on new nodes
          if (callbackRetValue === undefined) {
            centerGraphOn(newNodes.map((node) => node.id));
            return;
          }

          if (callbackRetValue === 'fit-view') {
            fitIntoView();
            return;
          }

          if (!Array.isArray(callbackRetValue) || callbackRetValue.length === 0) {
            // With empty array or non-array return value, do nothing
            return;
          }

          const nodeIdsToCenterOn = filterExistingNodeIds(callbackRetValue);

          // if client specified only node ids that do not exist, do nothing
          // Otherwise, center graph on given nodes
          if (nodeIdsToCenterOn.length > 0) {
            // Center graph on specified nodes by client
            centerGraphOn(nodeIdsToCenterOn);
          }
        }, 30);
      }
    }, [nodes, edges, setNodes, setEdges, isGraphInteractive, onCenterGraphAfterRefresh]);

    const onInitCallback = useCallback(
      (xyflow: ReactFlowInstance<Node<NodeViewModel>, Edge<EdgeViewModel>>) => {
        if (interactive) {
          xyflow.fitView();
        } else {
          xyflow.fitView(nonInteractiveFitViewOptions);
        }
        fitViewRef.current = xyflow.fitView;

        // When the graph is not initialized as interactive, we need to fit the view on resize
        if (!interactive) {
          const resizeObserver = new ResizeObserver(() => {
            xyflow.fitView(nonInteractiveFitViewOptions);
          });
          resizeObserver.observe(document.querySelector('.react-flow') as Element);
          return () => resizeObserver.disconnect();
        }
      },
      [interactive]
    );

    return (
      <GraphDisplayOptionsContext.Provider value={nodeDisplayOptions}>
        {/* Focusable so that clicking the canvas scopes keyboard shortcuts to this graph */}
        <div ref={graphRootRef} tabIndex={-1} {...rest}>
          <SvgDefsMarker />
          <ReactFlow
            key={reactFlowKey}
            data-test-subj={GRAPH_ID}
            fitView={true}
            fitViewOptions={interactive ? undefined : nonInteractiveFitViewOptions}
            onInit={onInitCallback}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            nodes={nodesState}
            edges={edgesState}
            nodesConnectable={false}
            edgesFocusable={false}
            // Disable React Flow's built-in selection/focus in non-interactive mode (e.g. flyout
            // preview) so nodes never receive a selected/focused state through keyboard focus or
            // programmatic selection, which would otherwise show selection visuals.
            nodesFocusable={interactive}
            elementsSelectable={interactive}
            onlyRenderVisibleElements={ONLY_RENDER_VISIBLE_ELEMENTS}
            snapToGrid={true} // Snap to grid is enabled to avoid sub-pixel positioning
            snapGrid={[GRID_SIZE, GRID_SIZE]} // Snap nodes to a 10px grid
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            proOptions={{ hideAttribution: true }}
            panOnDrag={isGraphInteractive && !isLocked}
            zoomOnScroll={isGraphInteractive && !isLocked}
            zoomOnPinch={isGraphInteractive && !isLocked}
            zoomOnDoubleClick={isGraphInteractive && !isLocked}
            preventScrolling={interactive}
            nodesDraggable={interactive && isGraphInteractive && !isLocked}
            maxZoom={1.3}
            minZoom={0.1}
          >
            {interactive && (
              <Panel position="bottom-left">
                <Controls fitViewOptions={fitViewOptions} nodeIdsToCenterOn={originNodeIds} />
              </Panel>
            )}
            {interactive && (
              <GraphKeyboardShortcuts
                enabled={isGraphInteractive && !isLocked}
                graphRootRef={graphRootRef}
                ownPanelRefs={ownPanelRefs}
                fitViewOptions={fitViewOptions}
                nodeIdsToCenterOn={originNodeIds}
                onToggleSearch={onToggleSearch}
                onToggleDisplayOptions={toggleDisplayOptions}
              />
            )}
            {interactive && (
              <Panel position="bottom-center">
                <EuiFlexGroup
                  direction="row"
                  gutterSize="none"
                  css={css`
                    border: ${euiTheme.border.thin};
                    border-radius: ${euiTheme.border.radius.medium};
                    background-color: ${euiTheme.colors.backgroundBasePlain};
                  `}
                >
                  <EuiFlexItem grow={false}>
                    <EuiPopover
                      aria-label={KEYBOARD_SHORTCUTS_TITLE}
                      isOpen={isKeyboardShortcutsPanelOpen}
                      closePopover={() => setIsKeyboardShortcutsPanelOpen(false)}
                      anchorPosition="upCenter"
                      panelPaddingSize="none"
                      panelRef={setKeyboardShortcutsPanelRef}
                      button={
                        <EuiToolTip content={KEYBOARD_SHORTCUTS_TITLE} disableScreenReaderOutput>
                          <EuiButtonIcon
                            iconType="keyboard"
                            aria-label={KEYBOARD_SHORTCUTS_TITLE}
                            size="m"
                            color={isKeyboardShortcutsPanelOpen ? 'primary' : 'text'}
                            data-test-subj={GRAPH_CONTROLS_KEYBOARD_SHORTCUTS_ID}
                            css={css`
                              border-radius: ${euiTheme.border.radius.medium};
                            `}
                            onClick={() => setIsKeyboardShortcutsPanelOpen((prev) => !prev)}
                          />
                        </EuiToolTip>
                      }
                    >
                      <KeyboardShortcutsPanel
                        onClose={() => setIsKeyboardShortcutsPanelOpen(false)}
                        shortcuts={availableKeyboardShortcuts}
                      />
                    </EuiPopover>
                  </EuiFlexItem>
                  <EuiFlexItem
                    grow={false}
                    css={css`
                      width: ${euiTheme.border.width.thin};
                      margin: ${euiTheme.size.s} 0;
                      background-color: ${euiTheme.border.color};
                    `}
                  />
                  <EuiFlexItem grow={false}>
                    <EuiPopover
                      aria-label={LayersLabel}
                      isOpen={isLayersPanelOpen}
                      closePopover={() => setIsLayersPanelOpen(false)}
                      anchorPosition="upCenter"
                      panelPaddingSize="none"
                      panelRef={setLayersPanelRef}
                      button={
                        <EuiToolTip content={LayersLabel} disableScreenReaderOutput>
                          <EuiButtonIcon
                            iconType="layers"
                            aria-label={LayersLabel}
                            size="m"
                            color={isLayersPanelOpen ? 'primary' : 'text'}
                            data-test-subj={GRAPH_CONTROLS_LAYERS_ID}
                            css={css`
                              border-radius: ${euiTheme.border.radius.medium};
                            `}
                            onClick={() => setIsLayersPanelOpen((prev) => !prev)}
                          />
                        </EuiToolTip>
                      }
                    >
                      <LayersPanel displayOptions={displayOptions} onChange={setDisplayOptions} />
                    </EuiPopover>
                  </EuiFlexItem>
                </EuiFlexGroup>
              </Panel>
            )}
            {children}
            <Background id={backgroundId} />
            {interactive && showMinimap && (
              <Minimap zoomable={!isLocked} pannable={!isLocked} nodesState={nodesState} />
            )}
          </ReactFlow>
          <GlobalGraphStyles />
        </div>
      </GraphDisplayOptionsContext.Provider>
    );
  }
);

Graph.displayName = 'Graph';

const processGraph = (
  nodesModel: NodeViewModel[],
  edgesModel: EdgeViewModel[],
  interactive: boolean
): {
  initialNodes: Array<Node<NodeViewModel>>;
  initialEdges: Array<Edge<EdgeViewModel>>;
} => {
  const nodesById: { [key: string]: NodeViewModel } = {};

  const initialNodes = nodesModel.map((nodeData) => {
    nodesById[nodeData.id] = nodeData;

    const node: Node<NodeViewModel> = {
      id: nodeData.id,
      type: nodeData.kind,
      data: { ...nodeData, interactive },
      position: { x: 0, y: 0 }, // Default position, should be updated later
      className: interactive ? undefined : 'non-interactive',
    };

    if (node.type === 'connectorGroup' && nodeData.kind === 'connectorGroup') {
      node.sourcePosition = Position.Right;
      node.targetPosition = Position.Left;
      node.resizing = false;
      node.focusable = false;
    } else if (
      (nodeData.kind === 'event' || nodeData.kind === 'relationship') &&
      nodeData.parentId
    ) {
      node.parentId = nodeData.parentId;
      node.extent = 'parent';
      node.expandParent = false;
      node.draggable = false;
    }

    return node;
  });

  const initialEdges: Array<Edge<EdgeViewModel>> = edgesModel
    .filter((edgeData) => nodesById[edgeData.source] && nodesById[edgeData.target])
    .map((edgeData) => {
      const sourceKind = nodesById[edgeData.source].kind;
      const targetKind = nodesById[edgeData.target].kind;

      const isIn = !isConnectorKind(sourceKind) && targetKind === 'connectorGroup';
      const isInside = sourceKind === 'connectorGroup' && isConnectorKind(targetKind);
      const isOut = isConnectorKind(sourceKind) && targetKind === 'connectorGroup';
      const isOutside = sourceKind === 'connectorGroup' && !isConnectorKind(targetKind);

      return {
        id: edgeData.id,
        type: 'default',
        source: edgeData.source,
        sourceHandle: isInside ? 'inside' : isOutside ? 'outside' : undefined,
        target: edgeData.target,
        targetHandle: isIn ? 'in' : isOut ? 'out' : undefined,
        focusable: false,
        selectable: false,
        deletable: false,
        data: {
          ...edgeData,
          sourceKind: nodesById[edgeData.source].kind,
          sourceColor: nodesById[edgeData.source].color,
          targetKind: nodesById[edgeData.target].kind,
          targetColor: nodesById[edgeData.target].color,
        },
      };
    });

  return { initialNodes, initialEdges };
};

const isArrayOfObjectsEqual = (x: object[], y: object[]) =>
  size(x) === size(y) && isEmpty(xorWith(x, y, isEqual));
