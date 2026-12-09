/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiLink,
  EuiPanel,
  EuiScreenReaderOnly,
  EuiSkeletonText,
  EuiText,
  EuiTextBlockTruncate,
  EuiToolTip,
  type UseEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import type {
  Thread,
  ThreadCreatedEvent as ThreadCreatedEventData,
} from '@kbn/agent-builder-common';
import moment from 'moment';
import { AB_PANEL_RADIUS } from '../../../../../common.styles';
import { useAgentId, useIsSharedConversation } from '../../../../hooks/use_conversation';
import {
  type ConversationLink,
  useConversationLink,
} from '../../../../hooks/use_conversation_link';
import { useUserMessageAuthor } from '../../../../hooks/use_user_message_author';
import { AuthorHeader } from '../author_header';
import { THREAD_ICON } from '../../threads/constants';
import { eventActorToRoundAuthor } from '../round_author';
import { UserMessageAvatar } from '../user_message/user_message_avatar';

const labels = {
  newThread: i18n.translate('xpack.agentBuilder.timeline.threadCreated.newThread', {
    defaultMessage: 'New thread',
  }),
  empty: i18n.translate('xpack.agentBuilder.timeline.threadCreated.empty', {
    defaultMessage: 'Empty',
  }),
  openEmptyThreadAriaLabel: i18n.translate(
    'xpack.agentBuilder.timeline.threadCreated.openEmptyThreadAriaLabel',
    {
      defaultMessage: 'Open empty thread',
    }
  ),
  participants: (count: number) =>
    i18n.translate('xpack.agentBuilder.timeline.threadCreated.participants', {
      defaultMessage: '{count, plural, one {# participant} other {# participants}}',
      values: { count },
    }),
};

const ThreadLastUpdate = ({ updatedAt }: { updatedAt: string }) => {
  const updated = moment(updatedAt).locale(i18n.getLocale());
  const displayTime = updated.isSame(moment(), 'day')
    ? updated.format('LT')
    : updated.format('lll');

  return (
    <EuiToolTip content={updated.format('LLL')}>
      <span tabIndex={0}>{displayTime}</span>
    </EuiToolTip>
  );
};

const singleLineTruncateStyles = css`
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const headerTitleRowStyles = css`
  display: flex;
  align-items: baseline;
  min-inline-size: 0;
`;

const titleFallbackStyles = ({ euiTheme }: UseEuiTheme) => css`
  ${singleLineTruncateStyles};
  color: ${euiTheme.colors.textParagraph};
`;

const titleLinkStyles = css`
  ${singleLineTruncateStyles};
  display: block;
`;

const headerTitleWithSecondaryStyles = ({ euiTheme }: UseEuiTheme) => css`
  ${headerTitleRowStyles};
  white-space: pre;
  color: ${euiTheme.colors.textSubdued};
`;

const headerPrefixStyles = css`
  flex-shrink: 0;
`;

const flexMinInlineSizeStyles = css`
  min-inline-size: 0;
`;

const panelStyles = css`
  border-radius: ${AB_PANEL_RADIUS}px;
`;

interface ThreadTitleLinkProps {
  text: string;
  link?: ConversationLink;
  ariaLabel?: string;
}

const ThreadTitleLink = ({ text, link, ariaLabel }: ThreadTitleLinkProps) => {
  if (!link) {
    return <strong css={titleFallbackStyles}>{text}</strong>;
  }

  return (
    <EuiLink
      href={link.href}
      onClick={link.onClick}
      aria-label={ariaLabel}
      css={titleLinkStyles}
      data-test-subj="agentBuilderThreadCreatedLink"
    >
      <strong>{text}</strong>
    </EuiLink>
  );
};

interface ThreadHeaderTitleProps {
  summary?: Thread;
  link?: ConversationLink;
}

const ThreadHeaderTitle = ({ summary, link }: ThreadHeaderTitleProps) => {
  const trimmedTitle = summary?.title.trim();
  const isEmpty = !trimmedTitle && summary?.message_count === 0;
  const secondaryLabel = trimmedTitle || (isEmpty ? labels.empty : undefined);

  if (!secondaryLabel) {
    return (
      <div css={headerTitleRowStyles}>
        <ThreadTitleLink text={labels.newThread} link={link} />
      </div>
    );
  }

  return (
    <div css={headerTitleWithSecondaryStyles}>
      <FormattedMessage
        id="xpack.agentBuilder.timeline.threadCreated.headerTitle"
        defaultMessage="{prefix} · {title}"
        values={{
          prefix: <span css={headerPrefixStyles}>{labels.newThread}</span>,
          title: (
            <ThreadTitleLink
              text={secondaryLabel}
              link={link}
              ariaLabel={isEmpty ? labels.openEmptyThreadAriaLabel : undefined}
            />
          ),
        }}
      />
    </div>
  );
};

interface ThreadFooterProps {
  summary: Thread;
  showParticipants: boolean;
}

const ThreadFooter = ({ summary, showParticipants }: ThreadFooterProps) => {
  const participantCount = summary.participant_count;
  const messageCount = summary.message_count ?? 0;

  return (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
      {showParticipants && participantCount !== undefined && (
        <EuiFlexItem grow={false}>
          <EuiBadge
            color="hollow"
            iconType="users"
            aria-hidden={true}
            data-test-subj="agentBuilderThreadCreatedParticipants"
          >
            {String(participantCount)}
          </EuiBadge>
          <EuiScreenReaderOnly>
            <span>{labels.participants(participantCount)}</span>
          </EuiScreenReaderOnly>
        </EuiFlexItem>
      )}
      <EuiFlexItem grow={false}>
        <EuiText size="xs" color="subdued">
          <FormattedMessage
            id="xpack.agentBuilder.timeline.threadCreated.activity"
            defaultMessage="{messages} · Last update {time}"
            values={{
              messages: (
                <strong data-test-subj="agentBuilderThreadCreatedMessageCount">
                  <FormattedMessage
                    id="xpack.agentBuilder.timeline.threadCreated.messageCount"
                    defaultMessage="{count, plural, one {# message} other {# messages}}"
                    values={{ count: messageCount }}
                  />
                </strong>
              ),
              time: <ThreadLastUpdate updatedAt={summary.updated_at} />,
            }}
          />
        </EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

export interface ThreadCreatedEventProps {
  event: ThreadCreatedEventData;
  summary?: Thread;
  isSummaryLoading?: boolean;
}

const ThreadCreatedEventComponent = ({
  event,
  summary,
  isSummaryLoading = false,
}: ThreadCreatedEventProps) => {
  const {
    actor,
    data: { conversation_id: threadId },
  } = event;
  const { profile, name } = useUserMessageAuthor({
    author: eventActorToRoundAuthor(actor),
    origin: actor.origin,
    isPendingCurrentRound: false,
  });
  const agentId = useAgentId();
  const isSharedConversation = useIsSharedConversation();
  const link = useConversationLink({ agentId, conversationId: threadId });

  const preview = summary?.user_message?.data.message.trim();
  const showBody = (isSummaryLoading && !summary) || Boolean(summary);
  const showParticipants = isSharedConversation || (summary?.participant_count ?? 0) > 1;

  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="flexStart"
      responsive={false}
      data-test-subj="agentBuilderThreadCreatedEvent"
    >
      <EuiFlexItem grow={false}>
        <UserMessageAvatar profile={profile} name={name} />
      </EuiFlexItem>
      <EuiFlexItem grow={true} css={flexMinInlineSizeStyles}>
        <EuiFlexGroup direction="column" gutterSize="xs">
          <EuiFlexItem grow={false}>
            <AuthorHeader name={name} origin={actor.origin} startedAt={event.created_at} />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiPanel
              hasShadow={false}
              hasBorder={true}
              color="plain"
              paddingSize="m"
              css={panelStyles}
            >
              <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
                <EuiFlexItem grow={false} css={flexMinInlineSizeStyles}>
                  <EuiText size="s">
                    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                      <EuiFlexItem grow={false}>
                        <EuiIcon type={THREAD_ICON} aria-hidden={true} />
                      </EuiFlexItem>
                      <EuiFlexItem grow={true} css={flexMinInlineSizeStyles}>
                        <ThreadHeaderTitle summary={summary} link={link} />
                      </EuiFlexItem>
                    </EuiFlexGroup>
                  </EuiText>
                </EuiFlexItem>
                {showBody && (
                  <>
                    <EuiFlexItem grow={false}>
                      <EuiHorizontalRule margin="none" />
                    </EuiFlexItem>
                    {preview && (
                      <EuiFlexItem grow={false}>
                        <EuiText size="s" color="subdued">
                          <EuiTextBlockTruncate
                            lines={2}
                            data-test-subj="agentBuilderThreadCreatedPreview"
                          >
                            {preview}
                          </EuiTextBlockTruncate>
                        </EuiText>
                      </EuiFlexItem>
                    )}
                    <EuiFlexItem grow={false}>
                      <EuiSkeletonText lines={1} size="xs" isLoading={isSummaryLoading && !summary}>
                        {summary && (
                          <ThreadFooter summary={summary} showParticipants={showParticipants} />
                        )}
                      </EuiSkeletonText>
                    </EuiFlexItem>
                  </>
                )}
              </EuiFlexGroup>
            </EuiPanel>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

export const ThreadCreatedEvent = React.memo(ThreadCreatedEventComponent);
ThreadCreatedEvent.displayName = 'ThreadCreatedEvent';
