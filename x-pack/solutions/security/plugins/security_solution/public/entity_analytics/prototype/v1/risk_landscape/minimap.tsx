/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { MiniMap, Panel, type MiniMapNodeProps, type Node } from '@xyflow/react';
import { EuiButtonIcon, EuiToolTip, transparentize, useEuiShadow, useEuiTheme } from '@elastic/eui';
import { Global, css } from '@emotion/react';
import {
  GRAPH_MINIMAP_ENTITY_NODE_ID,
  GRAPH_MINIMAP_EVENT_NODE_ID,
  GRAPH_MINIMAP_ID,
  GRAPH_MINIMAP_RELATIONSHIP_NODE_ID,
} from '@kbn/cloud-security-posture-graph/src/components/test_ids';

/**
 * The Graph's minimap (`@kbn/cloud-security-posture-graph` `Minimap`) for the spotlight: the same
 * card, mask, collapse button, zoom and pan, and the same way of drawing a node by its kind:
 * - an entity is a block in the entity's colour,
 * - a relationship is a block in the dark colour of the relationship pills,
 * - an event or alert is a block in its own colour (alerts are red).
 *
 * The Graph's component can't be used as it is: it draws every entity 300×240 and every connector
 * 220×20, the sizes of its own layout, where the spotlight's cards differ in size (the spotlighted
 * entity is far bigger than a record). Here a block has the size of its card.
 */

type MinimapKind = 'entity' | 'relationship' | 'event';

/** The spotlight's node types as the kinds the Graph's minimap knows. */
const KIND_BY_NODE_TYPE: Record<string, MinimapKind | undefined> = {
  hero: 'entity',
  entity: 'entity',
  relationship: 'relationship',
  alerts: 'event',
  attacks: 'event',
  investigations: 'event',
  alertItem: 'event',
};

const TEST_SUBJ: Record<MinimapKind, string> = {
  entity: GRAPH_MINIMAP_ENTITY_NODE_ID,
  relationship: GRAPH_MINIMAP_RELATIONSHIP_NODE_ID,
  event: GRAPH_MINIMAP_EVENT_NODE_ID,
};

/** Height of the MiniMap in pixels, used to offset the collapse button above it. */
const MINIMAP_HEIGHT = 120;
const MINIMAP_WIDTH = 200;

export const SpotlightMinimapV1: React.FC<{ nodes: Node[] }> = ({ nodes }) => {
  const { euiTheme } = useEuiTheme();
  const [isExpanded, setIsExpanded] = useState(true);
  const shadow = useEuiShadow('s');

  const kindById = useMemo(
    () => new Map(nodes.map((node) => [node.id, KIND_BY_NODE_TYPE[node.type ?? '']])),
    [nodes]
  );
  const fills = useMemo<Record<MinimapKind, string>>(
    () => ({
      entity: euiTheme.colors.primary,
      relationship: euiTheme.colors.backgroundFilledText,
      event: euiTheme.colors.danger,
    }),
    [euiTheme]
  );

  const NodeRenderer = useCallback(
    ({ id, x, y, width, height }: MiniMapNodeProps) => {
      const kind = kindById.get(id);
      // Column titles and anything unknown are not part of the picture.
      if (!kind) return null;
      return (
        <rect
          data-id={id}
          data-test-subj={TEST_SUBJ[kind]}
          x={x}
          y={y}
          width={width}
          height={height}
          fill={fills[kind]}
        />
      );
    },
    [kindById, fills]
  );

  const border = `${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain}`;
  const radius = euiTheme.border.radius.panel;

  return (
    <>
      {/* Expanded, the minimap is the bottom half of a card whose top half holds the button. */}
      {isExpanded && (
        <Global
          styles={css`
            .react-flow__minimap {
              border: ${border};
              border-top: none;
              border-radius: 0 0 ${radius} ${radius};
              overflow: hidden;
              padding: 0;
            }
          `}
        />
      )}
      <Panel
        position="bottom-right"
        style={{ marginBottom: isExpanded ? MINIMAP_HEIGHT + 15 : 0, padding: 0 }}
      >
        {isExpanded ? (
          <div
            style={{
              width: MINIMAP_WIDTH,
              background: euiTheme.colors.backgroundBasePlain,
              border,
              borderBottom: 'none',
              borderRadius: `${radius} ${radius} 0 0`,
              display: 'flex',
              justifyContent: 'flex-end',
              // Keeps the button's corners inside the rounder ones of the card.
              padding: euiTheme.size.xs,
            }}
          >
            <EuiToolTip content="Collapse minimap" disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="minus"
                aria-label="Collapse minimap"
                onClick={() => setIsExpanded(false)}
                size="xs"
                color="text"
              />
            </EuiToolTip>
          </div>
        ) : (
          <div
            style={{
              width: 32,
              height: 32,
              background: euiTheme.colors.backgroundBasePlain,
              border,
              borderRadius: radius,
              boxShadow: shadow,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <EuiToolTip content="Expand minimap" disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="map"
                aria-label="Expand minimap"
                size="xs"
                color="text"
                onClick={() => setIsExpanded(true)}
              />
            </EuiToolTip>
          </div>
        )}
      </Panel>
      <div data-test-subj={GRAPH_MINIMAP_ID}>
        {isExpanded && (
          <MiniMap
            maskColor={transparentize(euiTheme.colors.backgroundBaseFormsControlDisabled, 0.75)}
            nodeComponent={NodeRenderer}
            style={{
              height: MINIMAP_HEIGHT,
              width: MINIMAP_WIDTH,
              // `bgColor` would also tint the mask, so the background goes in the style.
              backgroundColor: euiTheme.colors.backgroundBasePlain,
            }}
            zoomable
            pannable
            zoomStep={2}
            position="bottom-right"
          />
        )}
      </div>
    </>
  );
};
