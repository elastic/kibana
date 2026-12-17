/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AttachmentTypeDefinition } from '@kbn/agent-builder-server/attachments';
import {
  CUSTOM_CONTENT_CONTEXT_ATTACHMENT_TYPE,
  customContentContextAttachmentDataSchema,
  type CustomContentContextAttachmentData,
} from '../../common/panel_context_attachment';
import { readContextQueries } from '../../common/panel_context_queries';

const formatPanelContext = (data: CustomContentContextAttachmentData): string => {
  const parts = [`Custom content panel (embeddable_id: ${data.embeddable_id}):`];

  const [esqlQuery, ...additionalQueries] = readContextQueries(data);
  if (esqlQuery) {
    parts.push(`\nES|QL Query:\n\`\`\`esql\n${esqlQuery}\n\`\`\``);
  }
  additionalQueries.forEach((query, index) => {
    parts.push(
      `\nAdditional ES|QL query, read by the template as queries[${
        index + 1
      }]:\n\`\`\`esql\n${query}\n\`\`\``
    );
  });

  const templateDisplay = data.panel_template
    ? `\`\`\`html\n${data.panel_template}\n\`\`\``
    : '(empty — no template generated yet)';
  parts.push(`\nHTML Template:\n${templateDisplay}`);

  return parts.join('');
};

export const createCustomContentContextAttachmentType = (): AttachmentTypeDefinition<
  typeof CUSTOM_CONTENT_CONTEXT_ATTACHMENT_TYPE,
  CustomContentContextAttachmentData
> => ({
  id: CUSTOM_CONTENT_CONTEXT_ATTACHMENT_TYPE,
  isReadonly: true,
  validate: (input) => {
    const result = customContentContextAttachmentDataSchema.safeParse(input);
    if (result.success) {
      return { valid: true, data: result.data };
    }
    return { valid: false, error: result.error.message };
  },
  format: (attachment) => ({
    getRepresentation: () => ({
      type: 'text',
      value: formatPanelContext(attachment.data),
    }),
  }),
  getAgentDescription: () =>
    'A read-only snapshot of a custom content panel from an earlier conversation: its HTML template and optional ES|QL query. A panel can hold further ES|QL queries, which its template reads as queries[1], queries[2], ...; they are listed after the main query. Each panel shows its embeddable_id in its context header. The snapshot cannot be updated: a custom content panel is changed through the dashboard that holds it.',
});
