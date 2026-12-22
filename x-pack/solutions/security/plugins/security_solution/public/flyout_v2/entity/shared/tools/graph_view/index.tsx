/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback } from 'react';
import { EuiFlyoutBody } from '@elastic/eui';
import { noop } from 'lodash/fp';
import {
  GraphGroupedNodePreviewPanel,
  type GraphGroupedNodePreviewPanelProps,
} from '@kbn/cloud-security-posture-graph';
import { FlowTargetSourceDest } from '../../../../../../common/search_strategy';
import type { EntityViewMode } from '../../../../../../common/entity_analytics/entity_store/resolution_group';
import { useDefaultDocumentFlyoutProperties } from '../../../../shared/hooks/use_default_flyout_properties';
import { useOpenFlyout } from '../../../../shared/hooks/use_open_flyout';
import { useGraphTelemetry } from '../../../../shared/hooks/use_graph_telemetry';
import { buildFlyoutNavTitle } from '../../../../shared/utils/build_flyout_nav_title';
import {
  ENTITIES_TITLE,
  ENTITY_GRAPH_VIEW_TITLE,
  EVENT_TITLE,
} from '../../../../shared/constants/flyout_titles';
import { useFlyoutApi } from '../../../../use_flyout_api';
import { cellActionRenderer } from '../../../../shared/components/cell_actions';
import { ToolsFlyoutHeader } from '../../../../shared/components/tools_flyout_header';
import { GraphVisualization } from '../../../../document/tools/graph/components/graph_visualization';
import { useFlyoutSessionContext } from '../../../../session_context';
import {
  FLYOUT_ORIGIN,
  FLYOUT_SESSION_KIND,
  FLYOUT_SURFACE,
  FLYOUT_TOOL,
  type GraphEntryPoint,
} from '../../../../../common/lib/telemetry';
import { ToolsFlyoutHeaderContainer } from '../../../../shared/components/tools_flyout_header_container';

const TITLE = ENTITY_GRAPH_VIEW_TITLE;

export interface GraphViewProps {
  /** Entity Store v2 id (`entity.id`) to center the graph on. */
  entityId: string;
  /** Scope id for the graph and the flyouts it opens. */
  scopeId: string;
  /** Display name of the originating entity (shown in the tool header). */
  entityName: string;
  /**
   * Opens an entity flyout when an entity node is clicked. `mode` is only set for the origin entity
   * of a resolved-mode graph, so its flyout shows the same resolution group as the graph's summary.
   */
  onShowEntity: (params: {
    engineType: string | undefined;
    entityId: string;
    entityName: string | undefined;
    mode?: EntityViewMode;
  }) => void;
  /** Opens the originating entity flyout as a child (via the header title button). */
  onShowOriginatingEntity?: () => void;
  /**
   * Lookup mode of the entity flyout the graph was opened from. The graph follows it: `resolved`
   * shows the resolution group's AI summary on the origin entity, anything else (including no
   * mode, when opened from somewhere without an entity flyout) shows the single entity's.
   */
  mode?: EntityViewMode;
  /**
   * Where the user opened the graph from, for telemetry. `undefined` is for a view that was not
   * opened by a user action in this session (restored from the URL): no telemetry is reported.
   */
  entryPoint: GraphEntryPoint | undefined;
}

/**
 * Tool flyout rendering the shared {@link GraphVisualization} centered on an entity. Node clicks
 * open documents / networks / grouped nodes / entities as separate system flyouts via
 * `overlays.openSystemFlyout` instead of the legacy expandable flyout API.
 */
export const GraphView = memo(
  ({
    entityId,
    scopeId,
    entityName,
    onShowEntity: onShowEntityProp,
    onShowOriginatingEntity,
    mode,
    entryPoint,
  }: GraphViewProps) => {
    const open = useOpenFlyout();
    const { historyKey } = useFlyoutSessionContext();
    const defaultFlyoutProperties = useDefaultDocumentFlyoutProperties();
    const { openDocumentFlyoutFromIndexAsChild, openNetworkFlyoutAsChild } = useFlyoutApi();
    const { onTelemetryEvent } = useGraphTelemetry(entryPoint);

    const onShowEntity = useCallback<GraphViewProps['onShowEntity']>(
      (params) =>
        onShowEntityProp(
          mode === 'resolved' && params.entityId === entityId ? { ...params, mode } : params
        ),
      [onShowEntityProp, mode, entityId]
    );

    const onShowDocument = useCallback(
      (documentId: string, indexName?: string, isEvent?: boolean) =>
        openDocumentFlyoutFromIndexAsChild({
          documentId,
          indexName,
          renderCellActions: cellActionRenderer,
          onAlertUpdated: noop,
          origin: FLYOUT_ORIGIN.GRAPH_DOCUMENT_NODE,
          title: isEvent ? EVENT_TITLE : undefined,
        }),
      [openDocumentFlyoutFromIndexAsChild]
    );

    const onShowNetwork = useCallback(
      (ip: string) =>
        openNetworkFlyoutAsChild({
          ip,
          flowTarget: FlowTargetSourceDest.source,
          origin: FLYOUT_ORIGIN.GRAPH_NETWORK_NODE,
        }),
      [openNetworkFlyoutAsChild]
    );

    const onShowGrouped = useCallback(
      (
        params: Omit<
          GraphGroupedNodePreviewPanelProps,
          'showLoadingState' | 'onShowDocument' | 'onShowEntity' | 'onTelemetryEvent'
        >
      ) =>
        open(
          <GraphGroupedNodePreviewPanel
            {...params}
            onShowDocument={onShowDocument}
            onShowEntity={onShowEntity}
            onTelemetryEvent={onTelemetryEvent}
          />,
          {
            ...defaultFlyoutProperties,
            historyKey,
            session: FLYOUT_SESSION_KIND.INHERIT,
            title: buildFlyoutNavTitle(
              params.docMode === 'grouped-entities' ? ENTITIES_TITLE : EVENT_TITLE
            ),
          },
          {
            surface: FLYOUT_SURFACE.TOOL,
            tool: FLYOUT_TOOL.GRAPH_VIEW,
            session: FLYOUT_SESSION_KIND.INHERIT,
            origin: FLYOUT_ORIGIN.GRAPH_GROUPED_NODE,
          },
          FLYOUT_SESSION_KIND.INHERIT
        ),
      [onShowDocument, onShowEntity, onTelemetryEvent, defaultFlyoutProperties, historyKey, open]
    );

    return (
      <>
        <ToolsFlyoutHeaderContainer hasBorder>
          <ToolsFlyoutHeader
            title={TITLE}
            onTitleClick={onShowOriginatingEntity}
            label={entityName}
            iconType="graphApp"
          />
        </ToolsFlyoutHeaderContainer>
        <EuiFlyoutBody>
          <GraphVisualization
            mode="entity"
            scopeId={scopeId}
            entityId={entityId}
            entryPoint={entryPoint}
            aiSummaryMode={mode === 'resolved' ? 'resolved' : 'single'}
            onShowDocument={onShowDocument}
            onShowEntity={onShowEntity}
            onShowNetwork={onShowNetwork}
            onShowGrouped={onShowGrouped}
          />
        </EuiFlyoutBody>
      </>
    );
  }
);

GraphView.displayName = 'GraphView';
