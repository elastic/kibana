/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { AttachmentTypeDefinition } from '@kbn/agent-builder-server/attachments';
import type { Attachment } from '@kbn/agent-builder-common/attachments';
import { SecurityAgentBuilderAttachments } from '../../../common/constants';
import { securityAttachmentDataSchema } from './security_attachment_data_schema';

export const eventAttachmentDataSchema = lazySchema(() =>
  securityAttachmentDataSchema.extend({
    event_id: z.string().min(1).max(512),
    index: z.string().min(1).max(512),
  })
);

export type EventAttachmentData = z.infer<typeof eventAttachmentDataSchema>;

const isEventAttachmentData = (data: unknown): data is EventAttachmentData =>
  eventAttachmentDataSchema.safeParse(data).success;

/** By-reference security event. The document stays in its index; the conversation stores the id. */
export const createEventAttachmentType = (): AttachmentTypeDefinition => {
  return {
    id: SecurityAgentBuilderAttachments.event,
    validate: (input) => {
      const parsed = eventAttachmentDataSchema.safeParse(input);
      if (parsed.success) {
        return { valid: true, data: parsed.data };
      }
      return { valid: false, error: parsed.error.message };
    },
    format: (attachment: Attachment<string, unknown>) => {
      const data = attachment.data;
      if (!isEventAttachmentData(data)) {
        throw new Error(`Invalid event attachment data for attachment ${attachment.id}`);
      }
      return {
        getRepresentation: () => ({
          type: 'text' as const,
          value: `Security event ${data.event_id} in ${data.index}`,
        }),
      };
    },
    getAgentDescription: () =>
      'A security event referenced by id and index. Use the id to look the event up; do not treat the label as the event body.',
    getTools: () => [],
  };
};
