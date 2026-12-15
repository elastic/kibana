/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { EuiLoadingSpinner, EuiText, EuiToolTip, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { AttachmentTile } from './attachment_tile';
import { getExtension } from './file_type';

const getUploadingLabel = (name: string): string =>
  i18n.translate('xpack.agentBuilder.uploadingImagePill.uploadingLabel', {
    defaultMessage: 'Uploading {name}',
    values: { name },
  });

export interface UploadingImagePillProps {
  /** The image name, shown in the tooltip and read by screen readers. */
  name: string;
  /** Cancels the upload and drops the image. */
  onRemove?: () => void;
  isHighlighted?: boolean;
}

/** A tile for an image that is still uploading: a spinner and the image type. */
export const UploadingImagePill: React.FC<UploadingImagePillProps> = ({
  name,
  onRemove,
  isHighlighted = false,
}) => {
  const { euiTheme } = useEuiTheme();
  const label = getUploadingLabel(name);
  const typeLabel = getExtension(name)?.toUpperCase();

  return (
    <EuiToolTip content={label} disableScreenReaderOutput>
      <AttachmentTile
        attachmentId={name}
        data-test-subj={`agentBuilderUploadingPill-${name}`}
        onRemoveAttachment={onRemove}
        isHighlighted={isHighlighted}
        hideContentOnHover
      >
        <div
          role="status"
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
          <EuiLoadingSpinner size="m" />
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
