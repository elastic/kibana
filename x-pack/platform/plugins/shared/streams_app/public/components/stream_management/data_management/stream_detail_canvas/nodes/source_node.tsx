/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiPanel, useEuiTheme } from '@elastic/eui';
import { Position, type NodeProps } from '@xyflow/react';
import { ConnectionHandle } from './connection_handle';
import type { SourceNode as SourceNodeType } from '../types';
import { SOURCE_NODE_WIDTH } from '../canvas_constants';
import { NodeCardLayout } from './node_card_layout';
import { getCompactCardPaddingStyles, getNodeCardStyles } from './node_card_styles';
import { useIsUnsaved } from '../canvas_unsaved_marks';
import { SourceNodeStats } from './source_node_stats';
import { SOURCE_TYPES_WITH_STATS } from './source_stats_status';

export function SourceNode({ id, data, selected, dragging }: NodeProps<SourceNodeType>) {
  const { euiTheme } = useEuiTheme();
  const unsaved = useIsUnsaved(id, 'node');

  return (
    <>
      <EuiPanel
        // `nokey` stops React Flow from arming a marquee when a Shift+drag starts
        // on the card, so Shift+click multi-select stays stable.
        className="nokey"
        hasShadow={false}
        hasBorder={!unsaved}
        paddingSize="m"
        data-test-subj="streamsCanvasSourceNode"
        data-unsaved={unsaved || undefined}
        css={[
          getNodeCardStyles(euiTheme, { width: SOURCE_NODE_WIDTH, selected, dragging, unsaved }),
          getCompactCardPaddingStyles(euiTheme),
        ]}
      >
        <NodeCardLayout
          title={data.title}
          caption={data.subtitle}
          captionTestSubj="streamsCanvasSourceType"
          iconType={data.iconType}
          signals={data.signals}
          signalBadgeTestSubj="streamsCanvasSourceSignalBadge"
        >
          {data.sourceId &&
            data.sourceType &&
            SOURCE_TYPES_WITH_STATS.includes(data.sourceType) && (
              <SourceNodeStats sourceId={data.sourceId} />
            )}
        </NodeCardLayout>
      </EuiPanel>
      <ConnectionHandle
        id={data.sourceId}
        type="source"
        position={Position.Right}
        isConnectable={Boolean(data.sourceId)}
      />
    </>
  );
}
