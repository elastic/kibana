/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiPanel, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { Position, type NodeProps } from '@xyflow/react';
import { ConnectionHandle } from './connection_handle';
import type { DestinationNode as DestinationNodeType } from '../types';
import { DESTINATION_NODE_WIDTH } from '../canvas_constants';
import { DestinationNodeStats } from './destination_node_stats';
import { DESTINATION_TYPES_WITH_STATS } from './destination_stats_status';
import { NodeCardLayout } from './node_card_layout';
import { getCompactCardPaddingStyles, getNodeCardStyles } from './node_card_styles';

export function DestinationNode({ data, selected, dragging }: NodeProps<DestinationNodeType>) {
  const { euiTheme } = useEuiTheme();
  const indexCountLabel =
    typeof data.indexCount === 'number' && data.indexCount > 0
      ? i18n.translate('xpack.streams.canvas.destinationNode.indexCount', {
          defaultMessage: '{indexCount, plural, one {# index} other {# indices}}',
          values: { indexCount: data.indexCount },
        })
      : undefined;

  return (
    <>
      <ConnectionHandle
        type="target"
        position={Position.Left}
        isConnectable={Boolean(data.destinationId)}
      />
      <EuiPanel
        // `nokey` stops React Flow from arming a marquee when a Shift+drag starts
        // on the card, so Shift+click multi-select stays stable.
        className="nokey"
        hasShadow={false}
        hasBorder
        paddingSize="m"
        data-test-subj="streamsCanvasDestinationNode"
        css={[
          getNodeCardStyles(euiTheme, { width: DESTINATION_NODE_WIDTH, selected, dragging }),
          getCompactCardPaddingStyles(euiTheme),
        ]}
      >
        <NodeCardLayout
          title={data.title}
          caption={indexCountLabel}
          captionTestSubj="streamsCanvasDestinationIndexCount"
          subtitle={data.subtitle}
          notice={data.notice}
          noticeTestSubj="streamsCanvasDestinationNotice"
          iconType={data.iconType}
          signals={data.signals}
          signalBadgeTestSubj="streamsCanvasDestinationSignalBadge"
          subtitleTestSubj="streamsCanvasDestinationSubtitle"
        >
          {data.destinationId &&
            data.destinationType &&
            DESTINATION_TYPES_WITH_STATS.includes(data.destinationType) && (
              <DestinationNodeStats
                destinationId={data.destinationId}
                hasSavedSource={data.hasSavedSource}
              />
            )}
        </NodeCardLayout>
      </EuiPanel>
    </>
  );
}
