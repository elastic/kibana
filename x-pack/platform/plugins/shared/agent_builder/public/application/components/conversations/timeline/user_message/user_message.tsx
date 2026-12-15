/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiPanel,
  EuiScreenReaderOnly,
  useEuiTheme,
  euiTextBreakWord,
  EuiText,
  EuiFlexGroup,
  EuiFlexItem,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import type { ConversationRoundAuthor, ConversationRoundOrigin } from '@kbn/agent-builder-common';
import type {
  Attachment,
  AttachmentVersionRef,
  VersionedAttachment,
} from '@kbn/agent-builder-common/attachments';
import { ATTACHMENT_REF_ACTOR } from '@kbn/agent-builder-common/attachments';
import { useUserMessageAuthor } from '../../../../hooks/use_user_message_author';
import { ResponseActions } from '../response/response_actions';
import { AttachmentReferences } from '../attachments/attachment_references';
import { UserMessageText } from './user_message_text';
import { UserMessageAvatar } from './user_message_avatar';
import { AuthorHeader, MessageTime } from '../author_header';
import { UserMessageAttachmentTiles } from './user_message_attachment_tiles';
import { isTileAttachment, useUserMessageFiles } from './use_user_message_files';
import { useHoverOrFocus } from '../use_hover_or_focus';
import { useIsMultiUserView } from '../conversation_view_context';
import { useUserMessageThumbnails } from './use_user_message_thumbnails';
import { withLinkedAttachmentRefs } from './with_linked_attachment_refs';

const labels = {
  userMessage: i18n.translate('xpack.agentBuilder.userMessage.userInput', {
    defaultMessage: 'User input',
  }),
};

interface UserMessageProps {
  input: string;
  author?: ConversationRoundAuthor;
  isPendingCurrentRound: boolean;
  origin?: ConversationRoundOrigin;
  startedAt: string;
  attachmentRefs?: AttachmentVersionRef[];
  conversationAttachments?: VersionedAttachment[];
  fallbackAttachments?: Attachment[];
}
/** A person's bubble is as wide as its text, up to this share of the conversation column. */
const BUBBLE_MAX_WIDTH = '80%';

const USER_ACTOR_FILTER = [ATTACHMENT_REF_ACTOR.user];

export const UserMessage = ({
  input,
  author,
  isPendingCurrentRound,
  origin,
  startedAt,
  attachmentRefs: eventAttachmentRefs,
  conversationAttachments,
  fallbackAttachments,
}: UserMessageProps) => {
  const { euiTheme } = useEuiTheme();
  const { isActive, handlers } = useHoverOrFocus();
  const [hoveredAttachmentName, setHoveredAttachmentName] = useState<string | null>(null);
  const {
    profile: authorProfile,
    name: authorName,
    isCurrentUser,
  } = useUserMessageAuthor({ author, origin, isPendingCurrentRound });
  const attachmentRefs = useMemo(
    () =>
      withLinkedAttachmentRefs({
        text: input,
        attachmentRefs: eventAttachmentRefs,
        conversationAttachments,
      }),
    [input, eventAttachmentRefs, conversationAttachments]
  );
  const thumbnails = useUserMessageThumbnails({
    attachmentRefs,
    conversationAttachments,
    fallbackAttachments,
    actorFilter: USER_ACTOR_FILTER,
  });
  const files = useUserMessageFiles({
    attachmentRefs,
    conversationAttachments,
    fallbackAttachments,
    actorFilter: USER_ACTOR_FILTER,
  });

  const isMultiUser = useIsMultiUserView();
  const showHeader = isMultiUser || Boolean(origin);

  const hasText = input.trim().length > 0;
  const hasBubble = hasText || thumbnails.length > 0 || files.length > 0;

  const inputContainerStyles = css`
    background: ${euiTheme.colors.backgroundBasePlain};
    border: ${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBaseSubdued};
    border-radius: ${euiTheme.size.m};
    padding: ${euiTheme.size.m};
    text-align: start;
    ${euiTextBreakWord()}
    white-space: pre-wrap;
  `;

  const side = isCurrentUser ? 'end' : 'start';
  const rowDirection = isCurrentUser ? 'row-reverse' : 'row';
  const avatarColumnWidth = euiTheme.size.l;
  const textInset = `calc(${avatarColumnWidth} + ${euiTheme.size.m})`;

  const layoutStyles = css`
    display: flex;
    flex-direction: column;
    align-items: flex-${side};
    row-gap: ${euiTheme.size.xxs};
    inline-size: 100%;
  `;

  const headerStyles = css`
    display: flex;
    flex-direction: ${rowDirection};
    align-items: center;
    column-gap: ${euiTheme.size.m};
  `;

  const bubbleStyles = css`
    min-inline-size: 0;
    max-inline-size: ${BUBBLE_MAX_WIDTH};
    margin-inline-${side}: ${avatarColumnWidth};
  `;

  const footerStyles = css`
    display: flex;
    flex-direction: ${rowDirection};
    align-items: center;
    column-gap: calc(${euiTheme.size.base} - ${euiTheme.size.xs});
    min-block-size: ${euiTheme.size.l};
    padding-inline-${side}: calc(
      ${textInset} + ${euiTheme.border.width.thin} - ${euiTheme.size.xs}
    );
    opacity: ${isActive ? 1 : 0};
    transition: opacity 0.2s ease;
    @media (hover: none) {
      opacity: 1;
    }
  `;

  return (
    <div css={layoutStyles} {...handlers} data-test-subj="agentBuilderUserMessageLayout">
      {showHeader && (
        <div css={headerStyles}>
          {isMultiUser && (
            <div data-test-subj="agentBuilderUserMessageAvatar">
              <UserMessageAvatar profile={authorProfile} name={authorName} />
            </div>
          )}
          <AuthorHeader
            name={isMultiUser ? authorName : undefined}
            origin={origin}
            isActive={isActive}
          />
        </div>
      )}
      {!isMultiUser && authorName && (
        <EuiScreenReaderOnly>
          <span>{authorName}</span>
        </EuiScreenReaderOnly>
      )}
      {hasBubble && (
        <div css={bubbleStyles} data-test-subj="agentBuilderUserMessageContent">
          <EuiPanel
            css={inputContainerStyles}
            paddingSize="none"
            hasShadow={false}
            hasBorder={false}
            aria-label={labels.userMessage}
          >
            <EuiFlexGroup direction="column" gutterSize="none">
              <UserMessageAttachmentTiles
                thumbnails={thumbnails}
                files={files}
                hoveredAttachmentName={hoveredAttachmentName}
              />
              <EuiFlexItem grow={false}>
                <EuiText size="s">
                  <UserMessageText text={input} onHoverAttachment={setHoveredAttachmentName} />
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiPanel>
        </div>
      )}
      <AttachmentReferences
        attachmentRefs={attachmentRefs}
        conversationAttachments={conversationAttachments}
        fallbackAttachments={fallbackAttachments}
        actorFilter={USER_ACTOR_FILTER}
        justifyContent={isCurrentUser ? 'flexEnd' : 'flexStart'}
        isExcluded={isTileAttachment}
      />
      {/* The footer row keeps its height while hidden, so nothing shifts on hover. */}
      <div css={footerStyles} data-test-subj="agentBuilderUserMessageFooter">
        {hasText && <ResponseActions content={input} isVisible copyTarget="prompt" />}
        <MessageTime startedAt={startedAt} />
      </div>
    </div>
  );
};
