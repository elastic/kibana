/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AttachmentTypeDefinition } from '@kbn/agent-builder-server/attachments';
import { z, lazySchema } from '@kbn/zod/v4';
import {
  NIGHTSHIFT_PAGE_CONTEXT_ATTACHMENT_TYPE,
  type NightshiftPageContextData,
} from '../../common/page_context_attachment';

const pageContextSchema = lazySchema(() =>
  z.object({
    nightshiftUrl: z
      .string()
      .max(2048)
      .refine((value) => URL.canParse(value) && /^https?:$/.test(new URL(value).protocol)),
  })
);

export const formatPageContext = ({ nightshiftUrl }: NightshiftPageContextData): string =>
  [
    'The user started this conversation on a Nightshift page.',
    'This guidance applies only if you have no Nightshift sandbox tools, such as nightshift_sandbox_bash. If you have them, ignore the rest of this text and answer with your tools.',
    'Without sandbox tools you cannot read data from Nightshift sources and connectors, such as External Elasticsearch. Tools that list sources or search knowledge indicators do not read that data.',
    'Never conclude that there is no data because your searches return nothing.',
    'Start your reply by saying that you cannot read Nightshift sources, then give the link.',
    `Tell the user to start an investigation in Nightshift. Link to ${nightshiftUrl}: it opens the Nightshift page with the Investigate dialog open, where the user types the question.`,
    'Questions about other Kibana data are unaffected.',
  ].join('\n');

export const pageContextAttachmentType: AttachmentTypeDefinition = {
  id: NIGHTSHIFT_PAGE_CONTEXT_ATTACHMENT_TYPE,
  isReadonly: true,
  validate: (input) => {
    const result = pageContextSchema.safeParse(input);
    return result.success
      ? { valid: true, data: result.data }
      : { valid: false, error: result.error.message };
  },
  format: (attachment) => ({
    getRepresentation: () => ({
      type: 'text',
      value: formatPageContext(pageContextSchema.parse(attachment.data)),
    }),
  }),
  getAgentDescription: () =>
    'Page context for Nightshift pages. Follow its instructions for questions about Nightshift data.',
};
