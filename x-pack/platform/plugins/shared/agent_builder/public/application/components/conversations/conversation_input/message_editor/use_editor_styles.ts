/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { euiTextTruncate, useEuiFontSize, useEuiTheme } from '@elastic/eui';
import {
  ATTACHMENT_PLACEHOLDER_ATTRIBUTE,
  ATTACHMENT_PLACEHOLDER_LABEL_CLASS_NAME,
  ATTACHMENT_PLACEHOLDER_ICON_ATTRIBUTE,
  ATTACHMENT_PLACEHOLDER_REMOVE_ATTRIBUTE,
} from './attachment_placeholder';
import {
  attachmentUploadProgressFillStyles,
  attachmentUploadProgressTrackColorStyles,
} from '../attachment_upload_styles';

/** Returns CSS for the attachment placeholder chip inside the contenteditable editor. */
export const useAttachmentPlaceholderStyles = () => {
  const { euiTheme } = useEuiTheme();
  const labelFontStyles = useEuiFontSize('s');
  return css`
    [${ATTACHMENT_PLACEHOLDER_ATTRIBUTE}] {
      display: inline-flex;
      align-items: center;
      gap: ${euiTheme.size.xs};
      color: ${euiTheme.colors.textPrimary};
      background-color: ${euiTheme.colors.backgroundBasePrimary};
      border-radius: ${euiTheme.size.xs};
      margin: 0 ${euiTheme.size.xs};
      max-width: 24ch;
      padding: 0 ${euiTheme.size.s} 0 ${euiTheme.size.xs};
      cursor: default;
      user-select: all;
      vertical-align: baseline;
      white-space: nowrap;
      position: relative;
      overflow: hidden;
      height: 20px;
    }
    [${ATTACHMENT_PLACEHOLDER_ATTRIBUTE}]:hover {
      background-color: ${euiTheme.colors.backgroundLightPrimary};
    }
    [${ATTACHMENT_PLACEHOLDER_ATTRIBUTE}] > [${ATTACHMENT_PLACEHOLDER_ICON_ATTRIBUTE}] {
      display: inline-flex;
      flex-shrink: 0;
      align-self: center;
      width: ${euiTheme.size.m};
      height: ${euiTheme.size.m};
    }
    [${ATTACHMENT_PLACEHOLDER_ATTRIBUTE}] > [${ATTACHMENT_PLACEHOLDER_REMOVE_ATTRIBUTE}] {
      display: none;
      cursor: pointer;
      flex-shrink: 0;
      align-self: center;
      width: ${euiTheme.size.m};
      height: ${euiTheme.size.m};
    }
    [${ATTACHMENT_PLACEHOLDER_ATTRIBUTE}]:hover > [${ATTACHMENT_PLACEHOLDER_ICON_ATTRIBUTE}] {
      display: none;
    }
    [${ATTACHMENT_PLACEHOLDER_ATTRIBUTE}]:hover > [${ATTACHMENT_PLACEHOLDER_REMOVE_ATTRIBUTE}] {
      display: inline-flex;
    }
    [${ATTACHMENT_PLACEHOLDER_ATTRIBUTE}] > .${ATTACHMENT_PLACEHOLDER_LABEL_CLASS_NAME} {
      min-width: 0;
      ${euiTextTruncate('100%')}
      color: ${euiTheme.colors.textPrimary};
      ${labelFontStyles}
      font-weight: ${euiTheme.font.weight.regular};
    }
    [${ATTACHMENT_PLACEHOLDER_ATTRIBUTE}] > .attachment-placeholder-progress-track {
      display: none;
    }
    [${ATTACHMENT_PLACEHOLDER_ATTRIBUTE}][data-uploading='true'] {
      width: calc(${euiTheme.size.l} * 3);
      background-color: ${euiTheme.colors.backgroundBaseSubdued};
    }
    [${ATTACHMENT_PLACEHOLDER_ATTRIBUTE}][data-uploading='true'] > * {
      visibility: hidden;
    }
    [${ATTACHMENT_PLACEHOLDER_ATTRIBUTE}][data-uploading='true']
      > .attachment-placeholder-progress-track {
      display: block;
      visibility: visible;
      position: absolute;
      top: 50%;
      left: ${euiTheme.size.xs};
      right: ${euiTheme.size.xs};
      height: ${euiTheme.border.width.thick};
      transform: translateY(-50%);
      ${attachmentUploadProgressTrackColorStyles(euiTheme)}
    }
    [${ATTACHMENT_PLACEHOLDER_ATTRIBUTE}][data-uploading='true']
      > .attachment-placeholder-progress-track
      > .attachment-placeholder-progress-fill {
      ${attachmentUploadProgressFillStyles(euiTheme)}
    }
  `;
};
