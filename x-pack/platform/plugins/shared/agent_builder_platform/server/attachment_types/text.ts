/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TextAttachmentData } from '@kbn/agent-builder-common/attachments';
import { AttachmentType, textAttachmentDataSchema } from '@kbn/agent-builder-common/attachments';
import type { AttachmentTypeDefinition } from '@kbn/agent-builder-server/attachments';

/**
 * Creates the definition for the `text` attachment type.
 */
export const createTextAttachmentType = (): AttachmentTypeDefinition<
  AttachmentType.text,
  TextAttachmentData
> => {
  return {
    id: AttachmentType.text,
    validate: (input) => {
      const parseResult = textAttachmentDataSchema.safeParse(input);
      if (parseResult.success) {
        return { valid: true, data: parseResult.data };
      } else {
        return { valid: false, error: parseResult.error.message };
      }
    },
    format: (attachment) => {
      return {
        getRepresentation: () => {
          return { type: 'text', value: attachment.data.content };
        },
      };
    },
    toSurfaceComposition: ({ data: { content } }) => {
      // Shown as written, like the UI's code block. The fence is longer than any backtick run in
      // the content, so the content can't close it.
      const longestBacktickRun = Math.max(
        0,
        ...(content.match(/`+/g) ?? []).map(({ length }) => length)
      );
      const fence = '`'.repeat(Math.max(3, longestBacktickRun + 1));

      return {
        type: 'view',
        body: [{ type: 'markdown', text: `${fence}\n${content}\n${fence}` }],
      };
    },
    getAgentDescription: () => {
      return `A text attachment contains plain text content.
      Rendering it inline displays the text content as a plain text block in the conversation UI.
      Set "name" to a file name with the right extension (md, csv, tsv, html, json, yaml, xml, sql, log or txt, for example "report.md") when the text is a document the user may want to save. The user can download the content under that name; any other extension gets ".txt" added, and without a name the download is "attachment.txt".`;
    },
    getTools: () => [],
  };
};
