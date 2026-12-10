/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiLink } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import type { ChatAttachmentMetadata } from '../../../../common/types/domain/attachment/chat/v2';
import { useKibana } from '../../../common/lib/kibana';
import { getChatHref } from './helpers';
import * as i18n from './translations';

export interface ChatActivityEventProps {
  attachmentId?: string;
  metadata?: ChatAttachmentMetadata | null;
  label: string;
  'data-test-subj'?: string;
}

const ChatActivityEventComponent: React.FC<ChatActivityEventProps> = ({
  attachmentId,
  metadata,
  label,
  'data-test-subj': dataTestSubj,
}) => {
  const {
    services: { application },
  } = useKibana();

  const href = getChatHref({
    application,
    conversationId: attachmentId,
    agentId: metadata?.agentId,
    templateId: metadata?.templateId,
  });
  const title = metadata?.title?.trim() || i18n.UNTITLED_CHAT;

  const link = href ? (
    <EuiLink href={href} target="_blank" data-test-subj={dataTestSubj}>
      {title}
    </EuiLink>
  ) : (
    title
  );

  return (
    <FormattedMessage
      id="xpack.cases.chatAttachments.activityEvent"
      defaultMessage="{label} {link}"
      values={{ label, link }}
    />
  );
};

ChatActivityEventComponent.displayName = 'ChatActivityEvent';

export const ChatActivityEvent = React.memo(ChatActivityEventComponent);
