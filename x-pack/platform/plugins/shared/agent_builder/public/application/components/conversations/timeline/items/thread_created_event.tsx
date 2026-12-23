/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiPanel,
  EuiScreenReaderOnly,
  EuiSkeletonText,
  EuiText,
  EuiTextBlockTruncate,
  EuiToolTip,
  euiCanAnimate,
  euiOutline,
  euiShadow,
  type UseEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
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
import { useReportUiClick } from '../../../../hooks/use_report_ui_click';
import { useUserMessageAuthor } from '../../../../hooks/use_user_message_author';
import { AuthorHeader } from '../author_header';
import { useHoverOrFocus } from '../use_hover_or_focus';
import { THREAD_ICON } from '../../threads/constants';
import { eventActorToRoundAuthor } from '../round_author';
import { UserMessageAvatar } from '../user_message/user_message_avatar';

const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const getRelativeTimeUpdateDelayMs = (ageMs: number): number => {
  if (ageMs < HOUR_MS) {
    return 30 * SECOND_MS;
  }
  if (ageMs < DAY_MS) {
    return 5 * MINUTE_MS;
  }
  return HOUR_MS;
};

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
  messages: (count: number) =>
    i18n.translate('xpack.agentBuilder.timeline.threadCreated.messageCount', {
      defaultMessage: '{count, plural, one {# message} other {# messages}}',
      values: { count },
    }),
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
  color: ${euiTheme.colors.textHeading};
`;

const titleLinkStyles = ({ euiTheme }: UseEuiTheme) => css`
  ${singleLineTruncateStyles};
  display: block;
  color: ${euiTheme.colors.textHeading};
  text-decoration: none;

  &::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: ${AB_PANEL_RADIUS}px;
  }

  &:hover,
  &:focus {
    color: ${euiTheme.colors.textHeading};
    text-decoration: none;
  }

  &:focus,
  &:focus-visible {
    outline: none;
  }
`;

const messageCountStyles = ({ euiTheme }: UseEuiTheme) => css`
  color: ${euiTheme.colors.textParagraph};
`;

const lastUpdateStyles = css`
  position: relative;
  cursor: default;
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

const clickablePanelStyles = (euiThemeContext: UseEuiTheme) => {
  const { euiTheme } = euiThemeContext;
  return css`
    cursor: pointer;

    ${euiCanAnimate} {
      transition: box-shadow ${euiTheme.animation.fast} ${euiTheme.animation.resistance};
    }

    &:hover {
      ${euiShadow(euiThemeContext, 'xs', { border: 'none', borderAllInHighContrastMode: true })};
    }

    &:has(a:focus-visible) {
      ${euiOutline(euiThemeContext, 'outset')};
    }
  `;
};

interface ThreadTitleLinkProps {
  text: string;
  link?: ConversationLink;
  ariaLabel?: string;
}

const ThreadTitleLink = ({ text, link, ariaLabel }: ThreadTitleLinkProps) => {
  const reportUiClick = useReportUiClick();

  if (!link) {
    return <strong css={titleFallbackStyles}>{text}</strong>;
  }

  return (
    <a
      href={link.href}
      onClick={(event) => {
        reportUiClick({
          ebt_element: AGENT_BUILDER_UI_EBT.element.pageContent,
          ebt_action: AGENT_BUILDER_UI_EBT.action.threads.THREAD_GO_TO_THREAD,
          element_kind: 'link',
        });
        link.onClick?.(event);
      }}
      aria-label={ariaLabel}
      css={titleLinkStyles}
      data-test-subj="agentBuilderThreadCreatedLink"
    >
      <strong>{text}</strong>
    </a>
  );
};

interface ThreadHeaderProps {
  summary?: Thread;
  link?: ConversationLink;
}

const ThreadHeader = ({ summary, link }: ThreadHeaderProps) => {
  const trimmedTitle = summary?.title.trim();
  const isEmpty = !trimmedTitle && summary?.message_count === 0;
  const secondaryLabel = trimmedTitle || (isEmpty ? labels.empty : undefined);

  return (
    <EuiText size="s">
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiIcon type={THREAD_ICON} aria-hidden={true} />
        </EuiFlexItem>
        <EuiFlexItem grow={true} css={flexMinInlineSizeStyles}>
          {secondaryLabel ? (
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
          ) : (
            <div css={headerTitleRowStyles}>
              <ThreadTitleLink text={labels.newThread} link={link} />
            </div>
          )}
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiText>
  );
};

const ThreadLastUpdate = ({ updatedAt }: { updatedAt: string }) => {
  const [now, setNow] = useState(() => Date.now());
  const locale = i18n.getLocale();
  const updated = moment(updatedAt).locale(locale);
  const updatedMs = updated.valueOf();
  const isValidDate = !Number.isNaN(updatedMs);
  const previousUpdatedMsRef = useRef(updatedMs);
  const ageMs = isValidDate ? Math.max(0, now - updatedMs) : 0;
  const updateIntervalMs = isValidDate ? getRelativeTimeUpdateDelayMs(ageMs) : undefined;

  useEffect(() => {
    if (!Object.is(previousUpdatedMsRef.current, updatedMs)) {
      previousUpdatedMsRef.current = updatedMs;
      setNow(Date.now());
    }
    if (!updateIntervalMs) {
      return;
    }
    const intervalId = window.setInterval(() => {
      setNow(Date.now());
    }, updateIntervalMs);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [updatedMs, updateIntervalMs]);

  const effectiveNow = isValidDate ? Math.max(now, updatedMs) : now;
  const displayTime = updated.from(moment(effectiveNow).locale(locale));

  return (
    <EuiToolTip content={updated.format('LLL')}>
      <span tabIndex={0} css={lastUpdateStyles}>
        {displayTime}
      </span>
    </EuiToolTip>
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
                <strong
                  css={messageCountStyles}
                  data-test-subj="agentBuilderThreadCreatedMessageCount"
                >
                  {labels.messages(messageCount)}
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
  const { isActive, handlers } = useHoverOrFocus();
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
      {...handlers}
    >
      <EuiFlexItem grow={false}>
        <UserMessageAvatar profile={profile} name={name} />
      </EuiFlexItem>
      <EuiFlexItem grow={true} css={flexMinInlineSizeStyles}>
        <EuiFlexGroup direction="column" gutterSize="xs">
          <EuiFlexItem grow={false}>
            <AuthorHeader
              name={name}
              origin={actor.origin}
              startedAt={event.created_at}
              isActive={isActive}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiPanel
              hasShadow={false}
              hasBorder={true}
              color="plain"
              paddingSize="m"
              css={[panelStyles, Boolean(link) && clickablePanelStyles]}
            >
              <EuiFlexGroup direction="column" gutterSize="m" responsive={false}>
                <EuiFlexItem grow={false} css={flexMinInlineSizeStyles}>
                  <ThreadHeader summary={summary} link={link} />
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
