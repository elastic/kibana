/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { getPage, userUrl, withGraphError } from './client';
import {
  SearchMessagesInputSchema,
  ListMessagesInputSchema,
  GetMessageInputSchema,
  GetMessageAsEmlInputSchema,
  ListAttachmentsInputSchema,
  GetAttachmentInputSchema,
  MoveMessageInputSchema,
  DeleteMessageInputSchema,
  UpdateMessageStatusInputSchema,
  ReportMessageInputSchema,
  GraphCollectionOutputSchema,
  MessageOutputSchema,
  ReportMessageOutputSchema,
} from './types';
import type {
  SearchMessagesInput,
  ListMessagesInput,
  GetMessageInput,
  GetMessageAsEmlInput,
  ListAttachmentsInput,
  GetAttachmentInput,
  MoveMessageInput,
  DeleteMessageInput,
  UpdateMessageStatusInput,
  ReportMessageInput,
} from './types';

const LIST_SELECT =
  'id,subject,from,toRecipients,receivedDateTime,sentDateTime,isRead,hasAttachments,bodyPreview,conversationId,importance,webLink,parentFolderId,internetMessageId';

const GET_SELECT =
  'id,subject,from,sender,toRecipients,ccRecipients,bccRecipients,replyTo,receivedDateTime,sentDateTime,isRead,hasAttachments,body,bodyPreview,conversationId,importance,webLink,internetMessageId,internetMessageHeaders,parentFolderId,flag';

interface GraphMessage {
  id: string;
  subject?: string;
  from?: unknown;
  receivedDateTime?: string;
  parentFolderId?: string;
  internetMessageId?: string;
}

/** The fields of a moved or reported message that later steps need, without its body. */
const summarize = ({
  id,
  subject,
  from,
  receivedDateTime,
  parentFolderId,
  internetMessageId,
}: GraphMessage) => ({
  id,
  subject,
  from,
  receivedDateTime,
  parentFolderId,
  internetMessageId,
});

const MESSAGES = /\/messages$/;
const ATTACHMENTS = /\/attachments$/;

const messageUrl = (mailbox: string, messageId: string): string =>
  `${userUrl(mailbox)}/messages/${encodeURIComponent(messageId)}`;

const messagesUrl = (mailbox: string, folderId?: string): string =>
  folderId
    ? `${userUrl(mailbox)}/mailFolders/${encodeURIComponent(folderId)}/messages`
    : `${userUrl(mailbox)}/messages`;

const moveTo = async (
  ctx: ActionContext,
  mailbox: string,
  messageId: string,
  destinationId: string
) => {
  const response = await ctx.client
    .post(`${messageUrl(mailbox, messageId)}/move`, { destinationId })
    .catch(withGraphError);
  return summarize(response.data);
};

export const messageActions = {
  // https://learn.microsoft.com/en-us/graph/search-query-parameter#using-search-on-message-collections
  searchMessages: {
    isTool: true,
    scope: 'read',
    description:
      'Search one Exchange Online mailbox with a KQL keyword query, for example from:attacker@evil.com or subject:invoice. Optionally limit the search to one folder. Returns message metadata (id, subject, from, receivedDateTime, parentFolderId, internetMessageId), at most 1,000 results in total. Use getMessage with an id from the results to read the full message.',
    input: SearchMessagesInputSchema,
    output: GraphCollectionOutputSchema,
    handler: async (ctx, input: SearchMessagesInput) => {
      return getPage(
        ctx,
        messagesUrl(input.mailbox, input.folderId),
        {
          params: {
            $search: `"${input.query.replace(/"/g, '\\"')}"`,
            $top: input.top,
            $select: LIST_SELECT,
          },
        },
        input.nextLink,
        MESSAGES
      );
    },
  },

  // https://learn.microsoft.com/en-us/graph/api/user-list-messages
  listMessages: {
    isTool: true,
    scope: 'read',
    description:
      'List messages of an Exchange Online mailbox, or of one folder of it, with an optional OData filter and sort order. Without a folder, messages of all folders are returned. Returns message metadata; use getMessage for the full body and headers. Use searchMessages for keyword queries.',
    input: ListMessagesInputSchema,
    output: GraphCollectionOutputSchema,
    handler: async (ctx, input: ListMessagesInput) => {
      // A default $orderby next to a filter on other properties fails with InefficientFilter.
      const orderby = input.orderby || (input.filter ? undefined : 'receivedDateTime desc');
      return getPage(
        ctx,
        messagesUrl(input.mailbox, input.folderId),
        {
          params: {
            $select: LIST_SELECT,
            $top: input.top,
            ...(input.filter && { $filter: input.filter }),
            ...(orderby && { $orderby: orderby }),
          },
        },
        input.nextLink,
        MESSAGES
      );
    },
  },

  // https://learn.microsoft.com/en-us/graph/api/message-get
  getMessage: {
    isTool: true,
    scope: 'read',
    description:
      'Get one message of an Exchange Online mailbox by id: sender, recipients (to, cc, bcc, replyTo), Internet message headers (Received, Authentication-Results), the body, flag, read state and parentFolderId. Use searchMessages or listMessages to find the id.',
    input: GetMessageInputSchema,
    output: MessageOutputSchema,
    handler: async (ctx, input: GetMessageInput) => {
      const response = await ctx.client
        .get(messageUrl(input.mailbox, input.messageId), { params: { $select: GET_SELECT } })
        .catch(withGraphError);
      return response.data;
    },
  },

  // https://learn.microsoft.com/en-us/graph/api/message-get#example-4-get-mime-content
  getMessageAsEml: {
    isTool: true,
    scope: 'read',
    description:
      'Export one message of an Exchange Online mailbox as its raw MIME content (.eml text), for a case attachment or header analysis. Returns eml. WARNING: the content can be large and responses above the Kibana response size limit fail; only call this when you have a plan to process the raw message, and use getMessage for parsed fields.',
    input: GetMessageAsEmlInputSchema,
    output: lazySchema(() => z.object({ eml: z.string().describe('Raw MIME content') })),
    handler: async (ctx, input: GetMessageAsEmlInput) => {
      const response = await ctx.client
        .get(`${messageUrl(input.mailbox, input.messageId)}/$value`, { responseType: 'text' })
        .catch(withGraphError);
      return { eml: response.data };
    },
  },

  // https://learn.microsoft.com/en-us/graph/api/message-list-attachments
  listAttachments: {
    isTool: true,
    scope: 'read',
    description:
      'List the attachments of one message: id, name, contentType, size in bytes, isInline and the attachment kind (@odata.type: fileAttachment, itemAttachment or referenceAttachment). Content is not included; use getAttachment for one attachment.',
    input: ListAttachmentsInputSchema,
    output: GraphCollectionOutputSchema,
    handler: async (ctx, input: ListAttachmentsInput) => {
      return getPage(
        ctx,
        `${messageUrl(input.mailbox, input.messageId)}/attachments`,
        { params: { $select: 'id,name,contentType,size,isInline,lastModifiedDateTime' } },
        input.nextLink,
        ATTACHMENTS
      );
    },
  },

  // https://learn.microsoft.com/en-us/graph/api/attachment-get
  getAttachment: {
    isTool: true,
    scope: 'read',
    description:
      'Get one attachment of a message. A file attachment returns its content as base64 in contentBytes with name, contentType and size. Set expandItem to true to return the attached message, contact or event of an item attachment. WARNING: contentBytes can be large; only call this when you have a plan to process the content (for example an Elasticsearch ingest pipeline attachment processor), and call listAttachments first to check the size, as large responses fail.',
    input: GetAttachmentInputSchema,
    handler: async (ctx, input: GetAttachmentInput) => {
      const url = `${messageUrl(input.mailbox, input.messageId)}/attachments/${encodeURIComponent(
        input.attachmentId
      )}`;
      const response = await ctx.client
        .get(url, {
          params: input.expandItem ? { $expand: 'microsoft.graph.itemattachment/item' } : undefined,
        })
        .catch(withGraphError);
      return response.data;
    },
  },

  // https://learn.microsoft.com/en-us/graph/api/message-move
  moveMessage: {
    isTool: true,
    scope: 'destroy',
    description:
      'Move one message of an Exchange Online mailbox to another folder: a folder id from listFolders or a well-known name (junkemail, deleteditems, archive, inbox). Returns the moved message; its id is new and the old id no longer works, so use the returned id for later actions.',
    input: MoveMessageInputSchema,
    output: MessageOutputSchema,
    handler: async (ctx, input: MoveMessageInput) =>
      moveTo(ctx, input.mailbox, input.messageId, input.destinationId),
  },

  // https://learn.microsoft.com/en-us/graph/api/message-move
  deleteMessage: {
    isTool: false,
    scope: 'destroy',
    description:
      'Soft-delete one message of an Exchange Online mailbox by moving it to Deleted Items. The message stays recoverable; the connector never deletes permanently. Returns the moved message with its new id.',
    input: DeleteMessageInputSchema,
    output: MessageOutputSchema,
    handler: async (ctx, input: DeleteMessageInput) =>
      moveTo(ctx, input.mailbox, input.messageId, 'deleteditems'),
  },

  // https://learn.microsoft.com/en-us/graph/api/message-update
  updateMessageStatus: {
    isTool: true,
    scope: 'destroy',
    description:
      'Set the read state, the flag, or both, of one message of an Exchange Online mailbox. Returns the message id, isRead and flag.',
    input: UpdateMessageStatusInputSchema,
    handler: async (ctx, input: UpdateMessageStatusInput) => {
      const response = await ctx.client
        .patch(messageUrl(input.mailbox, input.messageId), {
          ...(input.isRead !== undefined && { isRead: input.isRead }),
          ...(input.flagStatus && { flag: { flagStatus: input.flagStatus } }),
        })
        .catch(withGraphError);
      const { id, isRead, flag } = response.data;
      return { id, isRead, flag };
    },
  },

  // https://learn.microsoft.com/en-us/graph/api/message-reportmessage
  reportMessage: {
    isTool: false,
    scope: 'destroy',
    description:
      'Report one message of an Exchange Online mailbox to Microsoft as phish, junk or notJunk, which trains mail filtering. With moveMessage true the message is also moved and gets a new id, which the result does not include: find the moved message with listMessages, folderId junkemail (phish, junk) or inbox (notJunk), and the filter internetMessageId eq \'<internetMessageId>\'. A report cannot be withdrawn. Returns the Microsoft Graph result, for example properties [{ key: "Status", value: "Success" }].',
    input: ReportMessageInputSchema,
    output: ReportMessageOutputSchema,
    handler: async (ctx, input: ReportMessageInput) => {
      const response = await ctx.client
        .post(`${messageUrl(input.mailbox, input.messageId)}/reportMessage`, {
          ReportAction: input.reportAction,
          IsMessageMoveRequested: input.moveMessage,
        })
        .catch(withGraphError);
      return response.data;
    },
  },
} satisfies ConnectorSpec['actions'];
