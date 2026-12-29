/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import mimeTypes from 'mime-types';
import { schema } from '@kbn/config-schema';
import { CONVERSATION_ID_MAX_LENGTH } from '@kbn/agent-builder-common';
import { getFileUploaderCandidate } from '@kbn/agent-builder-server/attachments';
import type { RouteDependencies } from '../types';
import { getHandlerWrapper } from '../wrap_handler';
import { apiPrivileges } from '../../../common/features';
import { chatFileRoutePath } from '../../../common/chat_files';
import { getReadableChatFile } from '../../services/attachments/get_readable_chat_file';

/**
 * The name to save the file as. Files keeps the extension apart from the name, but a name the
 * browser uploaded already ends with it, maybe in another spelling (`.jpg` for `jpeg`).
 */
const getDownloadName = ({
  name,
  mimeType,
  extension,
}: {
  name: string;
  mimeType?: string;
  extension?: string;
}): string => {
  if (!extension) {
    return name;
  }
  const knownExtensions = [extension, ...((mimeType && mimeTypes.extensions[mimeType]) || [])];
  const lowerName = name.toLowerCase();
  return knownExtensions.some((known) => lowerName.endsWith(`.${known.toLowerCase()}`))
    ? name
    : `${name}.${extension}`;
};

export function registerChatFileRoutes({
  router,
  coreSetup,
  getInternalServices,
  logger,
}: RouteDependencies) {
  const wrapHandler = getHandlerWrapper({ logger });

  router.get(
    {
      path: chatFileRoutePath,
      validate: {
        params: schema.object({
          file_id: schema.savedObjectId(),
        }),
        query: schema.object({
          conversation_id: schema.maybe(schema.string({ maxLength: CONVERSATION_ID_MAX_LENGTH })),
        }),
      },
      options: { access: 'internal' },
      security: {
        authz: { requiredPrivileges: [apiPrivileges.readAgentBuilder] },
      },
    },
    wrapHandler(async (ctx, request, response) => {
      const [coreStart, { files }] = await coreSetup.getStartServices();
      const { conversations } = getInternalServices();

      // Resolved before the file is read, so a failed lookup looks the same for every file id.
      const user = await getFileUploaderCandidate({
        request,
        security: coreStart.security,
        esClient: coreStart.elasticsearch.client.asScoped(request).asCurrentUser,
      });

      const file = await getReadableChatFile({
        fileId: request.params.file_id,
        conversationId: request.query.conversation_id,
        fileService: files.fileServiceFactory.asScoped(request),
        getConversationClient: () => conversations.getScopedClient({ request }),
        user,
      });

      // The same answer for "missing" and "not allowed", so a denied user can't tell it exists.
      if (!file) {
        return response.notFound({ body: { message: 'File not found' } });
      }

      return response.file({
        body: await file.downloadContent(),
        filename: getDownloadName(file.data),
        fileContentType: file.data.mimeType ?? 'application/octet-stream',
        // Access can change, so a browser must not keep the file.
        headers: { 'cache-control': 'private, no-store' },
      });
    })
  );
}
