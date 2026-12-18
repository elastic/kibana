/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { EuiIcon, EuiLoadingSpinner, EuiText, EuiToolTip, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { AttachmentTile } from './attachment_tile';
import { getFileAttachmentKind, getFileTypeLabel, resolveFileMimeType } from './file_type';

const labels = {
  // A PDF is only uploaded before Send; the server reads it on Send.
  uploading: (name: string) =>
    i18n.translate('xpack.agentBuilder.fileAttachmentPill.uploadingFileLabel', {
      defaultMessage: 'Uploading {name}',
      values: { name },
    }),
  reading: (name: string) =>
    i18n.translate('xpack.agentBuilder.fileAttachmentPill.readingFileLabel', {
      defaultMessage: 'Reading {name}',
      values: { name },
    }),
};

export interface FileAttachmentPillProps {
  attachmentId: string;
  /** The file name, shown in the tooltip. */
  name: string;
  /** The stored mime type. Taken from the file name when the file has no data yet. */
  mimeType?: string;
  isLoading?: boolean;
  onRemoveAttachment?: () => void;
  isHighlighted?: boolean;
}

/** A tile for a file, the size of an image tile: the document icon and the file type. */
export const FileAttachmentPill: React.FC<FileAttachmentPillProps> = ({
  attachmentId,
  name,
  mimeType,
  isLoading = false,
  onRemoveAttachment,
  isHighlighted = false,
}) => {
  const { euiTheme } = useEuiTheme();
  const resolvedMimeType = resolveFileMimeType({ name, mimeType });
  const typeLabel = resolvedMimeType ? getFileTypeLabel(resolvedMimeType) : undefined;
  const isUpload =
    resolvedMimeType !== undefined && getFileAttachmentKind(resolvedMimeType) === 'binary';
  const loadingLabel = isUpload ? labels.uploading(name) : labels.reading(name);
  const label = isLoading ? loadingLabel : name;

  return (
    <EuiToolTip content={label} disableScreenReaderOutput>
      <AttachmentTile
        attachmentId={attachmentId}
        data-test-subj={
          isLoading
            ? `agentBuilderLoadingFilePill-${attachmentId}`
            : `agentBuilderAttachmentPill-${attachmentId}`
        }
        onRemoveAttachment={onRemoveAttachment}
        isHighlighted={isHighlighted}
        hideContentOnHover
      >
        <div
          role={isLoading ? 'status' : 'img'}
          aria-label={label}
          css={css`
            display: flex;
            align-items: center;
            justify-content: center;
            gap: ${euiTheme.size.xs};
            width: 100%;
            height: 100%;
          `}
        >
          {isLoading ? (
            <EuiLoadingSpinner size="m" />
          ) : (
            <EuiIcon type="document" size="m" color="primary" aria-hidden={true} />
          )}
          {typeLabel && (
            <EuiText size="xs" aria-hidden={true}>
              <strong>{typeLabel}</strong>
            </EuiText>
          )}
        </div>
      </AttachmentTile>
    </EuiToolTip>
  );
};
