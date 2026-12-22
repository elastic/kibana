/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { css } from '@emotion/react';
import { useEuiTheme, type EuiThemeComputed } from '@elastic/eui';
import type { HttpStart } from '@kbn/core/public';
import type { ImageAttachmentData, UnknownAttachment } from '@kbn/agent-builder-common/attachments';
import type { AttachmentUIDefinition } from '@kbn/agent-builder-browser/attachments';
import { getChatFilePath } from '@kbn/agent-builder-plugin/public';

type ImageAttachment = UnknownAttachment & { data: ImageAttachmentData };

const MAX_INLINE_IMAGE_HEIGHT = 400;

const getImageSrc = (
  attachment: ImageAttachment,
  http: HttpStart,
  conversationId: string | undefined
): string | undefined => {
  const { file_id: fileId } = attachment.data;
  if (!fileId) return undefined;
  return http.basePath.prepend(getChatFilePath({ fileId, conversationId }));
};

const imageInlineStyles = (euiTheme: EuiThemeComputed) => css`
  max-width: 100%;
  max-height: ${MAX_INLINE_IMAGE_HEIGHT}px;
  border-radius: ${euiTheme.border.radius.small};
  display: block;
`;

const ImageInlineContent: React.FC<{
  attachment: ImageAttachment;
  http: HttpStart;
  conversationId: string | undefined;
}> = ({ attachment, http, conversationId }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <img
      src={getImageSrc(attachment, http, conversationId)}
      alt={attachment.data.name ?? 'image'}
      css={imageInlineStyles(euiTheme)}
    />
  );
};

export const createImageAttachmentDefinition = ({
  http,
}: {
  http: HttpStart;
}): AttachmentUIDefinition<ImageAttachment> => ({
  getLabel: (attachment) =>
    attachment.data.name ??
    i18n.translate('xpack.agentBuilderPlatform.attachments.image.label', {
      defaultMessage: 'Image',
    }),
  getIcon: () => 'image',
  getThumbnail: (attachment, context) => getImageSrc(attachment, http, context?.conversationId),
  renderInlineContent: ({ attachment, conversationId }) => (
    <ImageInlineContent attachment={attachment} http={http} conversationId={conversationId} />
  ),
});
