/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  GRAPH_ENDPOINT_KIND,
  PROCESSING_SLOT_KIND,
  processingNodeId,
  type UnitGraph,
  type UnitGraphEdge,
  type UnitGraphEndpoint,
} from '../../../../services/unit_graph';
import { endpointRefKey, toEndpointRef, type UnitChange } from '../../../../services/unit_changes';
import {
  configuredDestinationNodeId,
  configuredRoutingNodeId,
  configuredSourceNodeId,
  unitEdgeId,
} from './build_unit_connection_edges';

export interface UnsavedMarks {
  nodeIds: ReadonlySet<string>;
  edgeIds: ReadonlySet<string>;
}

export const NO_UNSAVED_MARKS: UnsavedMarks = { nodeIds: new Set(), edgeIds: new Set() };

type ChangedNode = Extract<UnitChange, { kind: 'routing' | 'processing' }>;

const isChangedNode = (change: UnitChange): change is ChangedNode =>
  (change.kind === 'routing' || change.kind === 'processing') && change.op !== 'removed';

/** Whether a line end sits on a routing or processing node that is new. */
const touchesNewNode = (endpoint: UnitGraphEndpoint, change: ChangedNode): boolean => {
  if (change.kind === 'processing') {
    return (
      change.op === 'added' &&
      endpoint.kind === GRAPH_ENDPOINT_KIND.processing &&
      processingNodeId(endpoint.ref) === processingNodeId(change.slot)
    );
  }
  return (
    change.op === 'added' &&
    ((endpoint.kind === GRAPH_ENDPOINT_KIND.routing && endpoint.pipelineId === change.pipelineId) ||
      (endpoint.kind === GRAPH_ENDPOINT_KIND.rule &&
        endpoint.rule.pipelineId === change.pipelineId))
  );
};

/** The rule of `pipelineId` a line leaves from, through its handle or its processing. */
const ruleIndexOf = (endpoint: UnitGraphEndpoint, pipelineId: string): number | undefined => {
  if (endpoint.kind === GRAPH_ENDPOINT_KIND.rule && endpoint.rule.pipelineId === pipelineId) {
    return endpoint.rule.ruleIndex;
  }
  return endpoint.kind === GRAPH_ENDPOINT_KIND.processing &&
    endpoint.ref.kind === PROCESSING_SLOT_KIND.route &&
    endpoint.ref.pipelineId === pipelineId
    ? endpoint.ref.routeIndex
    : undefined;
};

const isNewLine = ({ source, target }: UnitGraphEdge, change: ChangedNode): boolean => {
  if (touchesNewNode(source, change) || touchesNewNode(target, change)) {
    return true;
  }
  if (change.kind === 'processing') {
    return false;
  }
  const ruleIndex = ruleIndexOf(source, change.pipelineId);
  const targetKey = endpointRefKey(toEndpointRef(target));
  return change.newRuleLines.some(
    (line) => line.ruleIndex === ruleIndex && endpointRefKey(line.target) === targetKey
  );
};

/**
 * The canvas ids of the nodes and lines the change list marks as unsaved, on `graph` of the
 * unsaved unit, plus the sources in `savingSourceIds` whose create has not answered yet.
 */
export const getUnsavedMarks = (
  changes: readonly UnitChange[],
  graph: UnitGraph,
  savingSourceIds: readonly string[] = []
): UnsavedMarks => {
  if (changes.length === 0 && savingSourceIds.length === 0) {
    return NO_UNSAVED_MARKS;
  }
  const nodeIds = new Set<string>(savingSourceIds.map(configuredSourceNodeId));
  const addedLines = new Set<string>();
  const changedNodes: ChangedNode[] = [];
  for (const change of changes) {
    switch (change.kind) {
      case 'source':
        if (change.op === 'added') {
          nodeIds.add(configuredSourceNodeId(change.id));
        }
        break;
      case 'destination':
        if (change.op === 'added') {
          nodeIds.add(configuredDestinationNodeId(change.id));
        }
        break;
      case 'connection':
        if (change.op === 'added') {
          addedLines.add(`${endpointRefKey(change.from)}->${endpointRefKey(change.to)}`);
        }
        break;
      case 'routing':
      case 'processing':
        if (isChangedNode(change)) {
          changedNodes.push(change);
          nodeIds.add(
            change.kind === 'routing'
              ? configuredRoutingNodeId(change.pipelineId)
              : processingNodeId(change.slot)
          );
        }
        break;
    }
  }
  const edgeIds = new Set<string>();
  for (const edge of graph.edges) {
    const key = `${endpointRefKey(toEndpointRef(edge.source))}->${endpointRefKey(
      toEndpointRef(edge.target)
    )}`;
    if (addedLines.has(key) || changedNodes.some((change) => isNewLine(edge, change))) {
      edgeIds.add(unitEdgeId(edge));
    }
  }
  return { nodeIds, edgeIds };
};
