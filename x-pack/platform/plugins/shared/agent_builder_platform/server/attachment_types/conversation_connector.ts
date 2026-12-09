/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import {
  TEMPLATED_CONVERSATION_CONNECTOR_TYPES,
  CONVERSATION_CONNECTOR_ATTACHMENT_TYPE,
} from '@kbn/agent-builder-common';
import type { AttachmentTypeDefinition } from '@kbn/agent-builder-server/attachments';

const connectorStateSchema = lazySchema(() => z.object({
  connector_id: z.string().min(1).max(256),
  connector_type: z.enum(TEMPLATED_CONVERSATION_CONNECTOR_TYPES),
  external_id: z.string().max(512).nullable(),
  external_url: z.string().max(2048).nullable(),
  pushed_at: z.string().max(64).nullable(),
  pushed_by: z.string().max(256).nullable(),
}));

export type ConversationConnectorData = z.infer<typeof connectorStateSchema>;

/** Hidden record of the last ITSM push. The case timeline reads the push event, not this attachment. */
export const createConversationConnectorAttachmentType = (): AttachmentTypeDefinition<
  typeof CONVERSATION_CONNECTOR_ATTACHMENT_TYPE,
  ConversationConnectorData
> => {
  return {
    id: CONVERSATION_CONNECTOR_ATTACHMENT_TYPE,
    validate: (input) => {
      const parsed = connectorStateSchema.safeParse(input);
      if (!parsed.success) {
        return { valid: false, error: parsed.error.message };
      }
      return { valid: true, data: parsed.data };
    },
    format: (attachment) => ({
      getRepresentation: () => ({
        type: 'text' as const,
        value: `External incident (${attachment.data.connector_type})${
          attachment.data.external_url ? `: ${attachment.data.external_url}` : ''
        }`,
      }),
    }),
    getAgentDescription: () =>
      'The external ITSM ticket this conversation was last pushed to. Do not edit it.',
    getTools: () => [],
  };
};
