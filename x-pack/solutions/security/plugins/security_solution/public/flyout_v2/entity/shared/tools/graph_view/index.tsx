/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback } from 'react';
import { EuiFlyoutBody, EuiFlyoutHeader, EuiLoadingSpinner } from '@elastic/eui';
import { noop } from 'lodash/fp';
import {
  GraphGroupedNodePreviewPanel,
  type GraphGroupedNodePreviewPanelProps,
} from '@kbn/cloud-security-posture-graph';
import { FlowTargetSourceDest } from '../../../../../../common/search_strategy';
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
import { useEntityFromStore } from '../../../../shared/hooks/use_entity_from_store';
import {
  FLYOUT_ORIGIN,
  FLYOUT_SESSION_KIND,
  FLYOUT_SURFACE,
  FLYOUT_TOOL,
  type GraphEntryPoint,
} from '../../../../../common/lib/telemetry';

const TITLE = ENTITY_GRAPH_VIEW_TITLE;

const ENTITY_TYPES_WITH_STORE_RECORD = ['host', 'user', 'service'];

/** The entity type an Entity Store v2 id (`<type>:<identifier>`) belongs to, when it has a record. */
const getEntityTypeOfId = (entityId: string): string | undefined => {
  const [type] = entityId.split(':');
  return ENTITY_TYPES_WITH_STORE_RECORD.includes(type) ? type : undefined;
};

export interface GraphViewProps {
  /** Entity Store v2 id (`entity.id`) to center the graph on. */
  entityId: string;
  /** Scope id for the graph and the flyouts it opens. */
  scopeId: string;
  /** Display name of the originating entity (shown in the tool header). */
  entityName: string;
  /** Opens an entity flyout when an entity node is clicked. */
  onShowEntity: (params: {
    engineType: string | undefined;
    entityId: string;
    entityName: string | undefined;
  }) => void;
  /** Opens the originating entity flyout as a child (via the header title button). */
  onShowOriginatingEntity?: () => void;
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
    onShowEntity,
    onShowOriginatingEntity,
    entryPoint,
  }: GraphViewProps) => {
    const open = useOpenFlyout();
    const { historyKey } = useFlyoutSessionContext();
    const defaultFlyoutProperties = useDefaultDocumentFlyoutProperties();
    const { openDocumentFlyoutFromIndexAsChild, openNetworkFlyoutAsChild } = useFlyoutApi();
    const { onTelemetryEvent } = useGraphTelemetry(entryPoint);

    // The record lets the graph fetch the entity's events and alerts in its first request. The
    // graph waits for it, as the entity id is all this view is restored with.
    const entityType = getEntityTypeOfId(entityId);
    const { entityRecord, isInitialLoading: isLoadingEntityRecord } = useEntityFromStore({
      entityId,
      entityType,
      skip: !entityType,
    });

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
        <EuiFlyoutHeader hasBorder>
          <ToolsFlyoutHeader
            title={TITLE}
            onTitleClick={onShowOriginatingEntity}
            label={entityName}
            iconType="graphApp"
          />
        </EuiFlyoutHeader>
        <EuiFlyoutBody>
          {isLoadingEntityRecord ? (
            <EuiLoadingSpinner />
          ) : (
            <GraphVisualization
              mode="entity"
              scopeId={scopeId}
              entityId={entityId}
              entityRecord={entityRecord ?? undefined}
              entryPoint={entryPoint}
              onShowDocument={onShowDocument}
              onShowEntity={onShowEntity}
              onShowNetwork={onShowNetwork}
              onShowGrouped={onShowGrouped}
            />
          )}
        </EuiFlyoutBody>
      </>
    );
  }
);

GraphView.displayName = 'GraphView';
