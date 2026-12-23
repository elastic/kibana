/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { isEqual } from 'lodash';
import { useKibana } from '../../../../hooks/use_kibana';
import type { ProcessingNodeRef } from '../../../../services/unit_graph';
import { safeTrack } from '../../../../telemetry/safe_track';
import type { NodeTelemetryStatus } from '../../../../telemetry/unit_types';
import { useStatsManagerActorRef } from '../../../unit_stats/state_management/use_stats_manager';
import type { RoutingFlyoutTarget } from '../../../stream_routing_flyout/state_management/routing_flyout_machine';
import {
  getDestinationTelemetryStatus,
  getSourceTelemetryStatus,
} from './nodes/node_telemetry_status';
import {
  DESTINATION_NODE_TYPE,
  PROCESSING_NODE_TYPE,
  ROUTING_NODE_TYPE,
  SOURCE_NODE_TYPE,
  type ClassicCanvasNode,
} from './types';

interface OpenFlyouts {
  openSourceId?: string;
  flyoutName: string | null;
  flyoutKind: 'destination' | 'index' | null;
  processingSlot?: ProcessingNodeRef;
  routingTarget?: RoutingFlyoutTarget;
}

export const useTrackNodeOpened = ({
  openSourceId,
  flyoutName,
  flyoutKind,
  processingSlot,
  routingTarget,
}: OpenFlyouts): ((node: ClassicCanvasNode) => void) => {
  const {
    services: { telemetryClient },
  } = useKibana();
  const statsActorRef = useStatsManagerActorRef();

  return useCallback(
    (node: ClassicCanvasNode) =>
      safeTrack(() => {
        const report = (nodeType: ClassicCanvasNode['type'], status: NodeTelemetryStatus) =>
          telemetryClient.trackNodeOpened({ node_type: nodeType, status });
        const { components } = statsActorRef.getSnapshot().context;
        switch (node.type) {
          case SOURCE_NODE_TYPE: {
            const { sourceId } = node.data;
            if (sourceId && sourceId !== openSourceId) {
              report(node.type, getSourceTelemetryStatus(components.source[sourceId]?.entry));
            }
            return;
          }
          case DESTINATION_NODE_TYPE: {
            const { destinationId, hasSavedSource } = node.data;
            if (destinationId && !(flyoutKind === 'destination' && flyoutName === destinationId)) {
              // The node ignores the cached stats of a destination that no saved source feeds.
              report(
                node.type,
                getDestinationTelemetryStatus(
                  hasSavedSource ? components.destination[destinationId]?.entry : undefined
                )
              );
            }
            return;
          }
          case ROUTING_NODE_TYPE:
            if (
              !(
                routingTarget?.kind === 'pipeline' &&
                routingTarget.pipelineId === node.data.pipelineId
              )
            ) {
              report(node.type, 'unknown');
            }
            return;
          case PROCESSING_NODE_TYPE:
            if (!isEqual(processingSlot, node.data.ref)) {
              report(node.type, 'unknown');
            }
            return;
        }
      }),
    [
      flyoutKind,
      flyoutName,
      openSourceId,
      processingSlot,
      routingTarget,
      statsActorRef,
      telemetryClient,
    ]
  );
};
