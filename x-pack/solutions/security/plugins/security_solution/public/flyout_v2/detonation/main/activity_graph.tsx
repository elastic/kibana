/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo } from 'react';
import { EuiBadge, EuiIcon, EuiPanel, EuiText, useEuiTheme } from '@elastic/eui';
import type { ActivityGraphNode, ActivityNodeTone } from '../report_data';
import { ACTIVITY_GRAPH } from '../report_data';
import * as i18n from '../translations';

export const DETONATION_ACTIVITY_GRAPH_TEST_ID = 'detonationActivityGraph';
export const detonationGraphNodeTestId = (id: string) => `detonationGraphNode-${id}`;
export const detonationGraphEdgeTestId = (id: string) => `detonationGraphEdge-${id}`;

const NODE_WIDTH = 150;
const CANVAS_HEIGHT = 400;

const TONE_TO_BADGE_COLOR: Record<ActivityNodeTone, string> = {
  danger: 'danger',
  warning: 'warning',
  success: 'success',
};

const Node = memo(({ node }: { node: ActivityGraphNode }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <div
      css={{
        position: 'absolute',
        transform: 'translate(-50%, -50%)',
        width: NODE_WIDTH,
        padding: `6px ${euiTheme.size.s}`,
        background: euiTheme.colors.emptyShade,
        border: `1px solid ${euiTheme.colors.lightShade}`,
        borderRadius: euiTheme.border.radius.medium,
        boxShadow: `0 1px 2px ${euiTheme.colors.lightShade}`,
      }}
      style={{ left: `${node.x}%`, top: `${node.y}%` }}
      data-test-subj={detonationGraphNodeTestId(node.id)}
    >
      <div css={{ display: 'flex', alignItems: 'center', gap: euiTheme.size.xs }}>
        <div
          css={{
            flexShrink: 0,
            width: 24,
            height: 24,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: euiTheme.border.radius.small,
            background: euiTheme.colors.backgroundBasePrimary,
          }}
        >
          <EuiIcon type={node.icon} color="primary" size="s" aria-hidden={true} />
        </div>
        <EuiText
          size="xs"
          css={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          title={node.title}
        >
          <strong>{node.title}</strong>
        </EuiText>
      </div>
      <div
        css={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: euiTheme.size.xs,
          marginBlockStart: euiTheme.size.xs,
        }}
      >
        <EuiBadge color={TONE_TO_BADGE_COLOR[node.tone]} css={{ margin: 0 }}>
          {node.badge}
        </EuiBadge>
        <EuiText size="xs" color="subdued">
          {node.subtitle}
        </EuiText>
      </div>
    </div>
  );
});
Node.displayName = 'Node';

/**
 * Process and network activity of the detonation: the detonated file, the processes it started
 * and the hosts they connected to, on the same dotted canvas as the alert flyout's graph preview.
 */
export const ActivityGraph = memo(() => {
  const { euiTheme } = useEuiTheme();
  const { nodes, edges } = ACTIVITY_GRAPH;
  const nodesById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const processCount = nodes.filter(({ kind }) => kind === 'process').length;
  const networkCount = nodes.filter(({ kind }) => kind === 'network').length;

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="none"
      data-test-subj={DETONATION_ACTIVITY_GRAPH_TEST_ID}
    >
      <div
        css={{
          padding: `${euiTheme.size.s} ${euiTheme.size.m}`,
          background: euiTheme.colors.backgroundBasePrimary,
          color: euiTheme.colors.primaryText,
          fontWeight: euiTheme.font.weight.bold,
          fontSize: euiTheme.size.m,
          borderBottom: `1px solid ${euiTheme.colors.lightShade}`,
        }}
      >
        {`${i18n.PROCESS_AND_NETWORK_ACTIVITY} (${processCount} · ${networkCount})`}
      </div>
      <div
        role="img"
        aria-label={i18n.PROCESS_AND_NETWORK_ACTIVITY}
        css={{
          position: 'relative',
          height: CANVAS_HEIGHT,
          backgroundImage: `radial-gradient(${euiTheme.colors.lightShade} 1px, transparent 1px)`,
          backgroundSize: '16px 16px',
        }}
      >
        <svg
          width="100%"
          height="100%"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          css={{ position: 'absolute', inset: 0 }}
          aria-hidden="true"
        >
          {edges.map(({ id, from, to }) => {
            const source = nodesById.get(from);
            const target = nodesById.get(to);
            if (!source || !target) {
              return null;
            }
            const isMalicious = target.tone === 'danger' && target.kind === 'network';
            return (
              <line
                key={id}
                x1={source.x}
                y1={source.y}
                x2={target.x}
                y2={target.y}
                stroke={isMalicious ? euiTheme.colors.danger : euiTheme.colors.mediumShade}
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
                data-test-subj={detonationGraphEdgeTestId(id)}
              />
            );
          })}
        </svg>
        {edges.map(({ id, from, to, label }) => {
          const source = nodesById.get(from);
          const target = nodesById.get(to);
          if (!source || !target) {
            return null;
          }
          return (
            <div
              key={`${id}-label`}
              css={{
                position: 'absolute',
                transform: 'translate(-50%, -50%)',
                padding: '0 6px',
                background: euiTheme.colors.emptyShade,
                border: `1px solid ${euiTheme.colors.lightShade}`,
                borderRadius: euiTheme.border.radius.medium,
                fontSize: 11,
                color: euiTheme.colors.subduedText,
                whiteSpace: 'nowrap',
              }}
              style={{
                left: `${(source.x + target.x) / 2}%`,
                top: `${(source.y + target.y) / 2}%`,
              }}
            >
              {label}
            </div>
          );
        })}
        {nodes.map((node) => (
          <Node key={node.id} node={node} />
        ))}
      </div>
    </EuiPanel>
  );
});

ActivityGraph.displayName = 'ActivityGraph';
