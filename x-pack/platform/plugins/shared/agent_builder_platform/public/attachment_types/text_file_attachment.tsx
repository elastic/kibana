/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type {
  TextFileAttachmentData,
  UnknownAttachment,
} from '@kbn/agent-builder-common/attachments';
import type { AttachmentUIDefinition } from '@kbn/agent-builder-browser/attachments';

type TextFileAttachment = UnknownAttachment & { data: TextFileAttachmentData };

/**
 * UI definition for text file attachments: a document icon and the file name.
 * No `getThumbnail` and no preview action — the pill never renders a thumbnail and the
 * content is only readable server-side by tools.
 */
export const textFileAttachmentDefinition: AttachmentUIDefinition<TextFileAttachment> = {
  getLabel: (attachment) =>
    attachment.data.name ??
    i18n.translate('xpack.agentBuilderPlatform.attachments.textFile.label', {
      defaultMessage: 'File',
    }),
  getIcon: () => 'document',
};
