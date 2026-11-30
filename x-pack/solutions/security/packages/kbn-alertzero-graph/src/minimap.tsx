/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import { MiniMap } from '@xyflow/react';
import type { Node } from '@xyflow/react';
import { transparentize, useEuiTheme } from '@elastic/eui';

export interface MinimapProps {
  zoomable?: boolean;
  pannable?: boolean;
  highlightedNodeIds?: string[];
}

const MINIMAP_WIDTH = 200;
const MINIMAP_HEIGHT = 120;

/** Scaled-down overview of the whole graph; highlighted nodes are drawn in the primary color. */
export const Minimap = ({
  zoomable = true,
  pannable = true,
  highlightedNodeIds = [],
}: MinimapProps) => {
  const { euiTheme } = useEuiTheme();
  const highlighted = useMemo(() => new Set(highlightedNodeIds), [highlightedNodeIds]);

  const getNodeColor = useCallback(
    ({ id }: Node) =>
      highlighted.has(id) ? euiTheme.colors.primary : euiTheme.colors.borderBaseProminent,
    [highlighted, euiTheme]
  );

  return (
    <div data-test-subj="alertzeroGraphMinimap">
      <MiniMap
        position="bottom-right"
        nodeColor={getNodeColor}
        maskColor={transparentize(euiTheme.colors.backgroundBaseFormsControlDisabled, 0.75)}
        style={{
          width: MINIMAP_WIDTH,
          height: MINIMAP_HEIGHT,
          backgroundColor: euiTheme.colors.backgroundBasePlain,
        }}
        zoomable={zoomable}
        pannable={pannable}
      />
    </div>
  );
};
