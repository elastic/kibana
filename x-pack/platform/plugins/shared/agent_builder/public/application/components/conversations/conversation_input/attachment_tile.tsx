/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { EuiButtonIcon, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import { getEbtProps } from '@kbn/ebt-click';
import { ATTACHMENT_PILL_WIDTH, ATTACHMENT_PILL_HEIGHT } from './attachment_upload_styles';

const removeAriaLabel = i18n.translate('xpack.agentBuilder.attachmentTile.removeAriaLabel', {
  defaultMessage: 'Remove attachment',
});

export interface AttachmentTileProps {
  /** Attachment id, used for the default data-test-subj selector. */
  attachmentId: string;
  'data-test-subj'?: string;
  /** What the tile shows: an image, or an icon with a label. */
  children: React.ReactNode;
  onRemoveAttachment?: () => void;
  isHighlighted?: boolean;
  /** Hides the content while a removable tile is hovered, so only the remove button shows. */
  hideContentOnHover?: boolean;
  /** Makes the content a button. Needs `clickAriaLabel`. */
  onClick?: () => void;
  clickAriaLabel?: string;
}

/** The fixed-size frame shared by the image and the document attachment tiles. */
export const AttachmentTile: React.FC<AttachmentTileProps> = ({
  attachmentId,
  'data-test-subj': dataTestSubj,
  children,
  onRemoveAttachment,
  isHighlighted = false,
  hideContentOnHover = false,
  onClick,
  clickAriaLabel,
}) => {
  const { euiTheme } = useEuiTheme();
  const [isHovered, setIsHovered] = useState(false);
  const canRemoveAttachment = Boolean(onRemoveAttachment);
  const isInteractive = canRemoveAttachment || Boolean(onClick);

  return (
    <div
      css={css`
        position: relative;
        width: ${ATTACHMENT_PILL_WIDTH}px;
        height: ${ATTACHMENT_PILL_HEIGHT}px;
        aspect-ratio: ${ATTACHMENT_PILL_WIDTH} / ${ATTACHMENT_PILL_HEIGHT};
        border-radius: ${euiTheme.size.s};
        background-color: ${euiTheme.colors.backgroundBaseSubdued};
        box-shadow: 0 0 0 ${euiTheme.border.width.thin}
          ${
            isHighlighted
              ? euiTheme.colors.borderStrongPrimary
              : isInteractive && isHovered
                ? euiTheme.colors.borderBasePrimary
                : euiTheme.colors.borderBaseSubdued
          };
        overflow: hidden;
        flex-shrink: 0;

        .agentBuilderAttachmentTileRemoveButton {
          opacity: 0;
        }
        &:hover .agentBuilderAttachmentTileRemoveButton,
        &:focus-within .agentBuilderAttachmentTileRemoveButton {
          opacity: 1;
        }
        ${
          hideContentOnHover &&
          canRemoveAttachment &&
          css`
            &:hover .agentBuilderAttachmentTileContent,
            &:focus-within .agentBuilderAttachmentTileContent {
              opacity: 0;
            }
          `
        }
      `}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      data-test-subj={dataTestSubj ?? `agentBuilderAttachmentPill-${attachmentId}`}
    >
      <div
        className="agentBuilderAttachmentTileContent"
        css={css`
          width: 100%;
          height: 100%;
        `}
      >
        {onClick ? (
          <button
            type="button"
            aria-label={clickAriaLabel}
            onClick={onClick}
            data-test-subj={`agentBuilderAttachmentPillView-${attachmentId}`}
            css={css`
              display: block;
              width: 100%;
              height: 100%;
              &:focus-visible {
                outline-offset: -${euiTheme.focus.width};
              }
            `}
          >
            {children}
          </button>
        ) : (
          children
        )}
      </div>
      <div
        css={css`
          position: absolute;
          inset: 0;
          background-color: ${euiTheme.colors.backgroundLightPrimary};
          opacity: ${canRemoveAttachment && isHovered ? 0.75 : 0};
          pointer-events: none;
        `}
      />
      {canRemoveAttachment && (
        <EuiButtonIcon
          iconType="cross"
          size="s"
          className="agentBuilderAttachmentTileRemoveButton"
          css={css`
            position: absolute;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            width: ${euiTheme.size.l};
            height: ${euiTheme.size.l};
            border-radius: ${euiTheme.border.radius.small};
            color: ${euiTheme.colors.textPrimary};
            &:focus {
              opacity: 1;
            }
            &::before {
              display: none;
            }
          `}
          aria-label={removeAriaLabel}
          onClick={onRemoveAttachment}
          {...getEbtProps({
            element: AGENT_BUILDER_UI_EBT.element.pageContent,
            action: AGENT_BUILDER_UI_EBT.action.conversation.REMOVE_ATTACHMENT,
            detail: 'conversation',
          })}
        />
      )}
    </div>
  );
};
