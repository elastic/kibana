/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { i18n } from '@kbn/i18n';
import { useQuery } from '@kbn/react-query';
import type { BulkAddToChatConfig, TimelineItem } from '@kbn/response-ops-alerts-table/types';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import { alertsToAttachmentGroup } from '../helpers';
import { BULK_ALERTS_ATTACHMENT_PROMPT } from '../components/prompts';
import { type BulkAlertPathway, useReportAddToChat } from './use_report_add_to_chat';
import { useKibana } from '../../common/lib/kibana';
import { AddToConversationModal } from '../add_to_conversation/add_to_conversation_modal';
import { alertDraft } from '../add_to_conversation/drafts';

const bulkTitle = (count: number): string =>
  i18n.translate('xpack.securitySolution.addToConversation.bulkTitle', {
    defaultMessage: '{count, plural, one {# alert} other {# alerts}}',
    values: { count },
  });

const draftsFromAlerts = (alerts: TimelineItem[]) =>
  alerts.flatMap((item) => {
    if (!item._id) {
      return [];
    }
    const index = typeof item._index === 'string' ? item._index : undefined;
    return [alertDraft({ id: item._id, index })];
  });

/**
 * Bulk Add to chat. When templated chats are enabled the action opens the shared
 * chooser; "This chat" keeps the existing flyout attachment.
 */
export const useBulkAddToChatConfig = (
  pathway: BulkAlertPathway
): { config: BulkAddToChatConfig; modal: React.ReactElement | null } => {
  const reportAddToChat = useReportAddToChat();
  const { agentBuilder, http } = useKibana().services;
  const [pending, setPending] = useState<TimelineItem[] | null>(null);

  const { data } = useQuery({
    queryKey: ['templated-conversations'],
    queryFn: async () => {
      const status = await http.get<{ enabled: boolean }>(
        '/internal/agent_builder/templated_conversations'
      );
      return status ?? { enabled: false };
    },
    staleTime: 60_000,
  });

  const convertAlertToAttachment = useCallback(
    (alertItems: TimelineItem[]) => {
      reportAddToChat({ pathway, attachments: ['alert'], item_count: alertItems.length });
      return [alertsToAttachmentGroup(alertItems)];
    },
    [pathway, reportAddToChat]
  );

  const openCurrentChat = useCallback(
    (alerts: TimelineItem[]) => {
      if (!agentBuilder?.openChat) {
        return;
      }
      agentBuilder.openChat({
        autoSendInitialMessage: false,
        newConversation: true,
        initialMessage: BULK_ALERTS_ATTACHMENT_PROMPT,
        attachments: convertAlertToAttachment(alerts) as ConversationAttachment[],
      });
    },
    [agentBuilder, convertAlertToAttachment]
  );

  const onAddToChat = useCallback(
    (alerts: TimelineItem[]) => {
      if (data?.enabled === true && draftsFromAlerts(alerts).length > 0) {
        setPending(alerts);
        return;
      }
      openCurrentChat(alerts);
    },
    [data?.enabled, openCurrentChat]
  );

  const config = useMemo<BulkAddToChatConfig>(
    () => ({
      convertAlertToAttachment,
      initialMessage: BULK_ALERTS_ATTACHMENT_PROMPT,
      onAddToChat,
    }),
    [convertAlertToAttachment, onAddToChat]
  );

  const drafts = pending ? draftsFromAlerts(pending) : [];
  const modal =
    pending && drafts.length > 0 ? (
      <AddToConversationModal
        drafts={drafts}
        titleHint={bulkTitle(pending.length)}
        onClose={() => setPending(null)}
        onCurrentChat={() => openCurrentChat(pending)}
      />
    ) : null;

  return { config, modal };
};
