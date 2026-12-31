/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

// Microsoft Graph message, folder and attachment IDs are opaque base64 strings; attachment
// IDs embed the message ID, so they routinely exceed 300 characters.
const MAX_ID_LENGTH = 1024;
const MAX_MAILBOX_LENGTH = 320;
const MAX_RULE_ID_LENGTH = 256;
const MAX_FILTER_LENGTH = 1000;
const MAX_PAGE_SIZE = 1000;
const MAX_NEXT_LINK_LENGTH = 4096;
// GET /users accepts $top up to 999.
const MAX_USERS_PAGE_SIZE = 999;
export const MAX_RECIPIENTS = 50;

/** An ID that goes into one URL path segment: trimmed, not empty, never a dot segment. */
const pathId = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => value !== '.' && value !== '..', { message: 'must not be . or ..' });

const mailbox = () =>
  pathId(MAX_MAILBOX_LENGTH).describe(
    "Mailbox to act on: the user's object ID (GUID) or user principal name, for example analyst@contoso.com."
  );

const messageId = () =>
  pathId(MAX_ID_LENGTH).describe(
    'Message ID from searchMessages or listMessages. The ID changes when the message moves to another folder; use the ID returned by the move.'
  );

const top = (max: number, defaultValue: number) =>
  z
    .number()
    .int()
    .min(1)
    .max(max)
    .default(defaultValue)
    .describe(`Page size (1-${max}, default ${defaultValue}).`);

const nextLink = () =>
  z
    .string()
    .trim()
    .min(1)
    .max(MAX_NEXT_LINK_LENGTH)
    .optional()
    .describe(
      'The @odata.nextLink of the previous page of this action, to get the next page. Send it with the same other inputs.'
    );

const MessageInputSchema = lazySchema(() =>
  z.object({ mailbox: mailbox(), messageId: messageId() })
);

// =============================================================================
// Messages
// =============================================================================

export const SearchMessagesInputSchema = lazySchema(() =>
  z.object({
    mailbox: mailbox(),
    query: z
      .string()
      .trim()
      .min(1)
      .max(MAX_FILTER_LENGTH)
      .describe(
        'KQL search text, for example from:attacker@evil.com, subject:invoice or "reset your password". Searchable properties include from, to, subject, body, attachment, hasAttachments, received and sent.'
      ),
    folderId: pathId(MAX_ID_LENGTH)
      .optional()
      .describe(
        'Folder to search in: a folder ID from listFolders or a well-known name such as inbox or junkemail. Omit to search the whole mailbox.'
      ),
    top: top(MAX_PAGE_SIZE, 10),
    nextLink: nextLink(),
  })
);
export type SearchMessagesInput = z.infer<typeof SearchMessagesInputSchema>;

export const ListMessagesInputSchema = lazySchema(() =>
  z.object({
    mailbox: mailbox(),
    folderId: pathId(MAX_ID_LENGTH)
      .optional()
      .describe(
        'Folder ID from listFolders, or a well-known name: inbox, junkemail, deleteditems, drafts, sentitems, archive. Omit to list messages of all folders.'
      ),
    filter: z
      .string()
      .trim()
      .max(MAX_FILTER_LENGTH)
      .optional()
      .describe(
        "OData $filter, for example from/emailAddress/address eq 'attacker@evil.com' and receivedDateTime ge 2026-01-01T00:00:00Z."
      ),
    orderby: z
      .string()
      .trim()
      .max(200)
      .optional()
      .describe(
        'OData $orderby, for example receivedDateTime desc (the default when neither filter nor orderby is given). Every property in orderby must also appear in filter, in the same order and before any other property.'
      ),
    top: top(MAX_PAGE_SIZE, 10),
    nextLink: nextLink(),
  })
);
export type ListMessagesInput = z.infer<typeof ListMessagesInputSchema>;

export const GetMessageInputSchema = MessageInputSchema;
export type GetMessageInput = z.infer<typeof GetMessageInputSchema>;

export const GetMessageAsEmlInputSchema = MessageInputSchema;
export type GetMessageAsEmlInput = z.infer<typeof GetMessageAsEmlInputSchema>;

export const ListAttachmentsInputSchema = lazySchema(() =>
  z.object({ mailbox: mailbox(), messageId: messageId(), nextLink: nextLink() })
);
export type ListAttachmentsInput = z.infer<typeof ListAttachmentsInputSchema>;

export const GetAttachmentInputSchema = lazySchema(() =>
  z.object({
    mailbox: mailbox(),
    messageId: messageId(),
    attachmentId: pathId(MAX_ID_LENGTH).describe('Attachment ID from listAttachments.'),
    expandItem: z
      .boolean()
      .default(false)
      .describe(
        'Set to true to return the attached message, contact or event of an item attachment.'
      ),
  })
);
export type GetAttachmentInput = z.infer<typeof GetAttachmentInputSchema>;

export const MoveMessageInputSchema = lazySchema(() =>
  z.strictObject({
    mailbox: mailbox(),
    messageId: messageId(),
    destinationId: z
      .string()
      .trim()
      .min(1)
      .max(MAX_ID_LENGTH)
      .describe(
        'Destination folder ID from listFolders, or a well-known name: junkemail, deleteditems, archive, inbox.'
      ),
  })
);
export type MoveMessageInput = z.infer<typeof MoveMessageInputSchema>;

export const DeleteMessageInputSchema = lazySchema(() =>
  z.strictObject({ mailbox: mailbox(), messageId: messageId() })
);
export type DeleteMessageInput = z.infer<typeof DeleteMessageInputSchema>;

export const UpdateMessageStatusInputSchema = lazySchema(() =>
  z
    .strictObject({
      mailbox: mailbox(),
      messageId: messageId(),
      isRead: z.boolean().optional().describe('true marks the message read, false unread.'),
      flagStatus: z
        .enum(['notFlagged', 'flagged', 'complete'])
        .optional()
        .describe('Flag status: notFlagged, flagged or complete.'),
    })
    .refine((input) => input.isRead !== undefined || input.flagStatus !== undefined, {
      message: 'updateMessageStatus needs isRead, flagStatus or both',
    })
);
export type UpdateMessageStatusInput = z.infer<typeof UpdateMessageStatusInputSchema>;

export const ReportMessageInputSchema = lazySchema(() =>
  z.strictObject({
    mailbox: mailbox(),
    messageId: messageId(),
    reportAction: z
      .enum(['phish', 'junk', 'notJunk'])
      .describe('What to report the message as: phish, junk or notJunk.'),
    moveMessage: z
      .boolean()
      .default(false)
      .describe(
        "Also move the message: junk and phish to Junk Email, notJunk to Inbox. The moved message gets a new ID, which the result does not include; find it with listMessages, folderId junkemail (phish, junk) or inbox (notJunk), and the filter internetMessageId eq '<internetMessageId>'."
      ),
  })
);
export type ReportMessageInput = z.infer<typeof ReportMessageInputSchema>;

// =============================================================================
// Folders, mail and mailboxes
// =============================================================================

export const ListFoldersInputSchema = lazySchema(() =>
  z.object({
    mailbox: mailbox(),
    includeHidden: z.boolean().default(false).describe('Set to true to include hidden folders.'),
    top: top(MAX_PAGE_SIZE, 10),
    nextLink: nextLink(),
  })
);
export type ListFoldersInput = z.infer<typeof ListFoldersInputSchema>;

export const CreateFolderInputSchema = lazySchema(() =>
  z.strictObject({
    mailbox: mailbox(),
    displayName: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .describe('Name of the new top-level folder, for example Quarantine.'),
  })
);
export type CreateFolderInput = z.infer<typeof CreateFolderInputSchema>;

export const SendMessageInputSchema = lazySchema(() =>
  z.strictObject({
    mailbox: pathId(MAX_MAILBOX_LENGTH).describe(
      "Sending mailbox: the user's object ID (GUID) or user principal name."
    ),
    to: z
      .array(z.email().max(MAX_MAILBOX_LENGTH))
      .min(1)
      .max(MAX_RECIPIENTS)
      .describe(`Recipient email addresses (1-${MAX_RECIPIENTS}).`),
    subject: z.string().max(998).describe('Subject.'),
    body: z.string().max(100000).describe('Body text, or HTML when contentType is html.'),
    contentType: z
      .enum(['text', 'html'])
      .default('text')
      .describe('Body format: text (default) or html.'),
  })
);
export type SendMessageInput = z.infer<typeof SendMessageInputSchema>;

export const ListMailboxesInputSchema = lazySchema(() =>
  z.object({
    filter: z
      .string()
      .trim()
      .max(MAX_FILTER_LENGTH)
      .optional()
      .describe(
        "Extra OData filter, combined as mail ne null and (filter). Example: endsWith(mail,'@contoso.com')."
      ),
    top: top(MAX_USERS_PAGE_SIZE, 100),
    nextLink: nextLink(),
  })
);
export type ListMailboxesInput = z.infer<typeof ListMailboxesInputSchema>;

export const ListMailboxRulesInputSchema = lazySchema(() =>
  z.object({ mailbox: mailbox(), nextLink: nextLink() })
);
export type ListMailboxRulesInput = z.infer<typeof ListMailboxRulesInputSchema>;

export const GetMailboxRuleInputSchema = lazySchema(() =>
  z.object({
    mailbox: mailbox(),
    ruleId: pathId(MAX_RULE_ID_LENGTH).describe(
      'Inbox rule ID from listMailboxRules, for example AQAAAJ5dZqA=.'
    ),
  })
);
export type GetMailboxRuleInput = z.infer<typeof GetMailboxRuleInputSchema>;

export const DisableMailboxRuleInputSchema = lazySchema(() =>
  z.strictObject({
    mailbox: mailbox(),
    ruleId: pathId(MAX_RULE_ID_LENGTH).describe('Inbox rule ID from listMailboxRules.'),
  })
);
export type DisableMailboxRuleInput = z.infer<typeof DisableMailboxRuleInputSchema>;

// =============================================================================
// Action output schemas
// =============================================================================

export const GraphCollectionOutputSchema = lazySchema(() =>
  z.object({
    value: z.array(z.any()).describe('Items of this page'),
    '@odata.nextLink': z.string().optional().describe('Present when more items exist'),
    '@odata.count': z.number().optional().describe('Total number of matching items'),
  })
);

const RecipientSchema = lazySchema(() =>
  z.object({ emailAddress: z.object({ name: z.string().optional(), address: z.string() }) })
);

export const ReportMessageOutputSchema = lazySchema(() =>
  z.looseObject({
    properties: z
      .array(z.object({ key: z.string(), value: z.string() }))
      .optional()
      .describe('Result of the report, for example [{ key: "Status", value: "Success" }]'),
  })
);

export const MessageOutputSchema = lazySchema(() =>
  z.looseObject({
    id: z.string(),
    subject: z.string().optional(),
    from: RecipientSchema.optional(),
    receivedDateTime: z.string().optional(),
    parentFolderId: z.string().optional(),
    internetMessageId: z.string().optional(),
  })
);
