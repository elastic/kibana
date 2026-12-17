/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';

/**
 * Creates a panel from a visualization attachment the conversation already holds. It is not a panel
 * kind: the attachment decides which embeddable it becomes.
 */
export const attachmentPanelInputSchema = lazySchema(() =>
  z.object({
    type: z
      .literal('attachment')
      .describe(
        'Place a visualization that create_visualization already returned, or a panel copy the user added to the chat.'
      ),
    attachment_id: z
      .string()
      .max(256)
      .describe(
        "ID of a visualization attachment in this conversation, as returned by create_visualization or added by the user. The panel is built from the attachment's latest version: its kind (Lens, Vega or custom content) determines the panel type; a copy of another panel type keeps that type and config verbatim."
      ),
  })
);

export type AttachmentPanelInput = z.infer<typeof attachmentPanelInputSchema>;
