/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { PROCESSING_SLOT_KIND } from '../../../../../services/unit_graph';
import {
  DESTINATION_NODE_TYPE,
  PROCESSING_NODE_TYPE,
  ROUTING_NODE_TYPE,
  SOURCE_NODE_TYPE,
  type ClassicCanvasNode,
} from '../types';

/**
 * Names a node in a message to the agent by its kind and the id the unit has for it, so the
 * agent does not have to match a title. A node the unit has no id for cannot be named.
 */
export const describeMapNode = (node: ClassicCanvasNode): string | undefined => {
  switch (node.type) {
    case SOURCE_NODE_TYPE:
      return node.data.sourceId
        ? i18n.translate('xpack.streams.canvas.copilot.node.source', {
            defaultMessage: 'the source "{title}" (id "{id}")',
            values: { title: node.data.title, id: node.data.sourceId },
          })
        : undefined;
    case DESTINATION_NODE_TYPE:
      return node.data.destinationId
        ? i18n.translate('xpack.streams.canvas.copilot.node.destination', {
            defaultMessage: 'the destination "{title}" (id "{id}")',
            values: { title: node.data.title, id: node.data.destinationId },
          })
        : undefined;
    case ROUTING_NODE_TYPE:
      return i18n.translate('xpack.streams.canvas.copilot.node.routing', {
        defaultMessage: 'the routing node of pipeline "{pipelineId}"',
        values: { pipelineId: node.data.pipelineId },
      });
    case PROCESSING_NODE_TYPE: {
      const { ref } = node.data;
      return ref.kind === PROCESSING_SLOT_KIND.route
        ? i18n.translate('xpack.streams.canvas.copilot.node.ruleProcessing', {
            defaultMessage:
              'the processing node of routing rule {ruleNumber} of pipeline "{pipelineId}"',
            // People count rules from one, the unit from zero.
            values: { ruleNumber: ref.routeIndex + 1, pipelineId: ref.pipelineId },
          })
        : i18n.translate('xpack.streams.canvas.copilot.node.processing', {
            defaultMessage: 'the processing node of pipeline "{pipelineId}"',
            values: { pipelineId: ref.pipelineId },
          });
    }
    default:
      return undefined;
  }
};

/** The question "Explain with AI" sends about a node: how it is built, and how it is running. */
export const getExplainNodeMessage = (node: string): string =>
  i18n.translate('xpack.streams.canvas.copilot.node.explainMessage', {
    defaultMessage:
      'Explain {node}: what reaches it, what it does with it, and where the data goes next. Also say how it is running: its numbers, and any errors on it.',
    values: { node },
  });

/** What "Edit with AI" puts in the chat input, for the user to finish. */
export const getEditNodeMessage = (node: string): string =>
  `${i18n.translate('xpack.streams.canvas.copilot.node.editMessage', {
    defaultMessage: 'For {node}:',
    values: { node },
  })} `;
