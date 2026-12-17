/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from "react";
import {
  EuiAvatar,
  EuiBadge,
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiPanel,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from "@elastic/eui";
import type { UserProfileWithAvatar } from "@kbn/user-profile-components";
import type { RegisteredUnifiedAttachmentType } from "../../../client/attachment_framework/types";
import { useAssignees } from "../../../containers/user_profiles/use_assignees";
import { FormattedRelativePreferenceDate } from "../../formatted_date";
import { CaseUserAvatar } from "../../user_profiles/user_avatar";
import { ChatTypeBadge } from "./chat_type_badge";
import {
  extractChatAssigneeUids,
  getSupportedChatAttachmentCounts,
} from "./helpers";
import type { FoundChatConversation } from "./use_find_chats";
import * as i18n from "./translations";

const MAX_VISIBLE_ASSIGNEES = 3;

export interface ChatRowProps {
  chat: FoundChatConversation;
  title: string;
  href: string | undefined;
  caseOwner: string;
  registeredAttachmentTypes: readonly RegisteredUnifiedAttachmentType[];
  userProfiles: Map<string, UserProfileWithAvatar>;
  isAttached: boolean;
  isAttachInFlight: boolean;
  isAttachingAny: boolean;
  onAttach: (chat: FoundChatConversation) => void;
}

const ChatRowComponent: React.FC<ChatRowProps> = ({
  chat,
  title,
  href,
  caseOwner,
  registeredAttachmentTypes,
  userProfiles,
  isAttached,
  isAttachInFlight,
  isAttachingAny,
  onAttach,
}) => {
  const { euiTheme } = useEuiTheme();
  const handleClick = useCallback(() => onAttach(chat), [onAttach, chat]);
  const timestamp = chat.updated_at ?? chat.created_at;

  const caseAssignees = useMemo(
    () => extractChatAssigneeUids(chat.metadata).map((uid) => ({ uid })),
    [chat.metadata]
  );

  const { allAssignees } = useAssignees({
    caseAssignees,
    userProfiles,
  });

  const attachmentCounts = useMemo(
    () =>
      getSupportedChatAttachmentCounts({
        attachments: chat.attachments,
        registeredTypes: registeredAttachmentTypes,
        owner: caseOwner,
      }),
    [chat.attachments, registeredAttachmentTypes, caseOwner]
  );

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="m"
      data-test-subj={`cases-attach-chat-card-${chat.id}`}
    >
      <EuiFlexGroup
        justifyContent="spaceBetween"
        alignItems="flexStart"
        gutterSize="m"
        responsive={false}
      >
        <EuiFlexItem>
          <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
            <EuiFlexItem grow={false}>
              {href ? (
                <EuiLink
                  href={href}
                  target="_blank"
                  external
                  data-test-subj={`cases-attach-chat-link-${chat.id}`}
                >
                  {title}
                </EuiLink>
              ) : (
                <EuiText
                  size="s"
                  data-test-subj={`cases-attach-chat-title-${chat.id}`}
                >
                  <strong>{title}</strong>
                </EuiText>
              )}
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiFlexGroup
                gutterSize="xs"
                alignItems="center"
                responsive={false}
                wrap
              >
                <EuiFlexItem grow={false}>
                  <ChatTypeBadge
                    templateId={chat.template_id}
                    data-test-subj="cases-attach-chat-card-type"
                  />
                </EuiFlexItem>
                {attachmentCounts.map(
                  ({ attachmentTypeId, count, label, iconType, isDanger }) => (
                    <EuiFlexItem grow={false} key={attachmentTypeId}>
                      <EuiToolTip content={label}>
                        <EuiBadge
                          tabIndex={0}
                          color={
                            isDanger
                              ? "danger"
                              : euiTheme.colors.backgroundLightText
                          }
                          iconType={iconType}
                          aria-label={label}
                          data-test-subj={`cases-attach-chat-card-count-${attachmentTypeId}`}
                        >
                          {String(count)}
                        </EuiBadge>
                      </EuiToolTip>
                    </EuiFlexItem>
                  )
                )}
              </EuiFlexGroup>
            </EuiFlexItem>
            {(allAssignees.length > 0 || timestamp) && (
              <EuiFlexItem grow={false}>
                <EuiFlexGroup
                  alignItems="center"
                  gutterSize="s"
                  responsive={false}
                  wrap
                >
                  {allAssignees.length > 0 && (
                    <EuiFlexItem grow={false}>
                      <EuiFlexGroup
                        gutterSize="xs"
                        alignItems="center"
                        responsive={false}
                        data-test-subj="cases-attach-chat-card-assignees"
                      >
                        {allAssignees
                          .slice(0, MAX_VISIBLE_ASSIGNEES)
                          .map((assignee) => (
                            <EuiFlexItem grow={false} key={assignee.uid}>
                              <CaseUserAvatar
                                size="s"
                                userInfo={assignee.profile}
                              />
                            </EuiFlexItem>
                          ))}
                        {allAssignees.length > MAX_VISIBLE_ASSIGNEES && (
                          <EuiFlexItem grow={false}>
                            <EuiAvatar
                              name={`+${
                                allAssignees.length - MAX_VISIBLE_ASSIGNEES
                              }`}
                              initials={`+${
                                allAssignees.length - MAX_VISIBLE_ASSIGNEES
                              }`}
                              initialsLength={2}
                              size="s"
                              color="subdued"
                              data-test-subj="cases-attach-chat-card-assignees-overflow"
                            />
                          </EuiFlexItem>
                        )}
                      </EuiFlexGroup>
                    </EuiFlexItem>
                  )}
                  {timestamp && (
                    <EuiFlexItem grow={false}>
                      <EuiText
                        size="xs"
                        color="subdued"
                        data-test-subj="cases-attach-chat-card-updated"
                      >
                        {`${i18n.ATTACH_UPDATED_AT_PREFIX} `}
                        <FormattedRelativePreferenceDate value={timestamp} />
                      </EuiText>
                    </EuiFlexItem>
                  )}
                </EuiFlexGroup>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButton
            size="s"
            color={isAttached ? "success" : "primary"}
            iconType={isAttached ? "check" : "plusCircle"}
            isLoading={isAttachInFlight}
            isDisabled={isAttachingAny || isAttached}
            onClick={handleClick}
            data-test-subj={`cases-attach-chat-button-${chat.id}`}
          >
            {isAttached ? i18n.ATTACHED_ACTION : i18n.ATTACH_ACTION}
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};

ChatRowComponent.displayName = "ChatRow";

export const ChatRow = React.memo(ChatRowComponent);
