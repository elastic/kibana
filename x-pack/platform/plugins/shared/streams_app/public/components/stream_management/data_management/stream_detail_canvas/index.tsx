/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiFlexGroup,
  EuiLoadingSpinner,
  EuiProgress,
  EuiScreenReaderOnly,
  useEuiTheme,
} from '@elastic/eui';
import type { IconType } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useSelector } from '@xstate/react';
import {
  useEdgesState,
  useNodesState,
  type NodeChange,
  type NodeMouseHandler,
  type OnConnect,
  type OnConnectStart,
  type OnNodesDelete,
  type OnReconnect,
} from '@xyflow/react';
import type { ResolvedDestinationIndex } from '@kbn/streams-plugin/common';
import { useKibana } from '../../../../hooks/use_kibana';
import { usePageLeavePrompt } from '../../../../hooks/use_page_leave_prompt';
import { useStreamsPrivileges } from '../../../../hooks/use_streams_privileges';
import { useTimefilter } from '../../../../hooks/use_timefilter';
import { useUnitId } from '../../../../hooks/use_unit_id';
import {
  buildUnitCanvasGraph,
  withRoutingDiagnostics,
  configuredDestinationNodeId,
  configuredSourceNodeId,
  readConfiguredDestinationId,
  readLineOrigin,
  readLineTarget,
} from './build_unit_connection_edges';
import { CanvasContextMenu, type CanvasContextMenuTarget } from './canvas_context_menu';
import { CanvasEmptyState } from './canvas_empty_state';
import { FlowHighlightProvider, useHoveredFlow } from './canvas_flow_highlight';
import {
  CanvasUnsavedLegend,
  CanvasUnsavedMarksProvider,
  useUnsavedAriaLabels,
} from './canvas_unsaved_marks';
import { UnitReviewModal } from './unit_review_modal';
import { useUnitReviewCheck } from './use_unit_review_check';
import { UnitDiscardModal } from './unit_discard_modal';
import { SavedUnitChangedCallout } from './saved_unit_changed_callout';
import { isSavedUnitReloadBusy, useSavedUnitWarning } from './use_saved_unit_watch';
import { CanvasSaveArea } from './canvas_save_area';
import { getUnitProblems } from '../../../../services/unit_problems';
import { applyCanvasSearch, resolveCanvasSearch } from './canvas_search';
import { CanvasSearchBar } from './canvas_search_bar';
import { CanvasSearchOverlay } from './canvas_search_overlay';
import { CanvasConnectionTip } from './canvas_connection_tip';
import { CanvasShell, getCanvasContainerStyles } from './canvas_shell';
import { PendingConnectionProvider } from './canvas_connection_highlight';
import { usePendingConnection } from './use_pending_connection';
import { CanvasToolbar } from './canvas_toolbar';
import { CanvasReadOnlyProvider } from './canvas_read_only_context';
import { UnitReadOnlyCallout } from '../../../streams_layout/unit_read_only_callout';
import { applyLayout } from './layout';
import { useCanvasKeyboardShortcuts } from './use_canvas_a11y';
import { useCanvasContextMenu } from './use_canvas_context_menu';
import { useCanvasHistory } from './use_canvas_history';
import { useCloseRemovedDestinationFlyout } from './use_close_removed_destination_flyout';
import { useSyncCanvasGraph } from './use_sync_canvas_graph';
import { useStagedSourceConnectedDestinationIds } from './use_staged_source_connected_destination_ids';
import { useSyncStatsWithSavedUnit } from './use_sync_stats_with_saved_unit';
import { IndexInspectFlyout } from '../../../index_inspect/index_inspect_flyout';
import type { IndexInspectTabId } from '../../../index_inspect/types';
import {
  DESTINATION_NODE_TYPE,
  PROCESSING_NODE_TYPE,
  ROUTING_NODE_TYPE,
  SOURCE_NODE_TYPE,
  type ClassicCanvasEdge,
  type ClassicCanvasGraph,
  type ClassicCanvasNode,
  type DestinationNode,
  type SourceNode,
} from './types';
import { useKbnUrlStateStorageFromRouterContext } from '../../../../util/kbn_url_state_context';
import {
  CanvasStateContextProvider,
  useBindCanvasCreateHistory,
  useCanvasEvents,
  useCanvasUnitChanges,
  useCanvasRoutingSignalEdits,
  useCanvasCanWatchSavedUnit,
  useCanvasSaveConflict,
  useCanvasSaveDiagnostics,
  useCanvasSaveError,
  useCanvasDiscardError,
  useCanvasIsDiscarding,
  useCanvasIsInitializing,
  useCanvasIsReloading,
  useCanvasIsSaving,
  useCanvasFlyoutStagedUnit,
  useCanvasIsUnitUnavailable,
  useCanvasNodePositions,
  useCanvasUnitDefinition,
  useCanvasPersistedUnit,
  useCanvasDestinationsRef,
  useCanvasSourcesRef,
  useCanvasUrlRef,
  useCanvasRoutingDiagnostics,
  useCanvasRoutingFlyout,
  useCanvasProcessingFlyout,
  useCanvasUnitSaveRequest,
} from './state_management';
import { discardBeforeLeaving } from './state_management/wait_for_unit_settled';
import { useUnitReload, useUnitReview } from './use_unit_review';
import type { CanvasEditSnapshot } from './state_management/types';
import {
  useSourceApiKeyGenerationDeps,
  useSourceEnvironmentLoader,
  useSources,
} from '../../../streams_layout/sources/sources_context';
import {
  createUnitRepository,
  type Unit,
  type UnitRepository,
} from '../../../../services/unit_repository';
import type { SourceType, SourceViewModel } from '../../../streams_layout/sources/types';
import { SOURCE_TYPE_CONFIG_BY_TYPE } from '../../../streams_layout/sources/source_type_config';
import {
  connectedDestinations,
  getSourceDisplaySignals,
  getUnitSources,
  withUnitSources,
} from '../../../streams_layout/sources/source_models';
import { CreateSourceModal } from '../../../streams_layout/sources/create_source_modal';
import { SourceDetailsFlyout } from '../../../streams_layout/sources/source_details_flyout';
import { useDestinations } from '../../../streams_layout/destinations/destinations_context';
import { CreateDestinationModal } from '../../../streams_layout/destinations/create_destination_modal';
import { UnitDestinationFlyout } from '../../../streams_layout/destinations/unit_destination_flyout';
import type {
  DestinationViewModel,
  ElasticsearchDestinationViewModel,
} from '../../../streams_layout/destinations/types';
import {
  DESTINATION_SIGNAL_LABELS,
  getDestinationTypeIcon,
} from '../../../streams_layout/destinations/destination_type_config';
import {
  getDestinationIndices,
  getUnitDestinations,
  withUnitDestinations,
} from '../../../streams_layout/destinations/destination_models';
import {
  connectLine,
  disconnectLine,
  moveLine,
  removeComponentFromPipelines,
} from '../../../../services/unit_connections';
import { RoutingFlyout } from '../../../stream_routing_flyout';
import { ProcessingFlyout } from '../../../stream_processing_flyout';
import { STATS_POLL_INTERVAL_MS } from '../../../unit_stats/state_management/constants';
import { StatsManagerProvider } from '../../../unit_stats/state_management/use_stats_manager';

const KEYBOARD_INSTRUCTIONS_ID = 'streamsCanvasKbdInstructions';

const noop = () => {};
const NO_DESTINATION_INDICES: ResolvedDestinationIndex[] = [];
const canvasColumnStyles = css`
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  flex-direction: column;
`;
const SOURCE_TYPE_ICONS: Record<SourceType, IconType> = {
  async_bulk: 'logoElasticsearch',
  bulk: 'logoElasticsearch',
  otlp: 'logoObservability',
  es_otlp: 'logoObservability',
  prometheus_remote_write: 'logoPrometheus',
  es_prometheus_remote_write: 'logoPrometheus',
};

/**
 * Renders unit sources and destinations wired by each source pipeline.
 */
export function StreamsCanvas() {
  const {
    core,
    dependencies: {
      start: {
        streams: { streamsRepositoryClient },
      },
    },
  } = useKibana();
  const { timeState, timeState$ } = useTimefilter();
  const unitId = useUnitId();
  const urlStateStorageContainer = useKbnUrlStateStorageFromRouterContext();
  const apiKeyGenerationDeps = useSourceApiKeyGenerationDeps();
  const loadSourceEnvironment = useSourceEnvironmentLoader();
  const unitDefinitionRepository = useMemo(
    () =>
      createUnitRepository({ streamsRepositoryClient, unitId, toasts: core.notifications.toasts }),
    [core.notifications.toasts, streamsRepositoryClient, unitId]
  );

  return (
    <CanvasStateContextProvider
      core={core}
      urlStateStorageContainer={urlStateStorageContainer}
      apiKeyGenerationDeps={apiKeyGenerationDeps}
      timeState={timeState}
      timeState$={timeState$}
      loadSourceEnvironment={loadSourceEnvironment}
      loadUnitDefinition={unitDefinitionRepository.load}
      persistUnitDefinition={unitDefinitionRepository.persist}
    >
      <StatsManagerProvider unitId={unitId} pollIntervalMs={STATS_POLL_INTERVAL_MS}>
        <CanvasUnsavedMarksProvider>
          <StreamsCanvasInner
            validateUnit={unitDefinitionRepository.validate}
            getStoredUnitChange={unitDefinitionRepository.getStoredUnitChange}
          />
        </CanvasUnsavedMarksProvider>
      </StatsManagerProvider>
    </CanvasStateContextProvider>
  );
}

function StreamsCanvasInner({
  validateUnit,
  getStoredUnitChange,
}: {
  validateUnit: UnitRepository['validate'];
  getStoredUnitChange: UnitRepository['getStoredUnitChange'];
}) {
  useSyncStatsWithSavedUnit();
  const { euiTheme } = useEuiTheme();
  const {
    v2: { manage: canManage },
  } = useStreamsPrivileges();
  const readOnly = !canManage;
  const { flyoutName, flyoutKind, flyoutTab, query } = useCanvasUrlRef();
  const {
    service,
    openFlyout,
    closeFlyout,
    selectTab,
    changeSearchQuery,
    updateNodePositions,
    restoreNodePositions,
    saveUnit,
    discardUnit,
    reloadUnit,
    changeUnitConnection,
    restoreUnit,
    openProcessingFlyout,
    openRoutingFlyout,
    markCheckDiagnostics,
  } = useCanvasEvents();
  const unitDefinition = useCanvasUnitDefinition();
  const unitChanges = useCanvasUnitChanges();
  const hasUnsavedChanges = unitChanges.length > 0;
  const isSaving = useCanvasIsSaving();
  const isReloading = useCanvasIsReloading();
  // A reload replaces the draft, so edits wait for it like they wait for a Save.
  const isEditLocked = isSaving || isReloading;
  const canWatchSavedUnit = useCanvasCanWatchSavedUnit();
  const saveConflict = useCanvasSaveConflict();
  const saveError = useCanvasSaveError();
  const savedUnit = useCanvasPersistedUnit();
  const leaveDiscardUnit = useCallback(
    () => discardBeforeLeaving(service, discardUnit),
    [discardUnit, service]
  );
  const {
    isReviewOpen,
    reviewSaveStarted,
    reviewSaveError,
    refusedConflict,
    openReview,
    closeReview,
    saveFromReview,
    saveAnywayFromReview,
    reviewBeforeLeaving,
    leaveDiscard,
  } = useUnitReview({
    saveUnit,
    isSaving,
    hasUnsavedChanges,
    savedUnit,
    saveConflict,
    saveError,
    discardBeforeLeaving: leaveDiscardUnit,
  });
  const saveDiagnostics = useCanvasSaveDiagnostics();
  const reviewProblems = useMemo(
    () => (isReviewOpen ? getUnitProblems(unitDefinition) : []),
    [isReviewOpen, unitDefinition]
  );
  const isDiscarding = useCanvasIsDiscarding();
  const discardError = useCanvasDiscardError();
  const unitSaveRequest = useCanvasUnitSaveRequest();
  // The canvas cannot change while the review is open, so this runs once per open.
  const reviewCheck = useUnitReviewCheck({
    enabled: isReviewOpen && reviewProblems.length === 0 && hasUnsavedChanges,
    request: unitSaveRequest,
    validate: validateUnit,
    onDiagnostics: markCheckDiagnostics,
  });
  const { isReloadConfirmOpen, requestReload, confirmReload, cancelReload } = useUnitReload({
    hasUnsavedChanges,
    isReloading,
    reloadUnit,
    closeReview,
  });
  const [isDiscardOpen, setIsDiscardOpen] = useState(false);
  const [discardStarted, setDiscardStarted] = useState(false);
  const openDiscard = useCallback(() => setIsDiscardOpen(true), []);
  const closeDiscard = useCallback(() => {
    setIsDiscardOpen(false);
    setDiscardStarted(false);
  }, []);
  const confirmDiscard = useCallback(() => {
    setDiscardStarted(discardUnit());
  }, [discardUnit]);
  useEffect(() => {
    if (isDiscardOpen && discardStarted && !isDiscarding && !discardError) {
      closeDiscard();
    }
  }, [closeDiscard, discardError, discardStarted, isDiscardOpen, isDiscarding]);
  const flyoutStagedUnit = useCanvasFlyoutStagedUnit();
  const isInitializing = useCanvasIsInitializing();
  const isUnitUnavailable = useCanvasIsUnitUnavailable();
  const nodePositions = useCanvasNodePositions();
  const routingFlyout = useCanvasRoutingFlyout();
  const routingDiagnostics = useCanvasRoutingDiagnostics();
  const processingFlyout = useCanvasProcessingFlyout();
  const nodePositionsRef = useRef(nodePositions);
  useEffect(() => {
    nodePositionsRef.current = nodePositions;
  }, [nodePositions]);
  const sourcesActorRef = useCanvasSourcesRef();
  const destinationsActorRef = useCanvasDestinationsRef();
  const isSourceEnvironmentLoading = useSelector(sourcesActorRef, (state) =>
    state.matches({ environment: 'loading' })
  );
  const hasReceivedUnit = useSelector(sourcesActorRef, (state) => state.context.hasReceivedUnit);
  const hasReceivedDestinationsUnit = useSelector(
    destinationsActorRef,
    (state) => state.context.hasReceivedUnit
  );
  const sourcesController = useSources({ sourcesActorRef });
  const destinationsController = useDestinations({ destinationsActorRef });
  const {
    sources,
    selectedSource,
    isCreateModalOpen,
    openCreateModal,
    closeCreateModal,
    openSourceFlyout,
    closeSourceFlyout,
  } = sourcesController;
  const {
    destinations,
    resolvedIndicesByDestination,
    resolvedIndicesStatus,
    resolvedIndicesError,
    isCreateModalOpen: isCreateDestinationModalOpen,
    openCreateModal: openCreateDestinationModal,
    closeCreateModal: closeCreateDestinationModal,
  } = destinationsController;

  const openIndexFlyout = useCallback(
    (name: string, initialTab: IndexInspectTabId = 'overview') => {
      openFlyout(name, 'index');
      selectTab(initialTab);
    },
    [openFlyout, selectTab]
  );
  const openDestinationFlyout = useCallback(
    (destinationId: string) => {
      openFlyout(destinationId, 'destination');
    },
    [openFlyout]
  );

  const { savedUnitChange, reviewConflict } = useSavedUnitWarning({
    getStoredUnitChange,
    savedUnit,
    canWatchSavedUnit,
    isReviewOpen,
    reviewCheck,
    refusedConflict,
  });
  usePageLeavePrompt({
    hasUnsavedChanges: hasUnsavedChanges && !readOnly,
    changeCount: unitChanges.length,
    reviewAndSave: reviewBeforeLeaving,
    discard: leaveDiscard,
  });
  // Stats describe the deployed unit, so the saved unit decides which destinations are requested.
  const savedConnectedDestinationIds = useMemo(
    () =>
      new Set(
        Object.values(connectedDestinations(savedUnit))
          .flat()
          .map(({ id }) => id)
      ),
    [savedUnit]
  );
  const stagedSourceConnectedDestinationIds = useStagedSourceConnectedDestinationIds();

  const graph = useMemo<ClassicCanvasGraph>(() => {
    const { processingNodes, routingNodes, edges } = buildUnitCanvasGraph(
      unitDefinition,
      sources.map((source) => source.id),
      destinations.map((destination) => destination.id)
    );
    const connectedDestinationIds = new Set(
      edges.flatMap((edge) => {
        const destinationId = readConfiguredDestinationId(edge.target);
        return destinationId ? [destinationId] : [];
      })
    );
    const configuredSourceNodes = sources.map(buildConfiguredSourceNode);
    const configuredDestinationNodes = destinations.map((destination) =>
      buildConfiguredDestinationNode(
        destination,
        connectedDestinationIds.has(destination.id),
        resolvedIndicesByDestination.get(destination.id)?.map((index) => index.name) ?? [],
        savedConnectedDestinationIds.has(destination.id)
      )
    );
    const graphNodes = [
      ...configuredSourceNodes,
      ...processingNodes,
      ...withRoutingDiagnostics(routingNodes, routingDiagnostics),
      ...configuredDestinationNodes,
    ];
    return {
      nodes: applyLayout(graphNodes, edges),
      edges,
    };
  }, [
    destinations,
    resolvedIndicesByDestination,
    routingDiagnostics,
    savedConnectedDestinationIds,
    sources,
    unitDefinition,
  ]);

  // Local (non-persisted) node state so nodes can be dragged around the canvas.
  // Metadata-only updates (e.g. index count after resolved indices reload) are
  // merged onto the live nodes so a user's in-progress tidy or keyboard move is
  // not wiped.
  const [nodes, setNodes, applyNodesChange] = useNodesState(graph.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(graph.edges);
  const liveNodesRef = useRef(nodes);
  liveNodesRef.current = nodes;
  const { hoveredFlow, onNodeMouseEnter, onNodeMouseLeave, clearHoveredFlow } =
    useHoveredFlow(graph);
  const searchedFlow = useMemo(() => resolveCanvasSearch(graph, query), [graph, query]);
  const visible = useMemo(
    () => applyCanvasSearch(nodes, edges, searchedFlow),
    [nodes, edges, searchedFlow]
  );
  const canEditConnections = !readOnly && !isEditLocked;
  // A per-edge `reconnectable` overrides the canvas-wide `edgesReconnectable`, so lock each edge.
  const visibleEdges = useMemo(
    () =>
      canEditConnections
        ? visible.edges
        : visible.edges.map((edge) => ({ ...edge, reconnectable: false })),
    [canEditConnections, visible.edges]
  );
  const labeledFlow = useUnsavedAriaLabels(visible.nodes, visibleEdges);
  const routingSignalEdits = useCanvasRoutingSignalEdits();
  const restoreHistory = useCallback(
    (extra: CanvasEditSnapshot) => {
      if (extra.unit !== unitDefinition || extra.routingSignalEdits !== routingSignalEdits) {
        restoreUnit(extra.unit, extra.routingSignalEdits);
      }
      // Stored positions go back with the unit, or the graph sync below would
      // re-apply the ones written after this snapshot was taken.
      if (extra.nodePositions !== nodePositions) {
        restoreNodePositions(extra.nodePositions);
      }
    },
    [nodePositions, restoreNodePositions, restoreUnit, routingSignalEdits, unitDefinition]
  );
  const historyExtra: CanvasEditSnapshot = {
    unit: unitDefinition,
    nodePositions,
    routingSignalEdits,
  };
  const { record, reset, undo, redo, canUndo, canRedo, restoreCount } = useCanvasHistory({
    nodes,
    edges,
    extra: historyExtra,
    setNodes,
    setEdges,
    onRestore: restoreHistory,
  });
  useBindCanvasCreateHistory({ record, reset });

  // The unit an edit on this canvas last staged, until the graph sync below sees
  // it. This is how the sync tells a node the user just placed from one that
  // undo, redo or a reload brought in.
  const userEditUnitRef = useRef<Unit>();
  const stageUserEdit = useCallback(
    (next: Unit) => {
      record();
      userEditUnitRef.current = next;
      changeUnitConnection(next);
    },
    [changeUnitConnection, record]
  );

  useSyncCanvasGraph({
    graph,
    unitDefinition,
    flyoutStagedUnit,
    restoreCount,
    nodePositionsRef,
    liveNodesRef,
    userEditUnitRef,
    setNodes,
    setEdges,
    updateNodePositions,
  });

  // Tracks whether a pointer drag is in progress so we snapshot each gesture
  // exactly once.
  const isPointerDraggingRef = useRef(false);

  const onNodesChange = useCallback(
    (changes: Array<NodeChange<ClassicCanvasNode>>) => {
      const positionChanges = changes.filter((change) => change.type === 'position');
      const isDragStart = positionChanges.some((change) => 'dragging' in change && change.dragging);
      const isDragEnd = positionChanges.some(
        (change) => 'dragging' in change && change.dragging === false
      );

      let shouldRecord = false;
      if (isDragStart) {
        // First move of a pointer drag: snapshot the pre-drag state once.
        if (!isPointerDraggingRef.current) {
          isPointerDraggingRef.current = true;
          shouldRecord = true;
        }
      } else if (isDragEnd) {
        if (isPointerDraggingRef.current) {
          // Ends a pointer drag; already snapshotted at drag start.
          isPointerDraggingRef.current = false;
        } else {
          // A keyboard-driven move with no preceding drag.
          shouldRecord = true;
        }
      }

      if (shouldRecord) {
        record();
      }
      const completedPositions = Object.fromEntries(
        positionChanges.flatMap((change) =>
          'position' in change && change.position && change.dragging === false
            ? [[change.id, change.position]]
            : []
        )
      );
      if (Object.keys(completedPositions).length > 0) {
        updateNodePositions(completedPositions);
      }
      applyNodesChange(changes);
    },
    [applyNodesChange, record, updateNodePositions]
  );

  // Tidy the whole graph (pane) or just the current multi-selection, snapshotting
  // first so it undoes as one step.
  const tidyUp = useCallback(
    (target: CanvasContextMenuTarget) => {
      record();
      setNodes((current) => {
        if (target === 'pane') {
          return applyLayout(current, edges);
        }
        const selectedIds = new Set(current.filter((node) => node.selected).map((node) => node.id));
        return applyLayout(current, edges, { onlyIds: selectedIds });
      });
    },
    [record, setNodes, edges]
  );
  const {
    contextMenu,
    closeContextMenu,
    onNodeContextMenu,
    onPaneContextMenu,
    onSelectionContextMenu,
    reopenContextMenu,
    onTidyUp,
  } = useCanvasContextMenu({ isLocked: isEditLocked, tidyUp });

  const {
    pendingConnection,
    startConnection,
    endConnection,
    startReconnect,
    endReconnect,
    isValidConnection,
  } = usePendingConnection(graph.nodes, unitDefinition);

  const readConnectionOrigin = useCallback(
    (nodeId: string | null | undefined, handleId: string | null | undefined) =>
      readLineOrigin(graph.nodes, nodeId, handleId),
    [graph.nodes]
  );
  const readConnectionTarget = useCallback(
    (nodeId: string | null | undefined) => readLineTarget(graph.nodes, nodeId),
    [graph.nodes]
  );

  const onReconnectStart = useCallback<
    NonNullable<React.ComponentProps<typeof CanvasShell>['onReconnectStart']>
  >(
    (_event, edge) => {
      // A line grabbed next to a hovered node would otherwise keep the drop targets faded.
      clearHoveredFlow();
      startReconnect(edge);
    },
    [clearHoveredFlow, startReconnect]
  );

  const onConnect = useCallback<OnConnect>(
    (connection) => {
      const origin = readConnectionOrigin(connection.source, connection.sourceHandle);
      const target = readConnectionTarget(connection.target);
      if (!origin || !target) {
        return;
      }
      stageUserEdit(connectLine(unitDefinition, origin, target, savedUnit));
    },
    [readConnectionOrigin, readConnectionTarget, savedUnit, stageUserEdit, unitDefinition]
  );

  const onConnectStart = useCallback<OnConnectStart>(
    (event, params) => {
      // The line starts on a hovered node, whose highlight would fade the drop targets.
      clearHoveredFlow();
      startConnection(event, params);
    },
    [clearHoveredFlow, startConnection]
  );

  const onReconnect = useCallback<OnReconnect>(
    (oldEdge, connection) => {
      if (!canEditConnections) {
        return;
      }
      const previousOrigin = readConnectionOrigin(oldEdge.source, oldEdge.sourceHandle);
      const previousTarget = readConnectionTarget(oldEdge.target);
      const origin = readConnectionOrigin(connection.source, connection.sourceHandle);
      const target = readConnectionTarget(connection.target);
      if (!previousOrigin || !previousTarget || !origin || !target) {
        return;
      }
      const next = moveLine(
        unitDefinition,
        { previousOrigin, previousTarget, origin, target },
        savedUnit
      );
      // Dropping the line back where it started changes nothing, so it is not an undo step.
      if (next === unitDefinition) {
        return;
      }
      stageUserEdit(next);
    },
    [
      canEditConnections,
      readConnectionOrigin,
      readConnectionTarget,
      savedUnit,
      stageUserEdit,
      unitDefinition,
    ]
  );

  const onReconnectEnd = useCallback<
    NonNullable<React.ComponentProps<typeof CanvasShell>['onReconnectEnd']>
  >(
    (_event, edge, _handleType, connectionState) => {
      endReconnect();
      // Dropping on a handle keeps or moves the line. Releasing on the canvas unhooks it.
      if (!canEditConnections || connectionState.toHandle) {
        return;
      }
      const origin = readConnectionOrigin(edge.source, edge.sourceHandle);
      const target = readConnectionTarget(edge.target);
      if (!origin || !target) {
        return;
      }
      const next = disconnectLine(unitDefinition, origin, target, savedUnit);
      // A line that cannot be unhooked (a delegated child's last destination) snaps back.
      if (next === unitDefinition) {
        return;
      }
      stageUserEdit(next);
    },
    [
      canEditConnections,
      endReconnect,
      readConnectionOrigin,
      readConnectionTarget,
      savedUnit,
      stageUserEdit,
      unitDefinition,
    ]
  );

  const stageComponentDeletes = useCallback(
    (sourceIds: readonly string[], destinationIds: readonly string[]): void => {
      if (isEditLocked || (sourceIds.length === 0 && destinationIds.length === 0)) {
        return;
      }
      stageUserEdit(withoutDeletedComponents(unitDefinition, sourceIds, destinationIds, savedUnit));
    },
    [isEditLocked, savedUnit, stageUserEdit, unitDefinition]
  );

  const onNodesDelete = useCallback<OnNodesDelete<ClassicCanvasNode>>(
    (deletedNodes) => {
      const removedSourceIds: string[] = [];
      const removedDestinationIds: string[] = [];
      for (const node of deletedNodes) {
        if (node.type === SOURCE_NODE_TYPE && node.data.sourceId) {
          removedSourceIds.push(node.data.sourceId);
          continue;
        }
        if (node.type === DESTINATION_NODE_TYPE && node.data.destinationId) {
          removedDestinationIds.push(node.data.destinationId);
        }
      }
      stageComponentDeletes(removedSourceIds, removedDestinationIds);
    },
    [stageComponentDeletes]
  );

  const onNodeClick = useCallback<NodeMouseHandler<ClassicCanvasNode>>(
    (event, node) => {
      if (event.target instanceof Element && event.target.closest('.react-flow__handle')) {
        return;
      }
      if (node.type === PROCESSING_NODE_TYPE && !event.shiftKey) {
        event.preventDefault();
        if (!isReloading) {
          openProcessingFlyout(node.data.ref);
        }
        return;
      }
      if (node.type === ROUTING_NODE_TYPE && !event.shiftKey) {
        event.preventDefault();
        if (!isReloading) {
          openRoutingFlyout({ kind: 'pipeline', pipelineId: node.data.pipelineId }, readOnly);
        }
        return;
      }
      if (node.type === SOURCE_NODE_TYPE && node.data.sourceId && !event.shiftKey) {
        event.preventDefault();
        if (!isReloading) {
          openSourceFlyout(node.data.sourceId);
        }
        return;
      }
      if (node.type === DESTINATION_NODE_TYPE && node.data.destinationId && !event.shiftKey) {
        event.preventDefault();
        openDestinationFlyout(node.data.destinationId);
      }
    },
    [
      isReloading,
      openDestinationFlyout,
      openProcessingFlyout,
      openRoutingFlyout,
      openSourceFlyout,
      readOnly,
    ]
  );

  // Guarded so keyboard shortcuts do not fire when there is nothing to undo/redo.
  const handleUndo = useCallback(() => {
    if (!canUndo || isEditLocked) {
      return;
    }
    undo();
  }, [canUndo, isEditLocked, undo]);

  const handleRedo = useCallback(() => {
    if (!canRedo || isEditLocked) {
      return;
    }
    redo();
  }, [canRedo, isEditLocked, redo]);

  const addSource = useCallback(() => {
    openCreateModal();
  }, [openCreateModal]);

  const addDestination = useCallback(() => {
    openCreateDestinationModal();
  }, [openCreateDestinationModal]);

  // Escape closes the context menu and clears any node selection.
  const onEscape = useCallback(() => {
    closeContextMenu();
    setNodes((current) =>
      current.some((node) => node.selected)
        ? current.map((node) => (node.selected ? { ...node, selected: false } : node))
        : current
    );
  }, [closeContextMenu, setNodes]);

  const onEnter = useCallback(() => {
    const selected = nodes.filter((node) => node.selected);
    // Disregard if more than one node is selected for whatever reason.
    if (selected.length === 1) {
      const selectedNode = selected[0];
      if (selectedNode.type === PROCESSING_NODE_TYPE && !isReloading) {
        openProcessingFlyout(selectedNode.data.ref);
      }
      if (selectedNode.type === ROUTING_NODE_TYPE && !isReloading) {
        openRoutingFlyout({ kind: 'pipeline', pipelineId: selectedNode.data.pipelineId }, readOnly);
      }
      if (selectedNode.type === SOURCE_NODE_TYPE && selectedNode.data.sourceId && !isReloading) {
        openSourceFlyout(selectedNode.data.sourceId);
      }
      if (selectedNode.type === DESTINATION_NODE_TYPE && selectedNode.data.destinationId) {
        openDestinationFlyout(selectedNode.data.destinationId);
      }
    }
  }, [
    isReloading,
    nodes,
    openDestinationFlyout,
    openProcessingFlyout,
    openRoutingFlyout,
    openSourceFlyout,
    readOnly,
  ]);

  useCanvasKeyboardShortcuts({
    onUndo: readOnly ? noop : handleUndo,
    onRedo: readOnly ? noop : handleRedo,
    onEscape,
    onEnter,
  });

  const stagedDestinationIds = useMemo(() => destinations.map(({ id }) => id), [destinations]);
  const resolvedFlyoutKind = useCloseRemovedDestinationFlyout({
    flyoutName,
    flyoutKind,
    destinationIds: stagedDestinationIds,
    closeFlyout,
  });

  // Hold the spinner until the unit, the source environment, and the first
  // unit.loaded sync have settled. Resolved indices refresh in the background.
  const isCanvasLoading =
    isInitializing ||
    isSourceEnvironmentLoading ||
    ((!hasReceivedUnit || !hasReceivedDestinationsUnit) && !isUnitUnavailable);

  const isUnitBusy =
    isSaving ||
    isDiscarding ||
    sourcesController.isCreatingSource ||
    sourcesController.isGeneratingApiKey ||
    destinationsController.isCreatingDestination ||
    destinationsController.isCheckingDestination;
  const isReloadBusy = isSavedUnitReloadBusy({
    isUnitBusy,
    canWatchSavedUnit,
    readOnly,
    hasRoutingOrProcessingFlyout: routingFlyout !== undefined || processingFlyout !== undefined,
  });

  const renderSearchBar = (append?: ReactNode) => (
    <CanvasSearchBar query={query ?? ''} onQueryChange={changeSearchQuery} append={append} />
  );

  if (isCanvasLoading) {
    return (
      <div css={canvasColumnStyles}>
        {renderSearchBar()}
        <EuiFlexGroup
          justifyContent="center"
          alignItems="center"
          css={getCanvasContainerStyles(euiTheme)}
        >
          <EuiLoadingSpinner size="xl" data-test-subj="streamsCanvasLoading" />
        </EuiFlexGroup>
      </div>
    );
  }

  const flyoutDestination =
    resolvedFlyoutKind === 'destination'
      ? destinations.find((destination) => destination.id === flyoutName)
      : undefined;
  const flyoutIndexName = resolvedFlyoutKind === 'index' ? flyoutName : null;
  const calloutRowStyles = css`
    flex: 0 0 auto;
    padding: 0 ${euiTheme.size.base} ${euiTheme.size.base};
  `;

  return (
    <div css={canvasColumnStyles}>
      {renderSearchBar(
        readOnly ? undefined : (
          <CanvasSaveArea
            changeCount={unitChanges.length}
            isBusy={isUnitBusy}
            isSaving={isSaving}
            onDiscard={openDiscard}
            onSave={openReview}
          />
        )
      )}
      {readOnly && (
        <div css={calloutRowStyles}>
          <UnitReadOnlyCallout />
        </div>
      )}
      {savedUnitChange !== undefined && (
        <div css={calloutRowStyles}>
          <SavedUnitChangedCallout
            hasUnsavedChanges={hasUnsavedChanges}
            isBusy={isReloadBusy}
            onReload={requestReload}
          />
        </div>
      )}
      {isReviewOpen && (
        <UnitReviewModal
          changes={unitChanges}
          savedUnit={savedUnit}
          unsavedUnit={unitDefinition}
          problems={reviewProblems}
          isSaving={isSaving}
          isReloading={isReloading}
          isReloadBusy={isReloadBusy}
          error={reviewSaveError}
          diagnostics={reviewSaveStarted ? saveDiagnostics : []}
          check={reviewCheck}
          conflict={reviewConflict}
          onCancel={closeReview}
          onSave={saveFromReview}
          onSaveAnyway={saveAnywayFromReview}
          onReload={requestReload}
        />
      )}
      {isDiscardOpen && (
        <UnitDiscardModal
          changeCount={unitChanges.length}
          isDiscarding={isDiscarding}
          error={discardStarted ? discardError : undefined}
          onCancel={closeDiscard}
          onDiscard={confirmDiscard}
        />
      )}
      {isReloadConfirmOpen && (
        <UnitDiscardModal
          mode="reload"
          changeCount={unitChanges.length}
          isDiscarding={isReloading}
          onCancel={cancelReload}
          onDiscard={confirmReload}
        />
      )}
      <CanvasReadOnlyProvider value={readOnly}>
        <PendingConnectionProvider value={pendingConnection}>
          <FlowHighlightProvider value={hoveredFlow}>
            <CanvasShell<ClassicCanvasNode, ClassicCanvasEdge>
              nodes={labeledFlow.nodes}
              edges={labeledFlow.edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onNodesDelete={onNodesDelete}
              deleteKeyCode={
                readOnly ||
                isEditLocked ||
                sourcesController.isCreatingSource ||
                destinationsController.isCreatingDestination
                  ? null
                  : ['Backspace', 'Delete']
              }
              onConnect={onConnect}
              onConnectStart={onConnectStart}
              onConnectEnd={endConnection}
              onReconnect={onReconnect}
              onReconnectStart={onReconnectStart}
              onReconnectEnd={onReconnectEnd}
              isValidConnection={isValidConnection}
              nodesConnectable={canEditConnections}
              edgesReconnectable={canEditConnections}
              nodesDraggable={!readOnly && !isEditLocked}
              zoomControlsDisabled={isSaving}
              connectionLineStyle={{ stroke: euiTheme.colors.primary, strokeWidth: 1 }}
              onNodeClick={onNodeClick}
              onNodeMouseEnter={onNodeMouseEnter}
              onNodeMouseLeave={onNodeMouseLeave}
              onNodeDragStart={clearHoveredFlow}
              onNodeContextMenu={readOnly ? undefined : onNodeContextMenu}
              onPaneContextMenu={readOnly ? undefined : onPaneContextMenu}
              onSelectionContextMenu={readOnly ? undefined : onSelectionContextMenu}
              ariaLabel={i18n.translate('xpack.streams.canvas.regionAriaLabel', {
                defaultMessage: 'Streams map',
              })}
              ariaDescribedById={KEYBOARD_INSTRUCTIONS_ID}
            >
              {resolvedIndicesStatus === 'loading' && (
                <EuiProgress
                  size="xs"
                  color="primary"
                  position="absolute"
                  data-test-subj="streamsCanvasRefreshing"
                  aria-label={i18n.translate('xpack.streams.canvas.refreshingLabel', {
                    defaultMessage: 'Refreshing indices',
                  })}
                />
              )}
              {nodes.length === 0 && (
                <CanvasEmptyState onAddSource={addSource} isDisabled={isEditLocked} />
              )}
              <CanvasSearchOverlay flow={searchedFlow} />
              <CanvasConnectionTip
                connection={pendingConnection}
                shownNodeIds={searchedFlow?.nodeIds}
              />
              {flyoutDestination ? (
                <UnitDestinationFlyout
                  destination={flyoutDestination}
                  indices={
                    resolvedIndicesByDestination.get(flyoutDestination.id) ?? NO_DESTINATION_INDICES
                  }
                  indicesStatus={resolvedIndicesStatus}
                  indicesError={resolvedIndicesError}
                  hasConnectedSource={stagedSourceConnectedDestinationIds.has(flyoutDestination.id)}
                  destinationDetailRef={destinationsController.destinationDetailRefs.get(
                    flyoutDestination.id
                  )}
                  onShowDestinationDetail={destinationsController.showDestinationDetail}
                  onHideDestinationDetail={destinationsController.hideDestinationDetail}
                  onClose={closeFlyout}
                  isDeleteDisabled={isEditLocked}
                  readOnly={readOnly}
                  onIndexClick={openIndexFlyout}
                  onDelete={() => stageComponentDeletes([], [flyoutDestination.id])}
                />
              ) : (
                flyoutIndexName && (
                  <IndexInspectFlyout
                    indexName={flyoutIndexName}
                    onClose={closeFlyout}
                    selectedTab={flyoutTab}
                    onSelectTab={selectTab}
                  />
                )
              )}
              {selectedSource && (
                <SourceDetailsFlyout
                  sources={sourcesController}
                  source={selectedSource}
                  onClose={closeSourceFlyout}
                  onDelete={(id) => stageComponentDeletes([id], [])}
                  isDeleteDisabled={isEditLocked}
                  readOnly={readOnly}
                  isUnsaved={!savedUnit.unit.sources.some(({ id }) => id === selectedSource.id)}
                />
              )}
              {!readOnly && isCreateModalOpen && (
                <CreateSourceModal
                  addsToMap
                  sources={sourcesController}
                  onClose={closeCreateModal}
                />
              )}
              {!readOnly && isCreateDestinationModalOpen && (
                <CreateDestinationModal
                  destinations={destinationsController}
                  onClose={closeCreateDestinationModal}
                />
              )}
              {routingFlyout ? (
                <RoutingFlyout
                  key={routingFlyout.ref?.sessionId}
                  flyout={routingFlyout}
                  onBeforeSave={record}
                  readOnly={readOnly}
                />
              ) : null}
              {processingFlyout ? (
                <ProcessingFlyout
                  key={processingFlyout.ref.sessionId}
                  flyout={processingFlyout}
                  readOnly={readOnly}
                />
              ) : null}
              <EuiScreenReaderOnly>
                <p id={KEYBOARD_INSTRUCTIONS_ID}>
                  {i18n.translate('xpack.streams.canvas.keyboardInstructions', {
                    defaultMessage:
                      'Use Tab to move between nodes. Use the arrow keys to reposition the focused node. Press Delete to remove a selected source or destination. Press Control or Command plus Z to undo, add Shift to redo. Press Escape to close menus and clear the selection.',
                  })}
                </p>
              </EuiScreenReaderOnly>
              {hasUnsavedChanges && <CanvasUnsavedLegend />}
              {!readOnly && (
                <CanvasToolbar
                  onUndo={handleUndo}
                  onRedo={handleRedo}
                  onAddSource={addSource}
                  onAddDestination={addDestination}
                  canUndo={canUndo && !isEditLocked}
                  canRedo={canRedo && !isEditLocked}
                  canAdd={!isEditLocked}
                />
              )}
              <CanvasContextMenu
                position={contextMenu?.position ?? null}
                target={contextMenu?.target ?? 'pane'}
                onTidyUp={onTidyUp}
                onReopen={reopenContextMenu}
                onClose={closeContextMenu}
              />
            </CanvasShell>
          </FlowHighlightProvider>
        </PendingConnectionProvider>
      </CanvasReadOnlyProvider>
    </div>
  );
}

const buildConfiguredSourceNode = (source: SourceViewModel): SourceNode => {
  const signals = getSourceDisplaySignals(source, source.supportedTelemetry);
  const name = source.name ?? source.id;
  const type = SOURCE_TYPE_CONFIG_BY_TYPE[source.type].label;
  return {
    id: configuredSourceNodeId(source.id),
    type: SOURCE_NODE_TYPE,
    position: { x: 0, y: 0 },
    deletable: true,
    ariaLabel:
      signals.length > 0
        ? i18n.translate('xpack.streams.canvas.configuredSourceNode.withSignalsAriaLabel', {
            defaultMessage: 'Source: {name}, {type}, {signal}',
            values: {
              name,
              type,
              signal: signals.map((signal) => DESTINATION_SIGNAL_LABELS[signal]).join(', '),
            },
          })
        : i18n.translate('xpack.streams.canvas.configuredSourceNode.ariaLabel', {
            defaultMessage: 'Source: {name}, {type}',
            values: { name, type },
          }),
    data: {
      sourceId: source.id,
      sourceType: source.type,
      title: name,
      subtitle: SOURCE_TYPE_CONFIG_BY_TYPE[source.type].shortLabel,
      iconType: SOURCE_TYPE_ICONS[source.type],
      signals,
    },
  };
};

const getDestinationSubtitle = (destination: ElasticsearchDestinationViewModel): string => {
  const indices = getDestinationIndices(destination);
  if (destination.mode === 'auto' || indices.length === 0) {
    return i18n.translate('xpack.streams.canvas.configuredDestinationNode.autoLabel', {
      defaultMessage: 'Auto',
    });
  }
  if (indices.length === 1) {
    return indices[0];
  }
  return i18n.translate('xpack.streams.canvas.configuredDestinationNode.fixedIndicesLabel', {
    defaultMessage: '{count} fixed indices',
    values: { count: indices.length },
  });
};

const getEndpointHost = (endpoint: string): string => {
  try {
    return new URL(endpoint).host || endpoint;
  } catch {
    return endpoint;
  }
};

export const buildConfiguredDestinationNode = (
  destination: DestinationViewModel,
  hasConnectedSource: boolean,
  targetedIndexNames: string[],
  hasSavedSource: boolean
): DestinationNode => {
  const signal = destination.signals.map((value) => DESTINATION_SIGNAL_LABELS[value]).join(', ');
  const noSourceLabel = i18n.translate(
    'xpack.streams.canvas.configuredDestinationNode.noSourceLabel',
    { defaultMessage: 'No source' }
  );
  // On its own line, so the description stays visible while the destination waits for a source.
  const notice = hasConnectedSource ? {} : { notice: noSourceLabel };
  if (destination.type !== 'elasticsearch') {
    const location =
      destination.type === 's3'
        ? { bucket: destination.bucket }
        : {
            endpoint: destination.endpoint,
            remoteIndexNames: [...new Set(Object.values(destination.indexBySignal))],
          };
    return {
      id: configuredDestinationNodeId(destination.id),
      type: DESTINATION_NODE_TYPE,
      position: { x: 0, y: 0 },
      deletable: true,
      ariaLabel: hasConnectedSource
        ? i18n.translate('xpack.streams.canvas.configuredDestinationNode.nonLocalAriaLabel', {
            defaultMessage: 'Destination: {name}, {signal}',
            values: { name: destination.name, signal },
          })
        : i18n.translate(
            'xpack.streams.canvas.configuredDestinationNode.nonLocalNoSourceAriaLabel',
            {
              defaultMessage: 'Destination: {name}, {signal}, no source',
              values: { name: destination.name, signal },
            }
          ),
      data: {
        destinationId: destination.id,
        destinationType: destination.type,
        iconType: getDestinationTypeIcon(destination.type),
        hasSavedSource,
        signals: destination.signals,
        ...location,
        title: destination.name,
        subtitle:
          destination.description ||
          (destination.type === 's3' ? destination.bucket : getEndpointHost(destination.endpoint)),
        ...notice,
      },
    };
  }
  return {
    id: configuredDestinationNodeId(destination.id),
    type: DESTINATION_NODE_TYPE,
    position: { x: 0, y: 0 },
    deletable: true,
    ariaLabel: hasConnectedSource
      ? i18n.translate('xpack.streams.canvas.configuredDestinationNode.ariaLabel', {
          defaultMessage:
            'Destination: {name}, {signal}, {indexCount, plural, one {# index} other {# indices}}',
          values: {
            name: destination.name,
            signal,
            indexCount: targetedIndexNames.length,
          },
        })
      : i18n.translate('xpack.streams.canvas.configuredDestinationNode.noSourceAriaLabel', {
          defaultMessage:
            'Destination: {name}, {signal}, {indexCount, plural, one {# index} other {# indices}}, no source',
          values: {
            name: destination.name,
            signal,
            indexCount: targetedIndexNames.length,
          },
        }),
    data: {
      destinationId: destination.id,
      destinationType: destination.type,
      iconType: getDestinationTypeIcon(destination.type),
      hasSavedSource,
      signals: destination.signals,
      streamName: getDestinationIndices(destination).join(' ') || undefined,
      indexCount: targetedIndexNames.length,
      targetedIndexNames,
      title: destination.name,
      subtitle: destination.description || getDestinationSubtitle(destination),
      ...notice,
    },
  };
};

const withoutDeletedComponents = (
  unit: Unit,
  sourceIds: readonly string[],
  destinationIds: readonly string[],
  saved: Unit
): Unit => {
  const removedSources = new Set(sourceIds);
  const removedDestinations = new Set(destinationIds);
  const withoutComponents = withUnitDestinations(
    withUnitSources(
      unit,
      getUnitSources(unit).filter(({ id }) => !removedSources.has(id))
    ),
    getUnitDestinations(unit).filter(({ id }) => !removedDestinations.has(id))
  );
  return [...sourceIds, ...destinationIds].reduce(
    (nextUnit, componentId) => removeComponentFromPipelines(nextUnit, componentId, saved),
    withoutComponents
  );
};
