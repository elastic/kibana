/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { BaseEdge, Handle, Position, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react';
import { useEuiTheme } from '@elastic/eui';
import type { FlowNodeKind } from './types';

export interface FlowNodeData extends Record<string, unknown> {
  /** The size of the box in pixels. */
  width: number;
  height: number;
  label: string;
  /** The value and its share of the flow, already formatted. */
  figures: string;
  kind: FlowNodeKind;
  onActivate: () => void;
}

export interface FlowEdgeData extends Record<string, unknown> {
  /** The centre line of the ribbon, in the coordinates the nodes are placed in. */
  path: string;
  thickness: number;
  kind: FlowNodeKind;
  /** What the ribbon says when hovered. */
  title: string;
}

export type FlowNodeType = Node<FlowNodeData, 'flowNode'>;
export type FlowHeaderType = Node<{ label: string }, 'flowHeader'>;
export type FlowEdgeType = Edge<FlowEdgeData, 'flowEdge'>;

/** The fill of a node and of the ribbons that end in it, by kind. */
export const useKindColors = (): Record<FlowNodeKind, string> => {
  const { euiTheme } = useEuiTheme();
  return {
    default: euiTheme.colors.vis.euiColorVis1,
    other: euiTheme.colors.mediumShade,
    exit: euiTheme.colors.danger,
  };
};

/** A node: a box as tall as its value with its label and figures on it. */
export function FlowNodeView({ data }: NodeProps<FlowNodeType>) {
  const { euiTheme } = useEuiTheme();
  const colors = useKindColors();
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${data.label}: ${data.figures}`}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          data.onActivate();
        }
      }}
      title={`${data.label}: ${data.figures}`}
      css={{
        width: data.width,
        height: data.height,
        boxSizing: 'border-box',
        background: colors[data.kind],
        color: euiTheme.colors.plainDark,
        borderRadius: euiTheme.border.radius.small,
        padding: `0 ${euiTheme.size.s}`,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        overflow: 'hidden',
        fontSize: euiTheme.size.m,
        lineHeight: 1.25,
        cursor: 'pointer',
        '&:focus-visible': { outline: `2px solid ${euiTheme.colors.primary}`, outlineOffset: 2 },
      }}
    >
      <strong css={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {data.label}
      </strong>
      <span css={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {data.figures}
      </span>
      <Handle type="target" position={Position.Left} isConnectable={false} css={{ opacity: 0 }} />
      <Handle type="source" position={Position.Right} isConnectable={false} css={{ opacity: 0 }} />
    </div>
  );
}

/** A weighted edge: a ribbon whose stroke is as thick as the link's value. */
export function FlowEdgeView({ id, data }: EdgeProps<FlowEdgeType>) {
  const colors = useKindColors();
  if (!data) {
    return null;
  }
  return (
    <g data-test-subj="flowChartsRibbon">
      <BaseEdge
        id={id}
        path={data.path}
        style={{ stroke: colors[data.kind], strokeOpacity: 0.3, strokeWidth: data.thickness }}
      />
      <title>{data.title}</title>
    </g>
  );
}

/** The title of a column. */
export function FlowHeaderView({ data }: NodeProps<FlowHeaderType>) {
  const { euiTheme } = useEuiTheme();
  return (
    <div css={{ color: euiTheme.colors.subduedText, fontSize: euiTheme.size.m, fontWeight: 600 }}>
      {data.label}
    </div>
  );
}
