/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_CONNECTION_RESOURCES } from '@kbn/apm-api-shared';
import { i18n } from '@kbn/i18n';
import { useMemo } from 'react';
import { SERVICE_NAME, SPAN_DESTINATION_SERVICE_RESOURCE } from '../../../../common/es_fields/apm';
import { isMessagingExitSpan } from '../../../../common/service_map/get_service_map_nodes';
import { getEdgeMetrics } from '../../../../common/agent_builder/attachments/service_map_transform';
import type { ServiceMapEdge } from '../../../../common/service_map';
import type {
  RequestFlyoutConnection,
  RequestFlyoutNoMetricsConnection,
} from '../../shared/request_flyout/types';

type ServiceMapFlyoutEdge = Pick<ServiceMapEdge, 'source' | 'target' | 'data'>;

/** A closed-group edge that lists its member connections. */
export function isServiceGroupFlyoutEdge(edge: ServiceMapEdge | null): edge is ServiceMapEdge {
  return Boolean(
    edge?.data?.serviceGroupConnections?.length ||
    edge?.data?.reverse?.serviceGroupConnections?.length
  );
}

type EdgeFlyoutConnection = RequestFlyoutConnection | RequestFlyoutNoMetricsConnection;

export interface ServiceMapEdgeFlyoutProps {
  /** The drawn direction: null when no edge is selected or the edge cannot open a flyout. */
  connection: EdgeFlyoutConnection | null;
  /** The other direction of a bidirectional edge: null when the edge has none. */
  reverseConnection: EdgeFlyoutConnection | null;
}

/** The connections the request flyout shows for a selected edge, in both directions. */
export function useServiceMapEdgeFlyoutProps({
  selectedEdgeForFlyout,
}: {
  selectedEdgeForFlyout: ServiceMapFlyoutEdge | null;
}): ServiceMapEdgeFlyoutProps {
  return useMemo(() => {
    const connection = getEdgeConnection(selectedEdgeForFlyout);
    return {
      connection,
      reverseConnection: getReverseEdgeConnection(selectedEdgeForFlyout, connection),
    };
  }, [selectedEdgeForFlyout]);
}

/**
 * The connection of one edge: null when the edge cannot open a flyout, a connection without
 * metrics when the source is a messaging queue or a group of resources.
 */
function getEdgeConnection(edge: ServiceMapFlyoutEdge | null): EdgeFlyoutConnection | null {
  if (!edge) {
    return null;
  }

  const { sourceData, targetData, sourceLabel, targetLabel, resources, isGrouped } =
    edge.data ?? {};
  const groupedConnections = edge.data?.groupedConnections;

  // Edge to an "N resources" node: the source is the service node itself.
  if (isGrouped && groupedConnections?.length) {
    const groupedResources = groupedConnections.map((connection) => ({
      resource: connection[SPAN_DESTINATION_SERVICE_RESOURCE] ?? connection.label,
      spanType: connection.spanType,
      spanSubtype: connection.spanSubtype,
    }));
    const { spanType, spanSubtype } = groupedResources[0];
    return {
      sourceServiceName: edge.source,
      sourceLabel: edge.source,
      targetLabel: i18n
        .translate('xpack.apm.requestFlyout.groupedTargetLabel', {
          defaultMessage: '{count} {type} resources',
          values: { count: groupedResources.length, type: spanSubtype ?? spanType ?? '' },
        })
        .replace(/\s+/g, ' '),
      // The routes cap the resources: a very large group is trimmed to the first ones.
      dependencies: groupedResources
        .slice(0, MAX_CONNECTION_RESOURCES)
        .map(({ resource }) => resource),
      groupedResources,
    };
  }

  const sourceServiceName =
    sourceData && SERVICE_NAME in sourceData ? sourceData[SERVICE_NAME] : undefined;
  const targetServiceName =
    targetData && SERVICE_NAME in targetData ? targetData[SERVICE_NAME] : undefined;
  const dependencyName =
    targetData && SPAN_DESTINATION_SERVICE_RESOURCE in targetData
      ? targetData[SPAN_DESTINATION_SERVICE_RESOURCE]
      : undefined;

  const labels = {
    sourceLabel: sourceLabel ?? sourceServiceName ?? edge.source,
    targetLabel: targetLabel ?? targetServiceName ?? dependencyName ?? edge.target,
  };

  // Edges from a queue, or from a group of resources, have no exit spans to measure.
  if (isGrouped || isMessagingExitSpan(sourceData)) {
    return labels;
  }

  if (!sourceServiceName) {
    return null;
  }

  const dependencies = resources?.length
    ? resources.slice(0, MAX_CONNECTION_RESOURCES)
    : dependencyName
      ? [dependencyName]
      : [];

  return {
    sourceServiceName,
    ...labels,
    dependencies,
    targetServiceName,
    dependencyName,
    payloadMetrics: dependencies.length === 0 ? getEdgeMetrics(edge) : undefined,
  };
}

/** The other direction, reusing the forward connection for a grouped edge. */
function getReverseEdgeConnection(
  edge: ServiceMapFlyoutEdge | null,
  connection: EdgeFlyoutConnection | null
): EdgeFlyoutConnection | null {
  if (!edge) {
    return null;
  }

  const { isGrouped, isBidirectional, reverse } = edge.data ?? {};
  // The group → service side of a resource group has no exit spans to measure.
  if (isGrouped && isBidirectional && connection) {
    return { sourceLabel: connection.targetLabel, targetLabel: connection.sourceLabel };
  }

  if (!reverse) {
    return null;
  }

  return getEdgeConnection({
    ...edge,
    source: edge.target,
    target: edge.source,
    data: { isBidirectional: true, ...reverse },
  });
}
