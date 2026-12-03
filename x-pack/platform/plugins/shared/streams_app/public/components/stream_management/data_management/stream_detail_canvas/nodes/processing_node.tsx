/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiPanel, EuiScreenReaderOnly, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { PROCESSING_SLOT_KIND } from '../../../../../services/unit_graph';
import type { ProcessingNode as ProcessingNodeType } from '../types';
import { PROCESSING_NODE_HEIGHT, PROCESSING_NODE_WIDTH } from '../canvas_constants';
import { ConnectionHandle } from './connection_handle';
import { getNodeCardStyles } from './node_card_styles';
import { NodeIconBox } from './node_icon_box';
import { useIsUnsaved } from '../canvas_unsaved_marks';
import { ProcessingNodeStats } from './processing_node_stats';

/** Compact pill for processing applied between a source, a route and a destination. */
export function ProcessingNode({ id, data, selected, dragging }: NodeProps<ProcessingNodeType>) {
  const { euiTheme } = useEuiTheme();
  const unsaved = useIsUnsaved(id, 'node');
  const countLabel = i18n.translate('xpack.streams.canvas.processingNode.processorCount', {
    defaultMessage: '{count, plural, one {# processor} other {# processors}}',
    values: { count: data.processorCount },
  });

  return (
    <>
      <ConnectionHandle
        type="target"
        position={Position.Left}
        isConnectable={data.ref.kind === PROCESSING_SLOT_KIND.pipeline}
      />
      <EuiPanel
        className="nokey"
        hasShadow={false}
        hasBorder={!unsaved}
        paddingSize="s"
        title={data.title}
        data-test-subj="streamsCanvasProcessingNode"
        data-unsaved={unsaved || undefined}
        css={[
          getNodeCardStyles(euiTheme, {
            width: PROCESSING_NODE_WIDTH,
            selected,
            dragging,
            unsaved,
          }),
          css`
            min-height: ${PROCESSING_NODE_HEIGHT}px;
            display: grid;
            grid-template-columns: auto 1fr;
            align-items: center;
            gap: ${euiTheme.size.s};
            padding-block: ${euiTheme.size.xs};
          `,
        ]}
      >
        <NodeIconBox iconType="processor" hasBorder={false} />
        <ProcessingNodeStats slot={data.ref} />
        <EuiScreenReaderOnly>
          <span data-test-subj="streamsCanvasProcessingNodeLabel">
            {data.title}, {countLabel}
          </span>
        </EuiScreenReaderOnly>
      </EuiPanel>
      {data.output === 'fixed' ? (
        <Handle type="source" position={Position.Right} isConnectable={false} />
      ) : (
        <ConnectionHandle
          type="source"
          position={Position.Right}
          isConnectable={true}
          // A route's processing keeps the lines of its rule, which can be moved but not added to.
          isConnectableStart={data.output === 'connect'}
          connectAriaLabel={i18n.translate('xpack.streams.canvas.processingNode.connectAriaLabel', {
            defaultMessage: 'Drag to send processed data to a destination',
          })}
        />
      )}
    </>
  );
}
