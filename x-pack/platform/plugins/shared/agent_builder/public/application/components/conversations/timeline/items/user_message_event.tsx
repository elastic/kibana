/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type {
  UserMessageEvent as UserMessageEventData,
  VersionedAttachment,
} from '@kbn/agent-builder-common';
import type { AttachmentVersionRef } from '@kbn/agent-builder-common/attachments';
import { UserMessage } from '../user_message/user_message';
import { useTurnContentInset } from '../turn_content_inset';
import { eventActorToRoundAuthor } from '../round_author';
import type { SteerState } from '../types';

interface UserMessageEventProps {
  event: UserMessageEventData;
  isPending?: boolean;
  steerState?: SteerState;
  attachmentRefs?: AttachmentVersionRef[];
  conversationAttachments?: VersionedAttachment[];
}

const steerLabels: Record<SteerState, string> = {
  waiting: i18n.translate('xpack.agentBuilder.conversation.steer.waiting', {
    defaultMessage: 'Waiting for the agent',
  }),
  before_pause: i18n.translate('xpack.agentBuilder.conversation.steer.beforePause', {
    defaultMessage: 'Will be read after you answer the prompt',
  }),
};

const UserMessageEventComponent: React.FC<UserMessageEventProps> = ({
  event,
  isPending = false,
  steerState,
  attachmentRefs,
  conversationAttachments,
}) => {
  const turnContentInset = useTurnContentInset();
  // A steer the agent has not read sits in line with the agent's text. Only the start edge moves,
  // so the current user's steer, on the right, stays where it is.
  const steerStyles = steerState
    ? css`
        margin-inline-start: ${turnContentInset};
        inline-size: calc(100% - ${turnContentInset});
      `
    : undefined;
  return (
    <div css={steerStyles} data-test-subj={steerState ? 'agentBuilderSteerMessage' : undefined}>
      <UserMessage
        input={event.data.message}
        startedAt={event.created_at}
        author={isPending ? undefined : eventActorToRoundAuthor(event.actor)}
        origin={event.actor.origin}
        isPendingCurrentRound={isPending}
        attachmentRefs={attachmentRefs}
        fallbackAttachments={event.data.attachments}
        conversationAttachments={conversationAttachments}
        steerStatus={steerState ? steerLabels[steerState] : undefined}
      />
    </div>
  );
};

export const UserMessageEvent = React.memo(UserMessageEventComponent);
UserMessageEvent.displayName = 'UserMessageEvent';
