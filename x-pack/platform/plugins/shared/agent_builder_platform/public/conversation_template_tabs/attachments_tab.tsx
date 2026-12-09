/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  EuiButton,
  EuiFieldText,
  EuiFilePicker,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiLink,
  EuiSelect,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { buildPath } from '@kbn/core-http-browser';
import type { HttpSetup, NotificationsStart } from '@kbn/core/public';
import type { ScopedFilesClient } from '@kbn/files-plugin/public';
import type { ConversationTemplateDetailsFlyoutRenderProps } from '@kbn/agent-builder-browser';
import {
  TEMPLATED_CONVERSATION_CONNECTOR_TYPES,
  CONVERSATION_CONNECTOR_ATTACHMENT_TYPE,
  CONVERSATION_FILE_ATTACHMENT_TYPE,
  CONVERSATION_FILES_FILE_KIND,
  MAX_CONVERSATION_FILE_BYTES,
  getLatestVersion,
  isConversationFileMimeType,
  type Conversation,
  type VersionedAttachment,
} from '@kbn/agent-builder-common';

export interface AttachmentsTabServices {
  http: HttpSetup;
  notifications: NotificationsStart;
  files: ScopedFilesClient;
}

interface ConnectorChoice {
  id: string;
  name: string;
  connector_type_id: string;
}

interface ConnectorState {
  connector_id: string;
  connector_type: string;
  external_url: string | null;
  pushed_at: string | null;
}

const labels = {
  empty: i18n.translate('xpack.agentBuilderPlatform.templatedConversations.attachmentsEmpty', {
    defaultMessage: 'Nothing is attached yet.',
  }),
  upload: i18n.translate('xpack.agentBuilderPlatform.templatedConversations.upload', {
    defaultMessage: 'Attach file',
  }),
  remove: i18n.translate('xpack.agentBuilderPlatform.templatedConversations.remove', {
    defaultMessage: 'Remove',
  }),
  external: i18n.translate('xpack.agentBuilderPlatform.templatedConversations.externalIncident', {
    defaultMessage: 'External incident',
  }),
  connector: i18n.translate('xpack.agentBuilderPlatform.templatedConversations.connector', {
    defaultMessage: 'Connector',
  }),
  issueType: i18n.translate('xpack.agentBuilderPlatform.templatedConversations.issueType', {
    defaultMessage: 'Jira issue type',
  }),
  push: i18n.translate('xpack.agentBuilderPlatform.templatedConversations.push', {
    defaultMessage: 'Push',
  }),
  noConnectors: i18n.translate('xpack.agentBuilderPlatform.templatedConversations.noConnectors', {
    defaultMessage: 'No Jira or cases webhook connectors are available.',
  }),
  invalidType: i18n.translate('xpack.agentBuilderPlatform.templatedConversations.invalidType', {
    defaultMessage: 'Use a PDF, PNG, JPEG, text, CSV, or JSON file up to 25 MB.',
  }),
  failed: i18n.translate('xpack.agentBuilderPlatform.templatedConversations.failed', {
    defaultMessage: 'That action failed.',
  }),
};

const formatSize = (size: number): string => {
  if (size < 1024) {
    return `${size} B`;
  }
  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(1)} KB`;
  }
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
};

const visibleAttachments = (conversation: Conversation): VersionedAttachment[] =>
  (conversation.attachments ?? []).filter(
    (attachment) =>
      attachment.active !== false &&
      !attachment.hidden &&
      attachment.type !== CONVERSATION_CONNECTOR_ATTACHMENT_TYPE
  );

const fileDataOf = (
  attachment: VersionedAttachment
): { file_id: string; name: string; size: number } | undefined => {
  const data = getLatestVersion(attachment)?.data;
  if (!data || typeof data !== 'object') {
    return undefined;
  }
  const record = data as Record<string, unknown>;
  if (typeof record.file_id !== 'string' || typeof record.name !== 'string') {
    return undefined;
  }
  return {
    file_id: record.file_id,
    name: record.name,
    size: typeof record.size === 'number' ? record.size : 0,
  };
};

/**
 * Inventory of visible attachments, file upload, and the external-incident push.
 * Hidden investigation bookkeeping stays on the investigation overview.
 */
export const AttachmentsTab: React.FC<
  ConversationTemplateDetailsFlyoutRenderProps & { services: AttachmentsTabServices }
> = ({ conversation, services }) => {
  const { http, notifications, files } = services;
  const [current, setCurrent] = useState(conversation);
  const [connectors, setConnectors] = useState<ConnectorChoice[]>([]);
  const [connectorId, setConnectorId] = useState('');
  const [issueType, setIssueType] = useState('Task');
  const [connectorState, setConnectorState] = useState<ConnectorState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setCurrent(conversation);
  }, [conversation]);

  const reload = useCallback(async () => {
    const next = await http.get<Conversation>(
      buildPath('/api/agent_builder/conversations/{conversationId}', { conversationId: current.id })
    );
    setCurrent(next);
  }, [current.id, http]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [connectorBody, allConnectors] = await Promise.all([
          http.get<{ connector: ConnectorState | null }>(
            buildPath('/internal/agent_builder/conversations/{conversationId}/connector', {
              conversationId: conversation.id,
            })
          ),
          http.get<ConnectorChoice[]>('/api/actions/connectors'),
        ]);
        if (cancelled) {
          return;
        }
        const allowed = (allConnectors ?? []).filter((connector) =>
          (TEMPLATED_CONVERSATION_CONNECTOR_TYPES as readonly string[]).includes(
            connector.connector_type_id
          )
        );
        setConnectors(allowed);
        setConnectorId(connectorBody.connector?.connector_id || allowed[0]?.id || '');
        setConnectorState(connectorBody.connector);
      } catch (error) {
        if (!cancelled) {
          notifications.toasts.addError(error instanceof Error ? error : new Error(labels.failed), {
            title: labels.failed,
          });
        }
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [conversation.id, http, notifications.toasts]);

  const rows = useMemo(() => visibleAttachments(current), [current]);
  const selected = connectors.find((connector) => connector.id === connectorId);

  const onUpload = async (fileList: FileList | null) => {
    const file = fileList?.[0];
    if (!file) {
      return;
    }
    if (!isConversationFileMimeType(file.type) || file.size > MAX_CONVERSATION_FILE_BYTES) {
      notifications.toasts.addDanger(labels.invalidType);
      return;
    }
    setBusy(true);
    try {
      const created = await files.create({ name: file.name, mimeType: file.type });
      await files.upload({ id: created.file.id, body: file, contentType: file.type });
      await http.post(
        buildPath('/internal/agent_builder/conversations/{conversationId}/files', {
          conversationId: current.id,
        }),
        {
          body: JSON.stringify({
            file_id: created.file.id,
            name: file.name.slice(0, 256),
            mime_type: file.type,
            size: file.size,
          }),
        }
      );
      await reload();
    } catch (error) {
      notifications.toasts.addError(error instanceof Error ? error : new Error(labels.failed), {
        title: labels.failed,
      });
    } finally {
      setBusy(false);
    }
  };

  const onRemove = async (attachmentId: string) => {
    setBusy(true);
    try {
      await http.delete(
        buildPath('/api/agent_builder/conversations/{conversationId}/attachments/{attachmentId}', {
          conversationId: current.id,
          attachmentId,
        })
      );
      await reload();
    } catch (error) {
      notifications.toasts.addError(error instanceof Error ? error : new Error(labels.failed), {
        title: labels.failed,
      });
    } finally {
      setBusy(false);
    }
  };

  const onPush = async () => {
    if (!connectorId) {
      return;
    }
    setBusy(true);
    try {
      const body = await http.post<{ connector: ConnectorState }>(
        buildPath('/internal/agent_builder/conversations/{conversationId}/connector/_push', {
          conversationId: current.id,
        }),
        {
          body: JSON.stringify({
            connector_id: connectorId,
            ...(selected?.connector_type_id === '.jira' ? { issue_type: issueType } : {}),
          }),
        }
      );
      setConnectorState(body.connector);
      await reload();
    } catch (error) {
      notifications.toasts.addError(error instanceof Error ? error : new Error(labels.failed), {
        title: labels.failed,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-test-subj="templatedConversationAttachments">
      <EuiFilePicker
        data-test-subj="templatedConversationFilePicker"
        display="default"
        initialPromptText={labels.upload}
        onChange={onUpload}
        disabled={busy}
        compressed
      />
      <EuiSpacer size="m" />
      {rows.length === 0 ? (
        <EuiText size="s" color="subdued">
          <p>{labels.empty}</p>
        </EuiText>
      ) : (
        rows.map((attachment) => {
          const file =
            attachment.type === CONVERSATION_FILE_ATTACHMENT_TYPE
              ? fileDataOf(attachment)
              : undefined;
          const label = file?.name || attachment.description || attachment.type;
          return (
            <EuiFlexGroup key={attachment.id} alignItems="center" gutterSize="s" responsive={false}>
              <EuiFlexItem>
                <EuiText size="s">
                  {file ? (
                    <EuiLink
                      href={http.basePath.prepend(
                        `/api/files/files/${CONVERSATION_FILES_FILE_KIND}/${file.file_id}/blob`
                      )}
                      target="_blank"
                    >
                      {label}
                    </EuiLink>
                  ) : (
                    label
                  )}
                  {file ? ` (${formatSize(file.size)})` : ''}
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButton
                  size="s"
                  color="text"
                  onClick={() => onRemove(attachment.id)}
                  disabled={busy}
                  data-test-subj={`templatedConversationRemove-${attachment.id}`}
                >
                  {file ? labels.remove : labels.remove}
                </EuiButton>
              </EuiFlexItem>
            </EuiFlexGroup>
          );
        })
      )}
      <EuiSpacer size="l" />
      <EuiTitle size="xxs">
        <h3>{labels.external}</h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      {connectors.length === 0 ? (
        <EuiText size="s" color="subdued">
          <p>{labels.noConnectors}</p>
        </EuiText>
      ) : (
        <>
          <EuiFormRow label={labels.connector}>
            <EuiSelect
              data-test-subj="templatedConversationConnectorSelect"
              options={connectors.map((connector) => ({
                value: connector.id,
                text: connector.name,
              }))}
              value={connectorId}
              onChange={(event) => setConnectorId(event.target.value)}
              disabled={busy}
            />
          </EuiFormRow>
          {selected?.connector_type_id === '.jira' ? (
            <EuiFormRow label={labels.issueType}>
              <EuiFieldText
                data-test-subj="templatedConversationIssueType"
                value={issueType}
                maxLength={64}
                onChange={(event) => setIssueType(event.target.value)}
              />
            </EuiFormRow>
          ) : null}
          <EuiButton
            size="s"
            onClick={onPush}
            isLoading={busy}
            disabled={!connectorId}
            data-test-subj="templatedConversationPush"
          >
            {labels.push}
          </EuiButton>
        </>
      )}
      {connectorState?.external_url ? (
        <>
          <EuiSpacer size="s" />
          <EuiLink href={connectorState.external_url} target="_blank">
            {connectorState.external_url}
          </EuiLink>
        </>
      ) : null}
    </div>
  );
};
