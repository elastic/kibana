/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { WORLD_SIZE } from '../../constants';
import type { DiscoveryNode, DiscoveryVisibility, RenderedNode } from '../../types';
import { DiscoveryCircle } from './graph_circle';

export interface DiscoveryGraphSvgProps {
  renderedNodes: readonly RenderedNode[];
  onNodeClick: (node: DiscoveryNode, visibility: DiscoveryVisibility) => void;
}

export const DiscoveryGraphSvg = ({ renderedNodes, onNodeClick }: DiscoveryGraphSvgProps) => (
  <svg
    width={WORLD_SIZE}
    height={WORLD_SIZE}
    // Overlays the world origin inside ViewportPortal; style keeps the SVG out of normal flow.
    style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none' }}
  >
    {renderedNodes.map(({ node, visibility }) => (
      <DiscoveryCircle
        key={node.id}
        node={node}
        visibility={visibility}
        onNodeClick={onNodeClick}
      />
    ))}
  </svg>
);
