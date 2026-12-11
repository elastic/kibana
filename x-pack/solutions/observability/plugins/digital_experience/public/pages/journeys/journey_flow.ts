/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EXIT_LABEL,
  OTHER_PAGES_LABEL,
  type JourneyNode,
  type JourneyResult,
} from '../../../common/journey';
import type { FlowChartLink, FlowChartNode } from '../../components/flow_charts';

export const journeyNodeLabel = (node: JourneyNode): string =>
  node.kind === 'page' ? node.page : node.kind === 'other' ? OTHER_PAGES_LABEL : EXIT_LABEL;

/** A journey as the nodes and links of a flow chart: a column per step. */
export const toFlowChart = ({
  nodes,
  links,
}: Pick<JourneyResult, 'nodes' | 'links'>): { nodes: FlowChartNode[]; links: FlowChartLink[] } => ({
  nodes: nodes.map((node) => ({
    id: node.id,
    label: journeyNodeLabel(node),
    column: node.step,
    value: node.sessions,
    kind: node.kind === 'page' ? 'default' : node.kind,
  })),
  links: links.map(({ source, target, sessions }) => ({ source, target, value: sessions })),
});
