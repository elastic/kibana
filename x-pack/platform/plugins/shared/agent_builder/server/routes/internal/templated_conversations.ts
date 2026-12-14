/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import { FileNotFoundError } from '@kbn/files-plugin/server';
import {
  TEMPLATED_CONVERSATIONS_API_PATH,
  CONVERSATION_CONNECTOR_ATTACHMENT_ID,
  CONVERSATION_CONNECTOR_ATTACHMENT_TYPE,
  CONVERSATION_FILE_ATTACHMENT_TYPE,
  CONVERSATION_FILES_FILE_KIND,
  CONNECTOR_PUSHED_EVENT_TYPE,
  CONVERSATION_ID_MAX_LENGTH,
  MAX_CONVERSATION_FILES,
  getLatestVersion,
  isTemplatedConversationConnectorType,
  isConversationFileMimeType,
} from '@kbn/agent-builder-common';
import type { Conversation } from '@kbn/agent-builder-common';
import { createAttachmentPublicClient } from '../../services/attachments';
import { isTemplatedConversationsEnabled } from '../../templated_conversations/config_state';
import { buildPushParams, metadataString } from '../../templated_conversations/push_payload';
import type { RouteDependencies } from '../types';
import { getHandlerWrapper } from '../wrap_handler';
import { apiPrivileges } from '../../../common/features';
import { internalApiPath } from '../../../common/constants';

const FILE_NAME_MAX_LENGTH = 256;
const ISSUE_TYPE_MAX_LENGTH = 64;

interface ConnectorState {
  connector_id: string;
  connector_type: string;
  external_id: string | null;
  external_url: string | null;
  pushed_at: string | null;
  pushed_by: string | null;
}

const isConnectorState = (value: unknown): value is ConnectorState => {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.connector_id === 'string' && typeof record.connector_type === 'string';
};

const readConnectorState = (conversation: Conversation): ConnectorState | null => {
  const attachment = conversation.attachments?.find(
    (item) => item.id === CONVERSATION_CONNECTOR_ATTACHMENT_ID && item.active !== false
  );
  const data = attachment ? getLatestVersion(attachment)?.data : undefined;
  return isConnectorState(data) ? data : null;
};

const activeFileCount = (conversation: Conversation): number =>
  (conversation.attachments ?? []).filter(
    (item) => item.type === CONVERSATION_FILE_ATTACHMENT_TYPE && item.active !== false
  ).length;

export function registerTemplatedConversationRoutes({
  router,
  getInternalServices,
  coreSetup,
  logger,
}: RouteDependencies) {
  const wrapHandler = getHandlerWrapper({ logger });

  router.get(
    {
      path: TEMPLATED_CONVERSATIONS_API_PATH,
      validate: false,
      options: { access: 'internal' },
      security: { authz: { requiredPrivileges: [apiPrivileges.readAgentBuilder] } },
    },
    wrapHandler(async (_ctx, _request, response) => {
      if (!isTemplatedConversationsEnabled()) {
        return response.ok({ body: { enabled: false, templates: [] } });
      }
      const templates = await getInternalServices().conversationTemplates.list();
      return response.ok({
        body: {
          enabled: true,
          templates: templates.map((template) => ({
            id: template.id,
            name: template.name,
            ...(template.description ? { description: template.description } : {}),
            fields: Object.entries(template.fields).map(([name, field]) => ({
              name,
              input_type: field.input_type,
              ...(field.description ? { description: field.description } : {}),
              ...(field.options ? { options: field.options } : {}),
            })),
          })),
        },
      });
    })
  );

  router.post(
    {
      path: `${internalApiPath}/conversations/{conversation_id}/files`,
      validate: {
        params: schema.object({
          conversation_id: schema.string({ maxLength: CONVERSATION_ID_MAX_LENGTH }),
        }),
        body: schema.object({
          file_id: schema.string({ minLength: 1, maxLength: 256 }),
          name: schema.string({ minLength: 1, maxLength: FILE_NAME_MAX_LENGTH }),
          mime_type: schema.string({ minLength: 1, maxLength: 256 }),
          size: schema.number({ min: 0, max: Number.MAX_SAFE_INTEGER }),
        }),
      },
      options: { access: 'internal' },
      security: { authz: { requiredPrivileges: [apiPrivileges.writeAgentBuilder] } },
    },
    wrapHandler(async (_ctx, request, response) => {
      if (!isTemplatedConversationsEnabled()) {
        return response.notFound();
      }
      if (!isConversationFileMimeType(request.body.mime_type)) {
        return response.badRequest({ body: { message: 'This file type cannot be attached.' } });
      }

      const [coreStart, startDeps] = await coreSetup.getStartServices();
      const { conversations, attachments } = getInternalServices();
      const conversationClient = await conversations.getScopedClient({ request });
      const conversation = await conversationClient.get(request.params.conversation_id);
      if (!conversation.template_id) {
        return response.badRequest({
          body: { message: 'Only a templated conversation can hold files.' },
        });
      }
      if (activeFileCount(conversation) >= MAX_CONVERSATION_FILES) {
        return response.badRequest({
          body: { message: `A conversation can hold at most ${MAX_CONVERSATION_FILES} files.` },
        });
      }

      const fileService = startDeps.files.fileServiceFactory.asScoped(request);
      let file;
      try {
        file = await fileService.getById({ id: request.body.file_id });
      } catch (error) {
        if (error instanceof FileNotFoundError) {
          return response.badRequest({ body: { message: 'File not found.' } });
        }
        throw error;
      }
      if (file.data.fileKind !== CONVERSATION_FILES_FILE_KIND) {
        return response.badRequest({ body: { message: 'File not found.' } });
      }

      const attachmentClient = createAttachmentPublicClient({
        request,
        conversationsService: conversations,
        attachmentsService: attachments,
        coreStart,
        spaces: startDeps.spaces,
        source: 'http_api',
      });
      try {
        const attachment = await attachmentClient.create({
          conversationId: conversation.id,
          type: CONVERSATION_FILE_ATTACHMENT_TYPE,
          description: request.body.name,
          data: {
            file_id: request.body.file_id,
            name: request.body.name,
            mime_type: request.body.mime_type,
            size: request.body.size,
          },
        });
        return response.ok({ body: { attachment } });
      } catch (error) {
        await fileService.delete({ id: request.body.file_id }).catch(() => undefined);
        throw error;
      }
    })
  );

  router.get(
    {
      path: `${internalApiPath}/conversations/{conversation_id}/connector`,
      validate: {
        params: schema.object({
          conversation_id: schema.string({ maxLength: CONVERSATION_ID_MAX_LENGTH }),
        }),
      },
      options: { access: 'internal' },
      security: { authz: { requiredPrivileges: [apiPrivileges.readAgentBuilder] } },
    },
    wrapHandler(async (_ctx, request, response) => {
      if (!isTemplatedConversationsEnabled()) {
        return response.notFound();
      }
      const conversationClient = await getInternalServices().conversations.getScopedClient({
        request,
      });
      const conversation = await conversationClient.get(request.params.conversation_id);
      return response.ok({ body: { connector: readConnectorState(conversation) } });
    })
  );

  router.post(
    {
      path: `${internalApiPath}/conversations/{conversation_id}/connector/_push`,
      validate: {
        params: schema.object({
          conversation_id: schema.string({ maxLength: CONVERSATION_ID_MAX_LENGTH }),
        }),
        body: schema.object({
          connector_id: schema.string({ minLength: 1, maxLength: 256 }),
          issue_type: schema.maybe(
            schema.string({ minLength: 1, maxLength: ISSUE_TYPE_MAX_LENGTH })
          ),
        }),
      },
      options: { access: 'internal' },
      security: { authz: { requiredPrivileges: [apiPrivileges.writeAgentBuilder] } },
    },
    wrapHandler(async (_ctx, request, response) => {
      if (!isTemplatedConversationsEnabled()) {
        return response.notFound();
      }
      const [coreStart, startDeps] = await coreSetup.getStartServices();
      const { conversations, attachments } = getInternalServices();
      const conversationClient = await conversations.getScopedClient({ request });
      const conversation = await conversationClient.get(request.params.conversation_id);
      if (!conversation.template_id) {
        return response.badRequest({
          body: { message: 'Only a templated conversation can be pushed to an external incident.' },
        });
      }

      const actionsClient = await startDeps.actions.getActionsClientWithRequest(request);
      const connector = (await actionsClient.getAll()).find(
        (item) => item.id === request.body.connector_id
      );
      if (!connector || !isTemplatedConversationConnectorType(connector.actionTypeId)) {
        return response.badRequest({
          body: { message: 'Choose a Jira or cases webhook connector.' },
        });
      }

      const previous = readConnectorState(conversation);
      const metadata = conversation.metadata as Record<string, unknown> | undefined;
      const pushedAt = previous?.pushed_at ?? null;
      const newNames = (conversation.attachments ?? [])
        .filter(
          (item) =>
            item.active !== false &&
            !item.hidden &&
            item.type !== CONVERSATION_CONNECTOR_ATTACHMENT_TYPE
        )
        .filter((item) => {
          const createdAt = getLatestVersion(item)?.created_at;
          return !pushedAt || (createdAt !== undefined && createdAt > pushedAt);
        })
        .map((item) => item.description || item.type)
        .slice(0, 50);

      const pushParams = buildPushParams({
        connectorType: connector.actionTypeId,
        title: conversation.title || 'Conversation',
        description: metadataString(metadata, 'summary') ?? metadataString(metadata, 'description'),
        status: metadataString(metadata, 'status'),
        severity: metadataString(metadata, 'severity'),
        externalId: previous?.external_id ?? null,
        issueType: connector.actionTypeId === '.jira' ? (request.body.issue_type ?? 'Task') : null,
        comment: newNames.length > 0 ? `Attached: ${newNames.join(', ')}` : null,
        commentId: `push-${conversation.id}-${Date.now()}`,
      });

      const pushResult = await actionsClient.execute({
        actionId: connector.id,
        params: pushParams,
      });
      if (pushResult.status === 'error') {
        return response.customError({
          statusCode: 502,
          body: {
            message:
              pushResult.serviceMessage ?? pushResult.message ?? 'Push to the connector failed.',
          },
        });
      }

      const resultData =
        pushResult.data && typeof pushResult.data === 'object'
          ? (pushResult.data as { id?: unknown; url?: unknown })
          : {};
      const externalId =
        typeof resultData.id === 'string' ? resultData.id : (previous?.external_id ?? null);
      const externalUrl =
        typeof resultData.url === 'string' ? resultData.url : (previous?.external_url ?? null);
      const now = new Date().toISOString();
      const author = conversationClient.getAuthor();
      const nextState: ConnectorState = {
        connector_id: connector.id,
        connector_type: connector.actionTypeId,
        external_id: externalId,
        external_url: externalUrl,
        pushed_at: now,
        pushed_by: author?.username ?? null,
      };

      const attachmentClient = createAttachmentPublicClient({
        request,
        conversationsService: conversations,
        attachmentsService: attachments,
        coreStart,
        spaces: startDeps.spaces,
        source: 'http_api',
      });
      if (previous) {
        await attachmentClient.update({
          conversationId: conversation.id,
          attachmentId: CONVERSATION_CONNECTOR_ATTACHMENT_ID,
          data: nextState,
        });
      } else {
        await attachmentClient.create({
          conversationId: conversation.id,
          id: CONVERSATION_CONNECTOR_ATTACHMENT_ID,
          type: CONVERSATION_CONNECTOR_ATTACHMENT_TYPE,
          hidden: true,
          description: 'External incident',
          data: nextState,
        });
      }

      await conversationClient.addCustomEvents(
        {
          id: conversation.id,
          events: [
            {
              type: CONNECTOR_PUSHED_EVENT_TYPE,
              data: {
                connector_type: connector.actionTypeId,
                ...(externalUrl ? { external_url: externalUrl } : {}),
              },
            },
          ],
        },
        { source: 'http_api' }
      );

      return response.ok({ body: { connector: nextState } });
    })
  );
}
