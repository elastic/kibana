/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrailNode } from '@kbn/alertzero-common';
import {
  EM_DASH,
  GRAPH_CONNECTOR_LABELS,
  GRAPH_VERDICT_LABELS,
  getGraphConnectorClassifiedConfidenceLabel,
  getGraphConnectorClassifiedLabel,
  getGraphConnectorConfidenceRange,
  getGraphConnectorEvaluatedLabel,
  labelOrRaw,
} from '../translations';
import { formatConfidence } from './trail_node_content';

type ConnectorNode = Extract<TrailNode, { type: 'connector' }>;

const getConfidenceText = (min?: number, max?: number): string | undefined => {
  const [low, high] = [min, max].map((value) =>
    value === undefined ? undefined : formatConfidence(value)
  );
  if (low === undefined) return high;
  if (high === undefined || high === low) return low;
  return getGraphConnectorConfidenceRange(low, high);
};

const getClassifiedLabel = (target?: TrailNode): string | undefined => {
  if (target?.type !== 'classification') return undefined;
  const { verdict, confidenceMin, confidenceMax } = target.details;
  const verdictLabel = labelOrRaw(GRAPH_VERDICT_LABELS, verdict);
  const confidence = getConfidenceText(confidenceMin, confidenceMax);

  return confidence === undefined
    ? getGraphConnectorClassifiedLabel(verdictLabel)
    : getGraphConnectorClassifiedConfidenceLabel(verdictLabel, confidence);
};

const getEvaluatedLabel = (target?: TrailNode): string => {
  const floor = target?.type === 'triage_decision' ? target.details.confidenceFloor : undefined;

  return floor === undefined
    ? GRAPH_CONNECTOR_LABELS.evaluated
    : getGraphConnectorEvaluatedLabel(formatConfidence(floor));
};

/**
 * The text of a connector pill, by link kind and the details of the nodes it joins. A kind this
 * code does not know, or a neighbour that is missing where one is needed, shows the raw link kind
 * (an em dash when there is none), never the server title.
 */
export const getConnectorLabel = (
  { details: { linkKind, targetId } }: ConnectorNode,
  nodesById: ReadonlyMap<string, TrailNode>
): string => {
  const fallback = linkKind || EM_DASH;
  const target = nodesById.get(targetId);

  switch (linkKind) {
    case 'classified_as':
      return getClassifiedLabel(target) ?? fallback;
    case 'evaluated':
      return getEvaluatedLabel(target);
    default:
      return labelOrRaw(GRAPH_CONNECTOR_LABELS, linkKind) || fallback;
  }
};
