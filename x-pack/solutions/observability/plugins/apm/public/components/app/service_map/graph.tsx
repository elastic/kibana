/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import {
  ReactFlow,
  Background,
  Panel,
  useNodesState,
  useEdgesState,
  useReactFlow,
  useStore as useReactFlowStore,
  ReactFlowProvider,
  type Node,
  type NodeTypes,
  type EdgeTypes,
  type FitViewOptions,
  type NodeMouseHandler,
  type EdgeMouseHandler,
  type OnNodeDrag,
} from '@xyflow/react';
import {
  useEuiTheme,
  EuiScreenReaderOnly,
  EuiScreenReaderLive,
  EuiFlexGroup,
  EuiButtonIcon,
  EuiEmptyPrompt,
  EuiPanel,
  EuiToolTip,
  useGeneratedHtmlId,
  keys,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import '@xyflow/react/dist/style.css';
import { css } from '@emotion/react';
import type { ApmPluginStartDeps, ApmServices } from '../../../plugin';
import { getDagreLayoutFailureDiagnostics } from './dagre_layout_failure_diagnostics';
import { applyServiceMapLayout } from '../../shared/service_map/layout';
import { resolveNodeCollisions } from '../../shared/service_map/resolve_node_collisions';
import { getNodeMoves } from '../../shared/service_map/animate_node_positions';
import {
  FIT_VIEW_PADDING,
  FIT_VIEW_DURATION,
  FIT_VIEW_DEFER_MS,
  MIN_ZOOM,
  MAX_ZOOM,
  OPENED_GROUP_MAX_ZOOM,
} from './constants';
import { findElementByDataId } from './find_element_by_data_id';
import { getServiceMapViewTarget } from './get_service_map_view_target';
import type { GroupState, SwitchedGroup } from './get_switched_group';
import type { ServiceMapGroupBy } from './use_service_map_groups';
import { getSwitchedGroup } from './get_switched_group';
import { ServiceNode } from '../../shared/service_map/service_node';
import { ServiceGroupNode } from '../../shared/service_map/service_group_node';
import { ServiceGroupBoxNode } from '../../shared/service_map/service_group_box_node';
import { ServiceMapGroupActionsProvider } from '../../shared/service_map/service_map_group_actions_context';
import { DependencyNode } from '../../shared/service_map/dependency_node';
import { GroupedResourcesNode } from '../../shared/service_map/grouped_resources_node';
import { ServiceMapEdge } from './service_map_edge';
import { useEdgeHighlighting } from './use_edge_highlighting';
import { useReducedMotion } from './use_reduced_motion';
import { useNodeSlideAnimation } from './use_node_slide_animation';
import { useKeyboardNavigation } from './use_keyboard_navigation';
import { MapPopover } from './popover';
import { ServiceMapGroupingCountLine } from './service_map_grouping_count_line';
import { ServiceMapMinimap } from './service_map_minimap';
import {
  DEFAULT_SERVICE_MAP_VIEW_FILTERS,
  type ServiceMapViewFilters,
} from './apply_service_map_visibility';
import {
  parseMapOrientationFromAppState,
  parseViewFiltersFromAppState,
  readInitialAppStateFromRawUrl,
} from './use_filter_url_sync';
import { useServiceMapFilterState } from './use_service_map_filter_state';
import { focusServiceMapFindInput } from './service_map_find_in_page';
import { ServiceMapHighlightProvider } from '../../shared/service_map/service_map_search_context';
import {
  ServiceMapHoverProvider,
  useClearHoverOfGoneNode,
  useServiceMapHoverStore,
} from '../../shared/service_map/service_map_hover_context';
import { ServiceMapInteractivityProvider } from '../../shared/service_map/service_map_interactivity_context';
import { ServiceMapAlertsNavigateProvider } from '../../shared/service_map/service_map_alerts_navigate_context';
import { useServiceMapAlertsNavigateFactory } from './use_service_map_alerts_tab_href';
import {
  ServiceMapOptionsPanel,
  ServiceMapOptionsPanelToggle,
  type ServiceMapOrientation,
} from './service_map_options_panel';
import { ServiceMapLegend } from './service_map_legend';
import { AddToDashboardButton } from './add_to_dashboard_button';
import type { Environment } from '../../../../common/environment_rt';
import { isEnvironmentDefined } from '../../../../common/environment_filter_values';
import {
  isServiceNode,
  isServiceGroupNode,
  isServiceGroupBoxNode,
  type ServiceMapNode,
  type ServiceNodeData,
  type ServiceMapEdge as ServiceMapEdgeType,
} from '../../../../common/service_map';
import { useApmPluginContext } from '../../../context/apm_plugin/use_apm_plugin_context';
import { ServiceFlyout } from '../../shared/service_flyout';
import { SERVICE_FLYOUT_SOURCE_SERVICE_MAP } from '../../shared/service_flyout/constants';
import type { ServiceFlyoutOptions } from '../../shared/service_flyout/types';
import { useServiceMapFlyoutProps } from './use_service_map_flyout_props';
import { ServiceMapDiagnosticButton } from './service_map_diagnostic_button';
import { RequestFlyout } from '../../shared/request_flyout';
import { ServiceGroupEdgeFlyout } from '../../shared/request_flyout/service_group_edge_flyout';
import {
  isServiceGroupFlyoutEdge,
  useServiceMapEdgeFlyoutProps,
} from './use_service_map_edge_flyout_props';

type ServiceMapServiceNode = Node<ServiceNodeData>;

const nodeTypes: NodeTypes = {
  service: ServiceNode,
  serviceGroup: ServiceGroupNode,
  serviceGroupBox: ServiceGroupBoxNode,
  dependency: DependencyNode,
  groupedResources: GroupedResourcesNode,
};

/** Dependency / resource popovers only: service groups open or close in place instead. */
function shouldOpenNodePopover(node: ServiceMapNode): boolean {
  return !isServiceNode(node) && !isServiceGroupNode(node) && !isServiceGroupBoxNode(node);
}

const edgeTypes: EdgeTypes = {
  default: ServiceMapEdge,
};

/**
 * The edge the open flyout shows. A refresh keeps the selection id and takes the edge from the
 * current map. An empty map, such as while it reloads, keeps the last edge shown for that id.
 * The click-time edge is only the fallback until a refreshed edge has been shown.
 */
function edgeForOpenFlyout(
  selected: ServiceMapEdgeType | null,
  edges: ServiceMapEdgeType[],
  nodes: ServiceMapNode[],
  lastShown: ServiceMapEdgeType | null
): ServiceMapEdgeType | null {
  if (!selected) {
    return null;
  }
  const current = edges.find((edge) => edge.id === selected.id);
  if (current) {
    return current;
  }
  if (nodes.length > 0) {
    return null;
  }
  return lastShown?.id === selected.id ? lastShown : selected;
}

interface GraphProps {
  height: number | string;
  nodes: ServiceMapNode[];
  edges: ServiceMapEdgeType[];
  /** Currently focused service name (for service-specific map) */
  serviceName?: string;
  environment: Environment;
  kuery: string;
  start: string;
  end: string;
  flyoutOptions?: ServiceFlyoutOptions;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  /** When set, shows a "View in Service map" button that links to the global map. */
  fullMapHref?: string;
  /** When true, hides minimap, options panel, and navigation actions that don't apply in dashboard embeds. */
  isEmbedded?: boolean;
  /** When false, disables all click + drag operations except for zoom + pan */
  isInteractive?: boolean;
  /**
   * When true, shows the quick-filters toggle/menu and minimap even in embedded mode.
   * Used by the dashboard embeddable when the panel is maximized in view mode.
   */
  showEmbeddedControls?: boolean;
  /** Override for the popover's Focus map button visibility. Defaults to `!isEmbedded`. */
  showFocusMap?: boolean;
  /** Focus button always navigates, even for the currently focused service. */
  alwaysNavigateOnPopoverFocus?: boolean;
  /** Strip `kuery` from popover-built URLs (env still flows through). */
  clearKueryOnPopoverNavigation?: boolean;
  /**
   * Service names that get context highlight (frame, fill, primary node ring).
   * Blue edges/markers remain tied to explicit selection only.
   * Driven by the active `service.name` filter / Controls selection (multi-valued).
   */
  highlightedServiceNames?: string[];
  /** Controlled initial / current orientation when supplied. Falls back to internal `useState` otherwise. */
  mapOrientation?: ServiceMapOrientation;
  /** Called when orientation changes (Options panel or any other host control). */
  onMapOrientationChange?: (next: ServiceMapOrientation) => void;
  /** Controlled view filters when supplied (e.g. embeddable hydrating from persisted state). */
  viewFilters?: ServiceMapViewFilters;
  /** Called when view filters change in the options panel. */
  onViewFiltersChange?: (next: ServiceMapViewFilters) => void;
  /** Optional service group filter — forwarded to the "Add to dashboard" panel state. */
  serviceGroupId?: string;
  /**
   * Raw (possibly relative, e.g. `now-15m`) time range from the APM URL. Used by
   * "Add to dashboard" to seed the destination dashboard's global time so a relative
   * range stays live instead of being frozen to absolute timestamps. Falls back to the
   * resolved `start`/`end` when unavailable.
   */
  rangeFrom?: string;
  rangeTo?: string;
  /** Closed-groups count line rendered as a ReactFlow Panel overlay. */
  groupingCountLine?: string;
  /** Group by for the options panel. Missing when the map is not grouped. */
  groupBy?: ServiceMapGroupBy;
  onOpenGroup?: (groupId: string) => void;
  onCloseGroup?: (groupId: string) => void;
}

function GraphInner({
  height,
  nodes: initialNodes,
  edges: initialEdges,
  serviceName,
  environment,
  kuery,
  start,
  end,
  flyoutOptions,
  isFullscreen = false,
  onToggleFullscreen,
  fullMapHref,
  isInteractive = true,
  isEmbedded = false,
  showEmbeddedControls = false,
  showFocusMap,
  alwaysNavigateOnPopoverFocus,
  clearKueryOnPopoverNavigation,
  highlightedServiceNames,
  mapOrientation: controlledOrientation,
  onMapOrientationChange,
  viewFilters: controlledViewFilters,
  onViewFiltersChange,
  serviceGroupId,
  rangeFrom,
  rangeTo,
  groupingCountLine,
  groupBy,
  onOpenGroup,
  onCloseGroup,
}: GraphProps) {
  const { services } = useKibana<ApmPluginStartDeps & ApmServices>();
  const { telemetry } = services;
  const { core, share, lens, dataViews, plugins, observabilityAgentBuilder } =
    useApmPluginContext();
  const ServiceMapInvestigateButton = useMemo(
    () => observabilityAgentBuilder?.getServiceMapInvestigateButton(),
    [observabilityAgentBuilder]
  );
  const { euiTheme } = useEuiTheme();
  const { fitView, zoomIn, zoomOut, setCenter, getNodes, getNodesBounds, getViewport } =
    useReactFlow<ServiceMapNode>();
  const viewportWidth = useReactFlowStore((state) => state.width);
  const viewportHeight = useReactFlowStore((state) => state.height);
  const makeAlertsNavigateHandler = useServiceMapAlertsNavigateFactory();
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedNodeForPopover, setSelectedNodeForPopover] = useState<ServiceMapNode | null>(null);
  const [selectedServiceNodeForFlyout, setSelectedServiceNodeForFlyout] =
    useState<ServiceMapServiceNode | null>(null);
  const flyoutProps = useServiceMapFlyoutProps({
    selectedServiceNodeForFlyout,
    environment,
    flyoutOptions,
    start,
    end,
  });
  const [selectedEdgeForFlyout, setSelectedEdgeForFlyout] = useState<ServiceMapEdgeType | null>(
    null
  );
  const serviceMapId = useGeneratedHtmlId({ prefix: 'serviceMap' });
  const mapRegionRef = useRef<HTMLDivElement | null>(null);

  const [internalViewFilters, setInternalViewFilters] = useState<ServiceMapViewFilters>(() => {
    if (controlledViewFilters) {
      return controlledViewFilters;
    }
    return (
      parseViewFiltersFromAppState(readInitialAppStateFromRawUrl()) ??
      DEFAULT_SERVICE_MAP_VIEW_FILTERS
    );
  });
  const viewFilters = controlledViewFilters ?? internalViewFilters;
  // Keep a ref to the currently-effective view filters so function updaters always see the
  // latest "prev" — internalViewFilters can be stale when the host drives state via
  // `controlledViewFilters` (we never write back to internalViewFilters in that case).
  const viewFiltersRef = useRef(viewFilters);
  viewFiltersRef.current = viewFilters;
  const setViewFilters = useCallback(
    (updater: ServiceMapViewFilters | ((prev: ServiceMapViewFilters) => ServiceMapViewFilters)) => {
      const next =
        typeof updater === 'function'
          ? (updater as (prev: ServiceMapViewFilters) => ServiceMapViewFilters)(
              viewFiltersRef.current
            )
          : updater;
      setInternalViewFilters(next);
      onViewFiltersChange?.(next);
    },
    [onViewFiltersChange]
  );
  // Find-in-page is a standalone-only affordance (the options panel that hosts it never renders
  // when embedded), so the search query is purely internal state.
  const [searchQuery, setSearchQuery] = useState('');
  // Used to badge the controls toggle when the panel is collapsed but state is non-default.
  // Persisted view filters / search query keep the map "the same view" — but the options panel
  // itself stays closed on the dashboard (product feedback: it's an authoring affordance).
  const hasActiveControls =
    viewFilters.alertStatusFilter.length > 0 ||
    viewFilters.sloStatusFilter.length > 0 ||
    viewFilters.connectionFilter.length > 0 ||
    viewFilters.anomalySeverityFilter.length > 0 ||
    searchQuery.trim().length > 0;
  const [panelExpanded, setPanelExpanded] = useState(!isEmbedded);
  // When the panel is maximized in a dashboard (view mode), we show the quick-filters and minimap
  // even though we're embedded. In all other embedded states they stay hidden.
  const showControls = !isEmbedded || showEmbeddedControls;
  // Auto-open the quick-filters panel the moment the dashboard panel is maximized so users
  // immediately discover the controls. The user can still close it manually mid-session.
  useEffect(() => {
    if (showEmbeddedControls) {
      setPanelExpanded(true);
    }
  }, [showEmbeddedControls]);
  const [internalOrientation, setInternalOrientation] = useState<ServiceMapOrientation>(() => {
    if (controlledOrientation) {
      return controlledOrientation;
    }
    return parseMapOrientationFromAppState(readInitialAppStateFromRawUrl()) ?? 'horizontal';
  });
  const mapOrientation = controlledOrientation ?? internalOrientation;
  const setMapOrientation = useCallback(
    (next: ServiceMapOrientation) => {
      setInternalOrientation(next);
      onMapOrientationChange?.(next);
    },
    [onMapOrientationChange]
  );

  // Track the current selected node for use in layout effect without triggering re-layout
  const selectedNodeIdRef = useRef<string | null>(null);
  selectedNodeIdRef.current = selectedNodeId;
  const selectedEdgeForFlyoutRef = useRef<string | null>(null);
  selectedEdgeForFlyoutRef.current = selectedEdgeForFlyout?.id ?? null;
  // The last edge resolved from the map. An empty reload falls back to this, not the click-time edge.
  const lastShownEdgeRef = useRef<ServiceMapEdgeType | null>(null);
  const selectedServiceNodeForFlyoutRef = useRef<ServiceMapServiceNode | null>(null);
  selectedServiceNodeForFlyoutRef.current = selectedServiceNodeForFlyout;

  const { applyEdgeHighlighting } = useEdgeHighlighting();

  const { getAnimationDuration } = useReducedMotion();
  const getFitViewOptions = useCallback(
    (animate = true): FitViewOptions<ServiceMapNode> => ({
      padding: FIT_VIEW_PADDING,
      duration: animate ? getAnimationDuration(FIT_VIEW_DURATION) : 0,
    }),
    [getAnimationDuration]
  );

  // Camera placement used for both initial load and the "fit view" control. Most maps use fitView;
  // very large, sprawling maps center on the median node so the user lands on content rather than the
  // empty middle of the bounding box.
  const handleFitView = useCallback(
    (animate = true) => {
      const visibleNodes = getNodes().filter((node) => !node.hidden);
      const target = getServiceMapViewTarget({
        visibleNodes,
        bounds: getNodesBounds(visibleNodes),
        viewportWidth,
        viewportHeight,
      });

      if (target.kind === 'center') {
        setCenter(target.x, target.y, {
          zoom: MIN_ZOOM,
          duration: animate ? getAnimationDuration(FIT_VIEW_DURATION) : 0,
        });
        return;
      }

      fitView(getFitViewOptions(animate));
    },
    [
      getNodes,
      getNodesBounds,
      viewportWidth,
      viewportHeight,
      setCenter,
      getAnimationDuration,
      fitView,
      getFitViewOptions,
    ]
  );

  // The first time nodes appear we place the viewport without animation to avoid the visible
  // "hunt for center" caused by multiple animated fits on mount. Subsequent fits animate.
  const hasPerformedInitialFitRef = useRef(false);
  // Whether each group was closed or open at the last fit, to tell when one was opened or closed.
  const fitGroupsRef = useRef(new Map<string, GroupState>());
  // The group that was opened or closed and that the view has not moved to yet.
  const pendingGroupFitRef = useRef<SwitchedGroup | undefined>(undefined);

  // EBT + console fire once per failed layout computation (each useMemo re-run that throws),
  // not strictly once per page visit—intentional for measuring failure frequency.
  const onDagreLayoutFailure = useCallback(
    (error: unknown) => {
      telemetry.reportServiceMapDagreLayoutFallback(getDagreLayoutFailureDiagnostics(error));
      console.error('[APM Service map] Dagre.layout failed; using grid fallback.', error);
    },
    [telemetry]
  );

  const layoutedNodes = useMemo(
    () =>
      applyServiceMapLayout(
        initialNodes,
        initialEdges,
        {
          rankdir: mapOrientation === 'vertical' ? 'TB' : 'LR',
        },
        onDagreLayoutFailure
      ),
    [initialNodes, initialEdges, mapOrientation, onDagreLayoutFailure]
  );

  const { filterOptionCounts, nodesAfterFilters, edgesAfterFilters } = useServiceMapFilterState({
    layoutedNodes,
    initialNodes,
    initialEdges,
    viewFilters,
    mapOrientation,
    onDagreLayoutFailure,
  });
  const openEdge = edgeForOpenFlyout(
    selectedEdgeForFlyout,
    edgesAfterFilters,
    nodesAfterFilters,
    lastShownEdgeRef.current
  );
  useEffect(() => {
    if (!selectedEdgeForFlyout) {
      lastShownEdgeRef.current = null;
      return;
    }
    const current = edgesAfterFilters.find((edge) => edge.id === selectedEdgeForFlyout.id);
    if (current) {
      lastShownEdgeRef.current = current;
      return;
    }
    if (nodesAfterFilters.length > 0) {
      lastShownEdgeRef.current = null;
    }
  }, [selectedEdgeForFlyout, edgesAfterFilters, nodesAfterFilters]);
  const { connection: edgeFlyoutConnection, reverseConnection: edgeFlyoutReverseConnection } =
    useServiceMapEdgeFlyoutProps({ selectedEdgeForFlyout: openEdge });

  const highlightedNodeIds = useMemo(() => {
    if (!highlightedServiceNames?.length) {
      return undefined;
    }
    const selected = new Set(highlightedServiceNames);
    const ids = new Set<string>();
    for (const node of nodesAfterFilters) {
      if (isServiceNode(node) && selected.has(node.id)) {
        ids.add(node.id);
      } else if (
        isServiceGroupNode(node) &&
        node.data.memberServiceIds.some((memberId) => selected.has(memberId))
      ) {
        ids.add(node.id);
      }
    }
    return ids;
  }, [nodesAfterFilters, highlightedServiceNames]);

  const nodesWithContextHighlight = useMemo(
    () =>
      nodesAfterFilters.map((n) => {
        if (!isServiceNode(n) && !isServiceGroupNode(n)) {
          return n;
        }
        const contextHighlight = Boolean(highlightedNodeIds?.has(n.id));
        return { ...n, data: { ...n.data, contextHighlight } };
      }),
    [nodesAfterFilters, highlightedNodeIds]
  );

  const [nodes, setNodes, onNodesChange] = useNodesState<ServiceMapNode>(nodesWithContextHighlight);
  const { slideNodes, finishSlide } = useNodeSlideAnimation(setNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<ServiceMapEdgeType>(edgesAfterFilters);

  useEffect(() => {
    setNodes(nodesWithContextHighlight);

    const highlightedEdges = applyEdgeHighlighting(edgesAfterFilters, {
      selectedNodeId: selectedEdgeForFlyoutRef.current ? null : selectedNodeIdRef.current,
      selectedEdgeId: selectedEdgeForFlyoutRef.current,
    });

    const edgesWithContextHighlight =
      highlightedNodeIds && highlightedNodeIds.size > 0
        ? highlightedEdges.map((edge) => ({
            ...edge,
            data: {
              ...edge.data,
              sourceContextHighlight: highlightedNodeIds.has(edge.source),
              targetContextHighlight: highlightedNodeIds.has(edge.target),
            },
          }))
        : highlightedEdges;

    setEdges(edgesWithContextHighlight as ServiceMapEdgeType[]);

    // Opening or closing a group re-lays out the whole map. Fitting all of it would shrink the group
    // that was just opened to a few pixels on a big map, so the view follows that group instead.
    const { currentGroups, switchedGroup: newlySwitchedGroup } = getSwitchedGroup(
      fitGroupsRef.current,
      nodesWithContextHighlight
    );
    fitGroupsRef.current = currentGroups;
    // Kept until the view has moved: if this effect runs again before the timer below does, that
    // run's timer takes over, and it has to frame the group too, not fit the whole map.
    if (newlySwitchedGroup) {
      pendingGroupFitRef.current = newlySwitchedGroup;
    }

    if (nodesAfterFilters.length > 0) {
      const isInitialFit = !hasPerformedInitialFitRef.current;
      hasPerformedInitialFitRef.current = true;
      const timer = setTimeout(() => {
        const switchedGroup = pendingGroupFitRef.current;
        pendingGroupFitRef.current = undefined;
        // Only a group that is shown: React Flow leaves hidden nodes out of the fit, and a filter can
        // hide the group before this runs, which would leave the view where it was.
        if (
          !switchedGroup ||
          !nodesWithContextHighlight.some(({ id, hidden }) => id === switchedGroup.id && !hidden)
        ) {
          handleFitView(!isInitialFit);
          return;
        }
        // An opened group fills the view, at a readable size; a closed one is centred at the zoom
        // the user is at, as a single node would otherwise be zoomed in on.
        const { zoom } = getViewport();
        fitView({
          nodes: [{ id: switchedGroup.id }],
          padding: FIT_VIEW_PADDING,
          duration: getAnimationDuration(FIT_VIEW_DURATION),
          ...(switchedGroup.isOpened
            ? { maxZoom: OPENED_GROUP_MAX_ZOOM }
            : { minZoom: zoom, maxZoom: zoom }),
        });
      }, FIT_VIEW_DEFER_MS);
      return () => clearTimeout(timer);
    }
  }, [
    nodesWithContextHighlight,
    edgesAfterFilters,
    setNodes,
    setEdges,
    handleFitView,
    fitView,
    getViewport,
    getAnimationDuration,
    applyEdgeHighlighting,
    nodesAfterFilters.length,
    highlightedNodeIds,
  ]);

  const handleNodeClick: NodeMouseHandler<ServiceMapNode> = useCallback(
    (_, node) => {
      // The box of an open group is only a frame: it closes from its button or the keyboard.
      if (isServiceGroupBoxNode(node)) {
        return;
      }
      if (onOpenGroup && isServiceGroupNode(node)) {
        onOpenGroup(node.id);
        return;
      }
      // Use ref so toggle logic always matches last committed selection without stale closure issues,
      // and keep this callback stable for React Flow.
      const newSelectedId = selectedNodeIdRef.current === node.id ? null : node.id;
      setSelectedNodeId(newSelectedId);
      setEdges((currentEdges) =>
        applyEdgeHighlighting(currentEdges, {
          selectedNodeId: newSelectedId,
          selectedEdgeId: null,
        })
      );
      setSelectedNodeForPopover(newSelectedId && shouldOpenNodePopover(node) ? node : null);
      setSelectedServiceNodeForFlyout(newSelectedId && isServiceNode(node) ? node : null);
      setSelectedEdgeForFlyout(null);
    },
    [setEdges, applyEdgeHighlighting, onOpenGroup]
  );
  const handleEdgeClick: EdgeMouseHandler<ServiceMapEdgeType> = useCallback(
    (_, edge) => {
      setSelectedNodeId(null);
      setSelectedNodeForPopover(null);
      setSelectedServiceNodeForFlyout(null);
      const newSelectedEdge = selectedEdgeForFlyout?.id === edge.id ? null : edge;
      setSelectedEdgeForFlyout(newSelectedEdge);
      setEdges((currentEdges) =>
        applyEdgeHighlighting(currentEdges, {
          selectedNodeId: null,
          selectedEdgeId: newSelectedEdge?.id ?? null,
        })
      );
    },
    [selectedEdgeForFlyout, setEdges, applyEdgeHighlighting]
  );

  // The calls between the services of an open group are faint until the pointer is on one of them.
  const { setHoveredNodeId } = useServiceMapHoverStore();
  const handleNodeMouseEnter: NodeMouseHandler<ServiceMapNode> = useCallback(
    (_, node) => setHoveredNodeId(node.id),
    [setHoveredNodeId]
  );
  const handleNodeMouseLeave = useCallback(() => setHoveredNodeId(null), [setHoveredNodeId]);

  useClearHoverOfGoneNode(nodes);

  // A map that stops being interactive loses its mouse leave handler, so the hover would stay.
  useEffect(() => {
    if (!isInteractive) {
      setHoveredNodeId(null);
    }
  }, [isInteractive, setHoveredNodeId]);

  const handlePaneClick = useCallback(() => {
    // Pane clicks don't close the service flyout or the edge flyout: both survive map interaction.
    if (selectedServiceNodeForFlyoutRef.current) return;
    if (selectedEdgeForFlyoutRef.current) return;

    setSelectedNodeId(null);
    setSelectedNodeForPopover(null);
    setSelectedServiceNodeForFlyout(null);
    setSelectedEdgeForFlyout(null);
    setNodes((currentNodes) =>
      currentNodes.map((n) => ({
        ...n,
        selected: false,
      }))
    );
    setEdges((currentEdges) => applyEdgeHighlighting(currentEdges, null));
  }, [setNodes, setEdges, applyEdgeHighlighting]);

  const handlePopoverClose = useCallback(() => {
    setSelectedNodeId(null);
    setSelectedNodeForPopover(null);
    setSelectedServiceNodeForFlyout(null);
    setSelectedEdgeForFlyout(null);
    setNodes((currentNodes) =>
      currentNodes.map((n) => ({
        ...n,
        selected: false,
      }))
    );
    setEdges((currentEdges) => applyEdgeHighlighting(currentEdges, null));
  }, [setNodes, setEdges, applyEdgeHighlighting]);

  // A selected node that is gone, such as a member of a group that was closed, takes with it
  // whatever was open for it. Not while the map is empty, e.g. when it reloads.
  useEffect(() => {
    if (
      selectedNodeId &&
      nodesAfterFilters.length > 0 &&
      !nodesAfterFilters.some((n) => n.id === selectedNodeId)
    ) {
      handlePopoverClose();
    }
  }, [nodesAfterFilters, selectedNodeId, handlePopoverClose]);

  const flyoutSource = SERVICE_FLYOUT_SOURCE_SERVICE_MAP;

  useEffect(() => {
    if (selectedNodeId && nodesAfterFilters.some((n) => n.id === selectedNodeId && n.hidden)) {
      handlePopoverClose();
    }
  }, [nodesAfterFilters, selectedNodeId, handlePopoverClose]);

  // An edge that cannot open a flyout is not left selected. A group edge opens its own flyout
  // even when the merged edge has no single connection.
  useEffect(() => {
    if (openEdge && !edgeFlyoutConnection && !isServiceGroupFlyoutEdge(openEdge)) {
      handlePopoverClose();
    }
  }, [openEdge, edgeFlyoutConnection, handlePopoverClose]);

  // Close the edge flyout when the source or the target of its edge is filtered out, or the edge is
  // gone, such as a call inside a group that was closed. Not while the map is empty, e.g. when it
  // reloads.
  useEffect(() => {
    if (!selectedEdgeForFlyout) return;
    const { id, source, target } = selectedEdgeForFlyout;
    const isHidden = nodesAfterFilters.some(
      (n) => (n.id === source || n.id === target) && n.hidden
    );
    const isGone =
      nodesAfterFilters.length > 0 && !edgesAfterFilters.some((edge) => edge.id === id);
    if (isHidden || isGone) handlePopoverClose();
  }, [nodesAfterFilters, edgesAfterFilters, selectedEdgeForFlyout, handlePopoverClose]);

  const requestFlyoutDeps = useMemo(
    () => ({ core, share, lens, dataViews }),
    [core, share, lens, dataViews]
  );

  useEffect(() => {
    // Find-in-page (and its Cmd/Ctrl+K shortcut) only exists in the standalone view; when
    // embedded the search box isn't rendered, so the shortcut would be a silent no-op.
    if (isEmbedded) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.key.toLowerCase() !== 'k') {
        return;
      }
      const active = document.activeElement;
      const inMapRegion = Boolean(active && mapRegionRef.current?.contains(active));
      const isBareDocumentFocus =
        active == null || active === document.body || active === document.documentElement;

      if (!inMapRegion && !isBareDocumentFocus) {
        return;
      }
      if (
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        (active instanceof HTMLElement && active.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      setPanelExpanded(true);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          focusServiceMapFindInput();
        });
      });
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isEmbedded]);

  const handleDragStart = useCallback(() => {
    // Only the node popover closes on drag: the flyouts survive panning.
    if (selectedNodeForPopover) {
      handlePopoverClose();
    }
  }, [selectedNodeForPopover, handlePopoverClose]);

  // Nodes that are still sliding into place go there at once, unless they are being dragged.
  const handleNodeDragStart: OnNodeDrag<ServiceMapNode> = useCallback(
    (_event, _node, draggedNodes) => {
      handleDragStart();
      finishSlide(new Set(draggedNodes.map(({ id }) => id)));
    },
    [handleDragStart, finishSlide]
  );

  // Dropped nodes stay where they were put, and the nodes they overlap slide out of the way. React
  // Flow has not rendered the final drag positions yet, so the dropped nodes come from the drag.
  const handleNodeDragStop: OnNodeDrag<ServiceMapNode> = useCallback(
    (_event, _node, draggedNodes) => {
      const droppedNodesById = new Map(draggedNodes.map((node) => [node.id, node] as const));
      const currentNodes = getNodes().map((node) => droppedNodesById.get(node.id) ?? node);
      const resolvedNodes = resolveNodeCollisions(currentNodes, new Set(droppedNodesById.keys()));
      slideNodes(getNodeMoves(currentNodes, resolvedNodes));
    },
    [getNodes, slideNodes]
  );

  // Handle node selection from keyboard navigation
  const handleKeyboardNodeSelect = useCallback(
    (node: ServiceMapNode | null) => {
      // Enter / Space on a group opens it, and on the box of an open group closes it.
      if (node && onCloseGroup && isServiceGroupBoxNode(node)) {
        onCloseGroup(node.id);
        return;
      }
      if (node && onOpenGroup && isServiceGroupNode(node)) {
        onOpenGroup(node.id);
        return;
      }
      if (node) {
        setSelectedNodeId(node.id);
        setSelectedNodeForPopover(shouldOpenNodePopover(node) ? node : null);
        setSelectedServiceNodeForFlyout(isServiceNode(node) ? node : null);
        setSelectedEdgeForFlyout(null);
        setEdges((currentEdges) =>
          applyEdgeHighlighting(currentEdges, {
            selectedNodeId: node.id,
            selectedEdgeId: null,
          })
        );
      } else {
        handlePopoverClose();
      }
    },
    [setEdges, applyEdgeHighlighting, handlePopoverClose, onOpenGroup, onCloseGroup]
  );

  // Handle edge selection from keyboard navigation
  const handleKeyboardEdgeSelect = useCallback(
    (edge: ServiceMapEdgeType | null) => {
      if (edge) {
        setSelectedNodeId(null);
        setSelectedNodeForPopover(null);
        setSelectedServiceNodeForFlyout(null);
        setSelectedEdgeForFlyout(edge);
        setEdges((currentEdges) =>
          applyEdgeHighlighting(currentEdges, {
            selectedNodeId: null,
            selectedEdgeId: edge.id,
          })
        );
      } else {
        handlePopoverClose();
      }
    },
    [setEdges, applyEdgeHighlighting, handlePopoverClose]
  );

  // Use keyboard navigation hook for accessibility
  const { screenReaderAnnouncement, announce } = useKeyboardNavigation({
    nodes,
    edges,
    selectedNodeId,
    selectedNodeForPopover,
    selectedEdgeForFlyout,
    onNodeSelect: handleKeyboardNodeSelect,
    onEdgeSelect: handleKeyboardEdgeSelect,
    onPopoverClose: handlePopoverClose,
    isInteractive,
    containerRef: mapRegionRef,
  });

  // A group keeps its id when it opens or closes, and React Flow keeps the element of a node with the
  // same id, but the button or shape inside it that had the focus is replaced and the focus would be
  // lost with it. So when a group switches between closed and open, the focus moves to its element.
  // It is announced here, from the state that was committed, so it is also for a group opened with
  // the pointer or closed with the button of its box, and not only for the keys.
  const announcedGroupsRef = useRef(new Map<string, GroupState>());
  useEffect(() => {
    const { currentGroups, switchedGroup } = getSwitchedGroup(announcedGroupsRef.current, nodes);
    announcedGroupsRef.current = currentGroups;

    if (!switchedGroup) {
      return;
    }
    const { id, label: groupLabel, isOpened } = switchedGroup;
    announce(
      isOpened
        ? i18n.translate('xpack.apm.serviceMap.groupOpened', {
            defaultMessage: 'Opened group {groupLabel}. Press Enter or Escape on it to close.',
            values: { groupLabel },
          })
        : i18n.translate('xpack.apm.serviceMap.groupClosed', {
            defaultMessage: 'Closed group {groupLabel}.',
            values: { groupLabel },
          })
    );
    findElementByDataId(mapRegionRef.current, id)?.focus();
  }, [nodes, announce]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Not when something else took the Escape, such as closing an open group
      if (e.key === keys.ESCAPE && !e.defaultPrevented && isFullscreen && onToggleFullscreen) {
        e.preventDefault();
        onToggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen, onToggleFullscreen]);

  const fullscreenButtonLabel = isFullscreen
    ? i18n.translate('xpack.apm.serviceMap.fullScreenExitButton', {
        defaultMessage: 'Exit fullscreen (esc)',
      })
    : i18n.translate('xpack.apm.serviceMap.fullScreenButton', {
        defaultMessage: 'Enter fullscreen',
      });

  const viewInServiceMapButtonLabel = i18n.translate(
    'xpack.apm.serviceMap.viewInServiceMapButton',
    {
      defaultMessage: 'View in Service map',
    }
  );

  const zoomInLabel = i18n.translate('xpack.apm.serviceMap.zoomInControl', {
    defaultMessage: 'Zoom In',
  });
  const zoomOutLabel = i18n.translate('xpack.apm.serviceMap.zoomOutControl', {
    defaultMessage: 'Zoom Out',
  });
  const fitViewLabel = i18n.translate('xpack.apm.serviceMap.fitViewControl', {
    defaultMessage: 'Fit View',
  });

  const containerStyle = useMemo(
    () => ({
      height,
      width: '100%',
      overflow: 'auto',
      zIndex: Number(euiTheme.levels.content) + 1,
      background: `linear-gradient(
        90deg,
        ${euiTheme.colors.backgroundBasePlain}
          calc(${euiTheme.size.l} - calc(${euiTheme.size.xs} / 2)),
        transparent 1%
      )
      center,
      linear-gradient(
        ${euiTheme.colors.backgroundBasePlain}
          calc(${euiTheme.size.l} - calc(${euiTheme.size.xs} / 2)),
        transparent 1%
      )
      center,
      ${euiTheme.colors.lightShade}`,
      backgroundSize: `${euiTheme.size.l} ${euiTheme.size.l}`,
    }),
    [height, euiTheme]
  );

  const topLeftToolbarStyles = useMemo(
    () => css`
      display: flex;
      flex-direction: row;
      gap: ${euiTheme.size.s};
      align-items: flex-start;
      margin: ${euiTheme.size.s};
    `,
    [euiTheme]
  );

  /** Stacks the options toggle and zoom controls; stays in place regardless of menu state. */
  const topLeftToolbarColumnStyles = useMemo(
    () => css`
      display: flex;
      flex-direction: column;
      gap: ${euiTheme.size.s};
      align-items: flex-start;
    `,
    [euiTheme]
  );

  /** Match ServiceMapOptionsPanel show/hide controls: `EuiButtonIcon` empty + hit target. */
  const mapToolbarControlIconCss = useMemo(
    () => css`
      min-inline-size: calc(${euiTheme.size.base} * 2);
      min-block-size: calc(${euiTheme.size.base} * 2);
    `,
    [euiTheme]
  );

  const serviceMapZoomControlsPanelCss = useMemo(
    () => css`
      z-index: ${euiTheme.levels.content};

      @media (max-width: 960px) {
        margin: ${euiTheme.size.xxs} !important;
        overflow: auto;
      }
    `,
    [euiTheme]
  );

  const screenReaderInstructions = i18n.translate('xpack.apm.serviceMap.screenReaderInstructions', {
    defaultMessage:
      'This is an interactive service map showing application services and their dependencies. ' +
      'Use Tab to navigate between service nodes. Use Arrow keys to move between adjacent nodes. ' +
      'Press Enter or Space to select a node and view its details including connections. ' +
      'Press Escape to close the details panel. ' +
      'When focus is in the map region or on the page background (no text field focused), press Command K or Control K to open find in page and focus the search field. ' +
      'The options panel and zoom controls in the top left allow you to filter, change layout, zoom in, zoom out, and fit the view.',
  });
  // Its own message, added only to a map that has groups, so the one above keeps its translations.
  const hasGroups = nodes.some((node) => isServiceGroupNode(node) || isServiceGroupBoxNode(node));
  const groupScreenReaderInstructions = i18n.translate(
    'xpack.apm.serviceMap.screenReaderInstructions.groups',
    {
      defaultMessage:
        'Press Enter or Space on a group to open it, and Enter or Escape on an open group to close it.',
    }
  );

  return (
    <ServiceMapInteractivityProvider isInteractive={isInteractive}>
      <ServiceMapHighlightProvider>
        <ServiceMapAlertsNavigateProvider makeAlertsNavigateHandler={makeAlertsNavigateHandler}>
          <div
            ref={mapRegionRef}
            css={css(containerStyle)}
            data-test-subj="serviceMapGraph"
            role="group"
            tabIndex={0}
            aria-label={i18n.translate('xpack.apm.serviceMap.regionLabel', {
              defaultMessage: 'Service map with {nodeCount} services and dependencies.',
              values: { nodeCount: nodes.filter((node) => !isServiceGroupBoxNode(node)).length },
            })}
            aria-describedby={serviceMapId}
          >
            <EuiScreenReaderOnly>
              <div id={serviceMapId}>
                {hasGroups
                  ? `${screenReaderInstructions} ${groupScreenReaderInstructions}`
                  : screenReaderInstructions}
              </div>
            </EuiScreenReaderOnly>
            <EuiScreenReaderLive>{screenReaderAnnouncement}</EuiScreenReaderLive>
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              {...(isInteractive && {
                onNodesChange,
                onEdgesChange,
                onNodeClick: handleNodeClick,
                onNodeMouseEnter: handleNodeMouseEnter,
                onNodeMouseLeave: handleNodeMouseLeave,
                onEdgeClick: handleEdgeClick,
                onPaneClick: handlePaneClick,
                onMoveStart: handleDragStart,
                onNodeDragStart: handleNodeDragStart,
                onNodeDragStop: handleNodeDragStop,
              })}
              minZoom={MIN_ZOOM}
              maxZoom={MAX_ZOOM}
              proOptions={{ hideAttribution: true }}
              nodesDraggable={isInteractive}
              nodesConnectable={false}
              nodesFocusable={isInteractive}
              edgesFocusable={false}
            >
              <Background gap={24} size={1} color={euiTheme.colors.lightShade} />
              {initialNodes.length > 0 && nodes.length === 0 && (
                <Panel position="top-center">
                  <EuiEmptyPrompt
                    iconType="filter"
                    titleSize="xs"
                    title={
                      <h2>
                        {i18n.translate('xpack.apm.serviceMap.noNodesMatchFiltersTitle', {
                          defaultMessage: 'No services match these filters',
                        })}
                      </h2>
                    }
                    body={
                      <p>
                        {i18n.translate('xpack.apm.serviceMap.noNodesMatchFiltersBody', {
                          defaultMessage:
                            'Try removing or changing the view filters to see services again.',
                        })}
                      </p>
                    }
                    data-test-subj="serviceMapNoNodesMatchFilters"
                  />
                </Panel>
              )}
              <Panel position="top-left" css={topLeftToolbarStyles}>
                <div css={topLeftToolbarColumnStyles}>
                  {showControls && (
                    <ServiceMapOptionsPanelToggle
                      isExpanded={panelExpanded}
                      onExpandedChange={setPanelExpanded}
                      hasActiveControls={hasActiveControls}
                    />
                  )}
                  <EuiPanel
                    hasBorder
                    hasShadow={false}
                    paddingSize="none"
                    borderRadius="m"
                    grow={false}
                    data-testid="rf__controls"
                    data-test-subj="serviceMapControls"
                    css={serviceMapZoomControlsPanelCss}
                  >
                    <EuiFlexGroup
                      direction="column"
                      gutterSize="none"
                      alignItems="center"
                      justifyContent="center"
                      responsive={false}
                    >
                      <EuiToolTip content={zoomInLabel} disableScreenReaderOutput>
                        <EuiButtonIcon
                          display="empty"
                          color="text"
                          size="s"
                          iconType="plus"
                          onClick={() => zoomIn()}
                          aria-label={zoomInLabel}
                          data-test-subj="serviceMapZoomInButton"
                          css={mapToolbarControlIconCss}
                        />
                      </EuiToolTip>
                      <EuiToolTip content={zoomOutLabel} disableScreenReaderOutput>
                        <EuiButtonIcon
                          display="empty"
                          color="text"
                          size="s"
                          iconType="minus"
                          onClick={() => zoomOut()}
                          aria-label={zoomOutLabel}
                          data-test-subj="serviceMapZoomOutButton"
                          css={mapToolbarControlIconCss}
                        />
                      </EuiToolTip>
                      <EuiToolTip content={fitViewLabel} disableScreenReaderOutput>
                        <EuiButtonIcon
                          display="empty"
                          color="text"
                          size="s"
                          iconType="crosshair"
                          onClick={() => handleFitView()}
                          aria-label={fitViewLabel}
                          data-test-subj="serviceMapFitViewButton"
                          css={mapToolbarControlIconCss}
                        />
                      </EuiToolTip>
                      {fullMapHref && (
                        <EuiToolTip content={viewInServiceMapButtonLabel} disableScreenReaderOutput>
                          <EuiButtonIcon
                            display="empty"
                            color="text"
                            size="s"
                            iconType="apps"
                            href={fullMapHref}
                            aria-label={viewInServiceMapButtonLabel}
                            data-test-subj="serviceMapViewFullMapButton"
                            css={mapToolbarControlIconCss}
                          />
                        </EuiToolTip>
                      )}
                      {onToggleFullscreen && (
                        <EuiToolTip content={fullscreenButtonLabel} disableScreenReaderOutput>
                          <EuiButtonIcon
                            display="empty"
                            color="text"
                            size="s"
                            iconType={isFullscreen ? 'fullScreenExit' : 'fullScreen'}
                            onClick={onToggleFullscreen}
                            aria-label={fullscreenButtonLabel}
                            data-test-subj="serviceMapFullScreenButton"
                            css={mapToolbarControlIconCss}
                          />
                        </EuiToolTip>
                      )}
                    </EuiFlexGroup>
                  </EuiPanel>
                  <EuiPanel
                    hasBorder
                    hasShadow={false}
                    paddingSize="none"
                    borderRadius="m"
                    grow={false}
                  >
                    <ServiceMapLegend controlIconCss={mapToolbarControlIconCss} />
                  </EuiPanel>
                </div>
                {showControls && panelExpanded && (
                  <ServiceMapOptionsPanel
                    nodes={nodesAfterFilters}
                    filterOptionCounts={filterOptionCounts}
                    connectionFilter={viewFilters.connectionFilter}
                    onConnectionFilterChange={(next) =>
                      setViewFilters((prev) => ({ ...prev, connectionFilter: next }))
                    }
                    alertStatusFilter={viewFilters.alertStatusFilter}
                    onAlertStatusFilterChange={(next) =>
                      setViewFilters((prev) => ({ ...prev, alertStatusFilter: next }))
                    }
                    sloStatusFilter={viewFilters.sloStatusFilter}
                    onSloStatusFilterChange={(next) =>
                      setViewFilters((prev) => ({ ...prev, sloStatusFilter: next }))
                    }
                    anomalySeverityFilter={viewFilters.anomalySeverityFilter}
                    onAnomalySeverityFilterChange={(next) =>
                      setViewFilters((prev) => ({ ...prev, anomalySeverityFilter: next }))
                    }
                    mapOrientation={mapOrientation}
                    onMapOrientationChange={setMapOrientation}
                    groupBy={groupBy}
                    searchQuery={searchQuery}
                    onSearchQueryChange={setSearchQuery}
                  />
                )}
              </Panel>
              {!isEmbedded && (
                <Panel position="top-right" css={topLeftToolbarStyles}>
                  {ServiceMapInvestigateButton && (
                    <ServiceMapInvestigateButton
                      rangeFrom={rangeFrom ?? start}
                      rangeTo={rangeTo ?? end}
                      environment={isEnvironmentDefined(environment) ? environment : undefined}
                      kuery={kuery || undefined}
                      serviceGroupId={serviceGroupId}
                      highlightedServiceNames={highlightedServiceNames}
                    />
                  )}
                  <ServiceMapDiagnosticButton
                    selection={selectedServiceNodeForFlyout ?? undefined}
                  />
                  <EuiPanel
                    hasBorder
                    hasShadow={false}
                    paddingSize="none"
                    borderRadius="m"
                    grow={false}
                  >
                    <AddToDashboardButton
                      environment={environment}
                      kuery={kuery}
                      start={start}
                      end={end}
                      rangeFrom={rangeFrom}
                      rangeTo={rangeTo}
                      serviceName={serviceName}
                      serviceGroupId={serviceGroupId}
                      mapOrientation={mapOrientation}
                      viewFilters={viewFilters}
                      controlIconCss={mapToolbarControlIconCss}
                    />
                  </EuiPanel>
                </Panel>
              )}
              {showControls && <ServiceMapMinimap />}
              <ServiceMapGroupingCountLine countLine={groupingCountLine} />
            </ReactFlow>
            <MapPopover
              selectedNode={selectedNodeForPopover}
              focusedServiceName={serviceName}
              environment={environment}
              kuery={kuery}
              start={start}
              end={end}
              onClose={handlePopoverClose}
              isEmbedded={isEmbedded}
              showFocusMap={showFocusMap}
              alwaysNavigateOnFocus={alwaysNavigateOnPopoverFocus}
              clearKueryOnNavigation={clearKueryOnPopoverNavigation}
            />
            {flyoutProps && (
              <ServiceFlyout
                key={flyoutProps.service.name}
                service={flyoutProps.service}
                deps={{ core, share, lens, dataViews, alerting: plugins.alerting }}
                filters={flyoutProps.filters}
                telemetry={{ client: telemetry, source: flyoutSource }}
                onClose={handlePopoverClose}
              />
            )}
            {openEdge && isServiceGroupFlyoutEdge(openEdge) ? (
              <ServiceGroupEdgeFlyout
                key={openEdge.id}
                edge={openEdge}
                deps={requestFlyoutDeps}
                environment={environment}
                rangeFrom={rangeFrom ?? start}
                rangeTo={rangeTo ?? end}
                onClose={handlePopoverClose}
              />
            ) : (
              edgeFlyoutConnection && (
                <RequestFlyout
                  key={openEdge?.id}
                  deps={requestFlyoutDeps}
                  connection={edgeFlyoutConnection}
                  reverseConnection={edgeFlyoutReverseConnection}
                  environment={environment}
                  rangeFrom={rangeFrom ?? start}
                  rangeTo={rangeTo ?? end}
                  onClose={handlePopoverClose}
                />
              )
            )}
          </div>
        </ServiceMapAlertsNavigateProvider>
      </ServiceMapHighlightProvider>
    </ServiceMapInteractivityProvider>
  );
}

export function ServiceMapGraph(props: GraphProps) {
  return (
    <ReactFlowProvider>
      <ServiceMapHoverProvider>
        <ServiceMapGroupActionsProvider closeGroup={props.onCloseGroup}>
          <GraphInner {...props} />
        </ServiceMapGroupActionsProvider>
      </ServiceMapHoverProvider>
    </ReactFlowProvider>
  );
}
