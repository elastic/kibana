/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { EuiLoadingSpinner } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { AttachmentTile } from './attachment_tile';

const getViewAriaLabel = (label: string): string =>
  i18n.translate('xpack.agentBuilder.thumbnailAttachmentPill.viewAriaLabel', {
    defaultMessage: 'View image {label}',
    values: { label },
  });

const getUploadingLabel = (label: string): string =>
  i18n.translate('xpack.agentBuilder.thumbnailAttachmentPill.uploadingLabel', {
    defaultMessage: 'Uploading {label}',
    values: { label },
  });

export interface ThumbnailAttachmentPillProps {
  /** Attachment id — used for the data-test-subj selector. */
  attachmentId: string;
  /** Resolved thumbnail URL or data-URL. */
  thumbnailUrl: string;
  /** Human-readable label used as the img alt text. */
  label: string;
  onRemoveAttachment?: () => void;
  onClick?: () => void;
  isHighlighted?: boolean;
  /** The image is still uploading: it is dimmed, with a spinner over it, and cannot be opened. */
  isLoading?: boolean;
}

export const ThumbnailAttachmentPill: React.FC<ThumbnailAttachmentPillProps> = ({
  attachmentId,
  thumbnailUrl,
  label,
  onRemoveAttachment,
  onClick,
  isHighlighted = false,
  isLoading = false,
}) => (
  <AttachmentTile
    attachmentId={attachmentId}
    onRemoveAttachment={onRemoveAttachment}
    onClick={isLoading ? undefined : onClick}
    clickAriaLabel={getViewAriaLabel(label)}
    isHighlighted={isHighlighted}
  >
    <img
      src={thumbnailUrl}
      alt={label}
      css={css`
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
        opacity: ${isLoading ? 0.4 : 1};
      `}
    />
    {isLoading && (
      <div
        role="status"
        aria-label={getUploadingLabel(label)}
        css={css`
          position: absolute;
          inset: 0;
          display: flex;
          align-items: center;
          justify-content: center;
        `}
      >
        <EuiLoadingSpinner size="m" />
      </div>
    )}
  </AttachmentTile>
);
