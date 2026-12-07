/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { css } from '@emotion/react';
import { Panel } from '@xyflow/react';
import type { NodeProps } from '@xyflow/react';
import { GraphCanvas } from '@kbn/alertzero-graph';
import type { CanvasNode } from '@kbn/alertzero-graph';
import type { Trail, TrailNode } from '@kbn/alertzero-common';
import { TrailAlertGroupCard } from './trail_alert_group_card';
import { TrailConnectorNode } from './trail_connector_node';
import { TrailNodeCard } from './trail_node_card';
import { GRAPH_NODE_TITLES, GRAPH_REGION_LABEL } from '../translations';
import { EvidenceFacts } from '../summary/evidence_facts';
import { InvestigationFacts } from '../summary/investigation_facts';
import { TrailInlinePanel } from './trail_inline_panel';
import { TRAIL_PANEL_TRIGGER_ATTRIBUTE } from './trail_node_frame';
import { TrailOriginContext } from './trail_origin_context';
import { TrailPanelContext, hasTrailPanel } from './trail_panel_context';
import { getPinnedPath, keepOnlyPath, splitPinnedAlert } from './trail_pin';
import { TrailPinChip } from './trail_pin_chip';
import { TrailPinContext } from './trail_pin_context';
import type { TrailPinContextValue } from './trail_pin_context';
import { withFocusAlert, withoutFocusAlert } from './trail_pin_focus';
import { useKeepPinFocus } from './use_keep_pin_focus';
import type { TrailPanelContextValue } from './trail_panel_context';
import { getFocusTargets } from './trail_focus_targets';
import { TrailNodesContext } from './trail_nodes_context';
import { useTrailLinks } from './use_trail_links';
import { getStartViewNodeIds } from './trail_start_view';
import { TRAIL_RANK_SEPARATION, getTrailNodeSize, toCanvas } from './trail_view_model';
import type { TrailCanvasData, TrailNodeSize } from './trail_view_model';

// Module scope: the canvas needs a referentially stable map.
const NODE_TYPES: Record<TrailNode['type'], React.ComponentType<NodeProps>> = {
  detection_rule: TrailNodeCard,
  alerts: TrailNodeCard,
  triage_batch: TrailNodeCard,
  evidence: TrailNodeCard,
  classification: TrailAlertGroupCard,
  triage_decision: TrailAlertGroupCard,
  investigation: TrailNodeCard,
  proposal: TrailNodeCard,
  proposal_creation: TrailNodeCard,
  review: TrailNodeCard,
  outcome: TrailNodeCard,
  connector: TrailConnectorNode,
};

// The canvas passes the node data it was given, which is always a trail node here.
const getNodeSize = (node: CanvasNode): TrailNodeSize =>
  getTrailNodeSize(node as CanvasNode<TrailCanvasData>);

/** The trail opens at this zoom at most, so the cards of the first nodes are legible. */
const INITIAL_MAX_ZOOM = 0.6;

const GRAPH_STYLE = css`
  width: 100%;
  height: 70vh;
  min-height: 420px;
`;

/**
 * The room kept free of the panel in the height of the canvas, so it never covers the zoom controls at
 * the bottom left: 15 px of React Flow's own margin above the panel, the controls (about 135 px
 * tall) with their 15 px margin below, and a small gap. It is the one number to change if the
 * controls of `@kbn/alertzero-graph` grow.
 */
const PANEL_RESERVED_HEIGHT = 180;

/** The wrapper React Flow draws around the panel: as tall as the canvas allows, the panel fills it. */
const PANEL_WRAPPER_STYLE = css`
  display: flex;
  flex-direction: column;
  max-height: calc(100% - ${PANEL_RESERVED_HEIGHT}px);
`;

const TrailNodePanel: React.FC<{
  node: TrailNode;
  onClose: () => void;
  onShowSummary?: () => void;
}> = ({ node, onClose, onShowSummary }) => {
  const { getAlertsHref, getNodeHref } = useTrailLinks();

  switch (node.type) {
    case 'evidence':
      return (
        <TrailInlinePanel
          title={GRAPH_NODE_TITLES.evidence}
          onClose={onClose}
          onShowSummary={onShowSummary}
        >
          <EvidenceFacts
            details={node.details}
            getAlertHref={(alertId) => getAlertsHref([alertId])}
          />
        </TrailInlinePanel>
      );
    case 'investigation':
      return (
        <TrailInlinePanel
          title={GRAPH_NODE_TITLES.investigation}
          onClose={onClose}
          onShowSummary={onShowSummary}
        >
          <InvestigationFacts details={node.details} showActivity chatHref={getNodeHref(node)} />
        </TrailInlinePanel>
      );
    default:
      return null;
  }
};

interface TrailGraphProps {
  trail: Trail;
  /** Switches the flyout to the Summary tab; the panel shows a "Read in Summary" link when it is set. */
  onShowSummary?: () => void;
  /** The pinned alert: taken out of its group cards, its path highlighted. One that names no alert of the trail is ignored. */
  pinnedAlertId?: string;
  /**
   * The proposal the trail was opened from. Without a pinned alert, the server's focus alert (the
   * first alert of the proposal) is only the key the trail was found by: it is not highlighted and
   * drives nothing, and the view opens on the pipeline of this proposal.
   */
  openedFromProposalId?: string;
  /** Pins an alert (a row's pin button), or unpins with `undefined`; without it the rows have no pin button. */
  onPinChange?: (alertId: string | undefined) => void;
  /** Draws only the path of the pinned alert, hiding the other chains of the trail. */
  onlyPath?: boolean;
  onOnlyPathChange?: (onlyPath: boolean) => void;
}

/**
 * Draws a trail left to right; as in the entity graph only the origin (the alerts node) is highlighted. It opens centered on the
 * first focus target (the pipeline of a proposal in progress, or the focus alert's group; else on the first nodes of the
 * trail) at about 60% zoom; the toolbar button and the Space key jump to the next target, the fit control fits all.
 * A click on the evidence card or on an Investigation that recorded something, or on its details button, opens its panel
 * over the top left of the canvas, one panel at a time.
 *
 * Opened from a proposal with nothing pinned, the trail is first stripped of its focus alert
 * (`withoutFocusAlert`) and the pipeline of the proposal is the first focus target; the whole trail
 * is drawn, with no pin, no split and no path.
 *
 * With a pinned alert the trail is first split (the alert leaves its group cards) and the pinned
 * alert becomes its focus alert; the edges of the path of the alert are drawn highlighted (nothing is
 * dimmed), and with `onlyPath` the other chains are hidden. Everything below (the canvas, the focus targets, the panels) reads that derived trail.
 */
export const TrailGraph: React.FC<TrailGraphProps> = ({
  trail: loadedTrail,
  onShowSummary,
  pinnedAlertId,
  openedFromProposalId,
  onPinChange,
  onlyPath = false,
  onOnlyPathChange,
}) => {
  const { getAlertsHref } = useTrailLinks();
  // A pin of the URL wins over the proposal: the analyst chose an alert.
  const proposalId = pinnedAlertId === undefined ? openedFromProposalId : undefined;
  const splitTrail = useMemo(
    () =>
      proposalId === undefined
        ? withFocusAlert(splitPinnedAlert(loadedTrail, pinnedAlertId), pinnedAlertId)
        : withoutFocusAlert(loadedTrail),
    [loadedTrail, pinnedAlertId, proposalId]
  );
  const path = useMemo(() => getPinnedPath(splitTrail, pinnedAlertId), [splitTrail, pinnedAlertId]);
  const trail = useMemo(
    () => (onlyPath && path ? keepOnlyPath(splitTrail, path) : splitTrail),
    [splitTrail, path, onlyPath]
  );
  // The edges of the path are drawn highlighted, with the rest of the trail or alone. The note's edge to
  // its anchor (`context`) is a side note, not a step of the chain, and is never one of them.
  const highlightedEdgeIds = useMemo(() => {
    if (!path) return undefined;
    const contextEdgeIds = new Set(
      splitTrail.edges.filter(({ kind }) => kind === 'context').map(({ id }) => id)
    );
    return [...path.edgeIds].filter((id) => !contextEdgeIds.has(id));
  }, [path, splitTrail]);
  const pinContext = useMemo<TrailPinContextValue | undefined>(
    () =>
      onPinChange
        ? {
            pinnedAlertId,
            pin: (alertId) => onPinChange(alertId),
            unpin: () => onPinChange(undefined),
          }
        : undefined,
    [onPinChange, pinnedAlertId]
  );

  const { nodes, edges, highlightedNodeIds } = useMemo(() => toCanvas(trail), [trail]);
  const focusTargets = useMemo(() => getFocusTargets(trail, { proposalId }), [trail, proposalId]);
  // The same rule as `getInitialFitNodeIds`, from the targets that are computed anyway.
  const initialFitNodeIds = useMemo(
    () => focusTargets[0]?.nodeIds ?? getStartViewNodeIds(trail),
    [focusTargets, trail]
  );
  const originIds = useMemo(() => new Set(highlightedNodeIds), [highlightedNodeIds]);
  const nodesById = useMemo(() => new Map(trail.nodes.map((node) => [node.id, node])), [trail]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  // Pinning or unpinning moves the alert's row into another card: the focus follows its pin button.
  const { onClickCapture } = useKeepPinFocus(containerRef, pinnedAlertId);
  const [openNodeId, setOpenNodeId] = useState<string | undefined>(undefined);

  const openNode = openNodeId === undefined ? undefined : nodesById.get(openNodeId);
  const panelNode = openNode && hasTrailPanel(openNode) ? openNode : undefined;

  // The trail was loaded again and the open node is gone (another trail, or it became unavailable):
  // the panel closes, and does not come back if the node does.
  useEffect(() => {
    if (openNodeId !== undefined && panelNode === undefined) setOpenNodeId(undefined);
  }, [openNodeId, panelNode]);

  const panelContext = useMemo<TrailPanelContextValue>(
    () => ({ openPanel: setOpenNodeId, openNodeId }),
    [openNodeId]
  );

  // Closed from the panel itself (its button or Escape): the focus goes back to the card that opened it.
  const closePanelAndReturnFocus = useCallback(() => {
    const triggers = containerRef.current?.querySelectorAll<HTMLElement>(
      `[${TRAIL_PANEL_TRIGGER_ATTRIBUTE}]`
    );
    triggers?.forEach((trigger) => {
      if (trigger.getAttribute(TRAIL_PANEL_TRIGGER_ATTRIBUTE) === openNodeId) trigger.focus();
    });
    setOpenNodeId(undefined);
  }, [openNodeId]);

  // A click on the canvas background closes the open panel; the canvas does not call it after a pan or drag.
  const closePanel = useCallback(() => setOpenNodeId(undefined), []);

  return (
    <div
      ref={containerRef}
      data-test-subj="trailGraph"
      role="region"
      aria-label={GRAPH_REGION_LABEL}
      css={GRAPH_STYLE}
      onClickCapture={onClickCapture}
    >
      <TrailOriginContext.Provider value={originIds}>
        <TrailNodesContext.Provider value={nodesById}>
          <TrailPanelContext.Provider value={panelContext}>
            <TrailPinContext.Provider value={pinContext}>
              <GraphCanvas
                nodes={nodes}
                edges={edges}
                nodeTypes={NODE_TYPES}
                getNodeSize={getNodeSize}
                direction="LR"
                rankSeparation={TRAIL_RANK_SEPARATION}
                interactive
                showMinimap={false}
                highlightedNodeIds={highlightedNodeIds}
                highlightedEdgeIds={highlightedEdgeIds}
                initialFitNodeIds={initialFitNodeIds}
                focusTargets={focusTargets}
                initialMaxZoom={INITIAL_MAX_ZOOM}
                onPaneClick={closePanel}
              >
                {path && pinnedAlertId !== undefined ? (
                  <Panel position="top-right">
                    <TrailPinChip
                      alertId={pinnedAlertId}
                      alertHref={getAlertsHref([pinnedAlertId])}
                      onlyPath={onlyPath}
                      onOnlyPathChange={onOnlyPathChange}
                      onUnpin={onPinChange && (() => onPinChange(undefined))}
                    />
                  </Panel>
                ) : null}
                {panelNode ? (
                  <Panel position="top-left" css={PANEL_WRAPPER_STYLE}>
                    <TrailNodePanel
                      key={panelNode.id}
                      node={panelNode}
                      onClose={closePanelAndReturnFocus}
                      onShowSummary={onShowSummary}
                    />
                  </Panel>
                ) : null}
              </GraphCanvas>
            </TrailPinContext.Provider>
          </TrailPanelContext.Provider>
        </TrailNodesContext.Provider>
      </TrailOriginContext.Provider>
    </div>
  );
};
