/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';

/** One stage of a funnel: the ordered stages narrow from the first. */
export interface FunnelStage {
  id: string;
  label: string;
  value: number;
}

/** A funnel stage with the figures derived from the stages before it. */
export interface FunnelStageMetrics extends FunnelStage {
  /** Position in the funnel, from 0. */
  index: number;
  /** `value` as a share (0 to 1) of the first stage's. */
  shareOfFirst: number;
  /** `value` as a share (0 to 1) of the previous stage's; 1 for the first stage. */
  conversionFromPrevious: number;
  /** What the previous stage lost on the way to this one; 0 for the first stage. */
  dropOff: number;
  /** `dropOff` as a share (0 to 1) of the previous stage's value. */
  dropOffShare: number;
}

export interface ValueFormatters {
  /** A count, e.g. `1,204`. */
  formatValue?: (value: number) => string;
  /** A share between 0 and 1, e.g. `42%`. */
  formatPercent?: (share: number) => string;
}

export interface FunnelChartProps extends ValueFormatters {
  stages: readonly FunnelStage[];
  /** Called when a stage is clicked or activated with the keyboard. */
  onStageClick?: (stageId: string) => void;
  /** Content shown beside a stage, e.g. a button that opens what dropped before it. */
  renderStageActions?: (stage: FunnelStageMetrics) => ReactNode;
  'data-test-subj'?: string;
}

/** How a node of a flow is drawn: `other` groups what is not shown, `exit` is where the flow ends. */
export type FlowNodeKind = 'default' | 'other' | 'exit';

export interface FlowChartNode {
  id: string;
  label: string;
  /** The column the node is in, from 0; links usually go from a column to a later one. */
  column: number;
  /** The weight of the node: it sets its height. */
  value: number;
  kind?: FlowNodeKind;
}

export interface FlowChartLink {
  source: string;
  target: string;
  /** The weight of the link: it sets the thickness of its ribbon. */
  value: number;
}

export interface FlowChartProps extends ValueFormatters {
  nodes: readonly FlowChartNode[];
  links: readonly FlowChartLink[];
  /** Called when a node is clicked or activated with the keyboard. */
  onNodeClick?: (nodeId: string) => void;
  /** Titles above the columns, by column index; none are shown for columns without one. */
  columnLabels?: readonly string[];
  showMiniMap?: boolean;
  /** Height of the chart in pixels; as tall as the flow needs when unset. */
  height?: number;
  /** Accessible name of the chart. */
  'aria-label': string;
  'data-test-subj'?: string;
}
