/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFieldText,
  EuiFormRow,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  useGeneratedHtmlId,
  EuiSelect,
  EuiSpacer,
} from '@elastic/eui';
import { buildPath } from '@kbn/core-http-browser';
import { i18n } from '@kbn/i18n';
import { agentBuilderDefaultAgentId } from '@kbn/agent-builder-common';
import { AGENTBUILDER_APP_ID } from '@kbn/agent-builder-plugin/public';
import { SecurityAgentBuilderAttachments } from '../../../common/constants';
import { useKibana } from '../../common/lib/kibana';
import { capDrafts, type ConversationAttachmentDraft } from './drafts';

interface CaseTemplate {
  id: string;
  name: string;
}

interface ConversationRow {
  id: string;
  title: string;
  template_id?: string;
}

const NEW_CONVERSATION = '__new__';
const CURRENT_CHAT = '__current__';

const labels = {
  title: i18n.translate('xpack.securitySolution.addToConversation.title', {
    defaultMessage: 'Add to chat',
  }),
  chat: i18n.translate('xpack.securitySolution.addToConversation.chat', {
    defaultMessage: 'Chat',
  }),
  thisChat: i18n.translate('xpack.securitySolution.addToConversation.thisChat', {
    defaultMessage: 'This chat',
  }),
  newChat: i18n.translate('xpack.securitySolution.addToConversation.new', {
    defaultMessage: 'New chat',
  }),
  template: i18n.translate('xpack.securitySolution.addToConversation.template', {
    defaultMessage: 'Template',
  }),
  name: i18n.translate('xpack.securitySolution.addToConversation.name', {
    defaultMessage: 'Title',
  }),
  add: i18n.translate('xpack.securitySolution.addToConversation.add', {
    defaultMessage: 'Add',
  }),
  cancel: i18n.translate('xpack.securitySolution.addToConversation.cancel', {
    defaultMessage: 'Cancel',
  }),
  failed: i18n.translate('xpack.securitySolution.addToConversation.failed', {
    defaultMessage: 'Could not add to the chat.',
  }),
  viewChat: i18n.translate('xpack.securitySolution.addToConversation.viewChat', {
    defaultMessage: 'View chat',
  }),
};

const addedToChatTitle = (chatTitle: string, quantity: number, alertsOnly: boolean): string => {
  if (alertsOnly) {
    return i18n.translate('xpack.securitySolution.addToConversation.alertAdded', {
      defaultMessage:
        '{quantity, plural, =1 {An alert was} other {Alerts were}} added to "{title}"',
      values: { quantity, title: chatTitle },
    });
  }
  return i18n.translate('xpack.securitySolution.addToConversation.itemAdded', {
    defaultMessage: '{quantity, plural, =1 {An item was} other {Items were}} added to "{title}"',
    values: { quantity, title: chatTitle },
  });
};

export interface AddToConversationModalProps {
  drafts: ConversationAttachmentDraft[];
  titleHint: string;
  onClose: () => void;
  onSuccess?: () => void;
  /** Opens the current Agent Builder chat with the existing flyout attachment. */
  onCurrentChat?: () => void;
}

/** Picks the current chat, or a templated chat, and attaches the drafts. */
export const AddToConversationModal: React.FC<AddToConversationModalProps> = ({
  drafts,
  titleHint,
  onClose,
  onSuccess,
  onCurrentChat,
}) => {
  const { application, http, notifications } = useKibana().services;
  const titleId = useGeneratedHtmlId();
  const [templates, setTemplates] = useState<CaseTemplate[]>([]);
  const [rows, setRows] = useState<ConversationRow[]>([]);
  const [selection, setSelection] = useState(onCurrentChat ? CURRENT_CHAT : NEW_CONVERSATION);
  const [templateId, setTemplateId] = useState('');
  const [title, setTitle] = useState(titleHint.slice(0, 256));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const status = await http.get<{ enabled: boolean; templates: CaseTemplate[] }>(
        '/internal/agent_builder/templated_conversations'
      );
      const allowed = new Set((status.templates ?? []).map((template) => template.id));
      const listed = await http.get<{ results: ConversationRow[] }>(
        '/api/agent_builder/conversations',
        {
          query: { per_page: 50, page: 1 },
        }
      );
      if (cancelled) {
        return;
      }
      setTemplates(status.templates ?? []);
      setTemplateId(status.templates?.[0]?.id ?? '');
      setRows(
        (listed.results ?? []).filter((row) => row.template_id && allowed.has(row.template_id))
      );
    };
    load().catch((error) => {
      notifications.toasts.addError(error instanceof Error ? error : new Error(labels.failed), {
        title: labels.failed,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [http, notifications.toasts]);

  const onAdd = async () => {
    if (selection === CURRENT_CHAT) {
      onCurrentChat?.();
      onClose();
      return;
    }
    setBusy(true);
    try {
      let conversationId = selection;
      if (selection === NEW_CONVERSATION) {
        const created = await http.post<{ id: string }>('/api/agent_builder/conversations', {
          body: JSON.stringify({
            agent_id: agentBuilderDefaultAgentId,
            template_id: templateId,
            title: title.trim() || titleHint.slice(0, 256),
          }),
        });
        conversationId = created.id;
      }
      const attached = capDrafts(drafts);
      for (const draft of attached) {
        await http.post(
          buildPath('/api/agent_builder/conversations/{conversationId}/attachments', {
            conversationId,
          }),
          {
            body: JSON.stringify(draft),
          }
        );
      }
      const chatTitle =
        selection === NEW_CONVERSATION
          ? title.trim() || titleHint.slice(0, 256)
          : rows.find((row) => row.id === selection)?.title || selection;
      const alertsOnly = attached.every(
        (draft) => draft.type === SecurityAgentBuilderAttachments.alert
      );
      let href: string | null = null;
      try {
        href = application.getUrlForApp(AGENTBUILDER_APP_ID, {
          path: `/conversations/${encodeURIComponent(conversationId)}`,
        });
      } catch {
        href = null;
      }
      const chatHref = href;
      notifications.toasts.addSuccess({
        title: addedToChatTitle(chatTitle, attached.length, alertsOnly),
        'data-test-subj': 'add-to-chat-toast-success',
        ...(chatHref
          ? {
              actionProps: {
                primary: {
                  onClick: () => {
                    void application.navigateToUrl(chatHref);
                  },
                  children: labels.viewChat,
                  'data-test-subj': 'toaster-content-chat-view-link',
                },
              },
            }
          : {}),
      });
      onSuccess?.();
      onClose();
    } catch (error) {
      notifications.toasts.addError(error instanceof Error ? error : new Error(labels.failed), {
        title: labels.failed,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <EuiModal onClose={onClose} aria-labelledby={titleId} data-test-subj="addToConversationModal">
      <EuiModalHeader>
        <EuiModalHeaderTitle id={titleId}>{labels.title}</EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiFormRow label={labels.chat}>
          <EuiSelect
            data-test-subj="addToConversationSelect"
            options={[
              ...(onCurrentChat ? [{ value: CURRENT_CHAT, text: labels.thisChat }] : []),
              { value: NEW_CONVERSATION, text: labels.newChat },
              ...rows.map((row) => ({ value: row.id, text: row.title || row.id })),
            ]}
            value={selection}
            onChange={(event) => setSelection(event.target.value)}
            disabled={busy}
          />
        </EuiFormRow>
        {selection === NEW_CONVERSATION ? (
          <>
            <EuiFormRow label={labels.template}>
              <EuiSelect
                data-test-subj="addToConversationTemplate"
                options={templates.map((template) => ({ value: template.id, text: template.name }))}
                value={templateId}
                onChange={(event) => setTemplateId(event.target.value)}
                disabled={busy || templates.length === 0}
              />
            </EuiFormRow>
            <EuiFormRow label={labels.name}>
              <EuiFieldText
                value={title}
                maxLength={256}
                onChange={(event) => setTitle(event.target.value)}
                disabled={busy}
              />
            </EuiFormRow>
          </>
        ) : null}
        <EuiSpacer size="s" />
      </EuiModalBody>
      <EuiModalFooter>
        <EuiButtonEmpty onClick={onClose} disabled={busy}>
          {labels.cancel}
        </EuiButtonEmpty>
        <EuiButton
          fill
          onClick={onAdd}
          isLoading={busy}
          disabled={selection === NEW_CONVERSATION && !templateId}
          data-test-subj="addToConversationConfirm"
        >
          {labels.add}
        </EuiButton>
      </EuiModalFooter>
    </EuiModal>
  );
};
