/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { GRAPH_BASE, userUrl, withGraphError } from './client';
import {
  ListFoldersInputSchema,
  CreateFolderInputSchema,
  SendMessageInputSchema,
  ListMailboxesInputSchema,
  ListMailboxRulesInputSchema,
  GetMailboxRuleInputSchema,
  DisableMailboxRuleInputSchema,
  GraphCollectionOutputSchema,
} from './types';
import type {
  ListFoldersInput,
  CreateFolderInput,
  SendMessageInput,
  ListMailboxesInput,
  ListMailboxRulesInput,
  GetMailboxRuleInput,
  DisableMailboxRuleInput,
} from './types';

const rulesUrl = (mailbox: string): string => `${userUrl(mailbox)}/mailFolders/inbox/messageRules`;

const ruleUrl = (mailbox: string, ruleId: string): string =>
  `${rulesUrl(mailbox)}/${encodeURIComponent(ruleId)}`;

export const mailboxActions = {
  // https://learn.microsoft.com/en-us/graph/api/user-list-mailfolders
  listFolders: {
    isTool: true,
    scope: 'read',
    description:
      'List the top-level mail folders of an Exchange Online mailbox: id, displayName, parentFolderId, childFolderCount, totalItemCount, unreadItemCount and isHidden. Well-known names (inbox, junkemail, deleteditems, drafts, sentitems, archive) can be used instead of ids in other actions.',
    input: ListFoldersInputSchema,
    output: GraphCollectionOutputSchema,
    handler: async (ctx, input: ListFoldersInput) => {
      const response = await ctx.client
        .get(`${userUrl(input.mailbox)}/mailFolders`, {
          params: {
            $select:
              'id,displayName,parentFolderId,childFolderCount,totalItemCount,unreadItemCount,isHidden',
            $top: input.top,
            includeHiddenFolders: input.includeHidden ? 'true' : undefined,
          },
        })
        .catch(withGraphError);
      return response.data;
    },
  },

  // https://learn.microsoft.com/en-us/graph/api/user-post-mailfolders
  createFolder: {
    isTool: true,
    scope: 'write',
    description:
      'Create a top-level mail folder in an Exchange Online mailbox, for example Quarantine, to use as a move destination. Returns the new folder id and displayName. Fails with the Microsoft Graph error when a folder with that name already exists; use listFolders to find it.',
    input: CreateFolderInputSchema,
    handler: async (ctx, input: CreateFolderInput) => {
      const response = await ctx.client
        .post(`${userUrl(input.mailbox)}/mailFolders`, { displayName: input.displayName })
        .catch(withGraphError);
      return response.data;
    },
  },

  // https://learn.microsoft.com/en-us/graph/api/user-sendmail
  sendMessage: {
    isTool: false,
    scope: 'write',
    description:
      'Send an email from an Exchange Online mailbox to up to 50 recipients, with a subject and a text or HTML body. The message is saved to the Sent Items folder of the sender. Returns accepted: true when Microsoft Graph accepts the message for delivery, which does not prove delivery.',
    input: SendMessageInputSchema,
    output: lazySchema(() => z.object({ accepted: z.boolean() })),
    handler: async (ctx, input: SendMessageInput) => {
      await ctx.client
        .post(`${userUrl(input.mailbox)}/sendMail`, {
          message: {
            subject: input.subject,
            body: { contentType: input.contentType, content: input.body },
            toRecipients: input.to.map((address) => ({ emailAddress: { address } })),
          },
          saveToSentItems: true,
        })
        .catch(withGraphError);
      return { accepted: true };
    },
  },

  // https://learn.microsoft.com/en-us/graph/api/user-list
  listMailboxes: {
    isTool: true,
    scope: 'read',
    description:
      'List the users of the Microsoft 365 tenant that have an email address: id, displayName, mail, userPrincipalName and accountEnabled. Use the id or userPrincipalName as the mailbox of other actions. A user with an address can still have no Exchange Online mailbox; mailbox actions then fail with 404.',
    input: ListMailboxesInputSchema,
    output: GraphCollectionOutputSchema,
    handler: async (ctx, input: ListMailboxesInput) => {
      // `ne null` is an advanced query: it needs ConsistencyLevel: eventual and $count=true.
      const response = await ctx.client
        .get(`${GRAPH_BASE}/users`, {
          headers: { ConsistencyLevel: 'eventual' },
          params: {
            $filter: input.filter ? `mail ne null and (${input.filter})` : 'mail ne null',
            $count: true,
            $top: input.top,
            $select: 'id,displayName,mail,userPrincipalName,accountEnabled',
          },
        })
        .catch(withGraphError);
      return response.data;
    },
  },

  // https://learn.microsoft.com/en-us/graph/api/mailfolder-list-messagerules
  listMailboxRules: {
    isTool: true,
    scope: 'read',
    description:
      'List the inbox rules of an Exchange Online mailbox: id, displayName, sequence, isEnabled, hasError, isReadOnly, conditions, exceptions and actions (forwardTo, redirectTo, delete, moveToFolder and others). A rule that forwards mail outside the organization, or deletes or hides mail, is a common sign of a compromised mailbox.',
    input: ListMailboxRulesInputSchema,
    output: GraphCollectionOutputSchema,
    handler: async (ctx, input: ListMailboxRulesInput) => {
      const response = await ctx.client.get(rulesUrl(input.mailbox)).catch(withGraphError);
      return response.data;
    },
  },

  // https://learn.microsoft.com/en-us/graph/api/messagerule-get
  getMailboxRule: {
    isTool: true,
    scope: 'read',
    description:
      'Get one inbox rule of an Exchange Online mailbox by id: displayName, sequence, isEnabled, isReadOnly, conditions, exceptions and actions. Use listMailboxRules to find the id.',
    input: GetMailboxRuleInputSchema,
    handler: async (ctx, input: GetMailboxRuleInput) => {
      const response = await ctx.client
        .get(ruleUrl(input.mailbox, input.ruleId))
        .catch(withGraphError);
      return response.data;
    },
  },

  // https://learn.microsoft.com/en-us/graph/api/messagerule-update
  disableMailboxRule: {
    isTool: false,
    scope: 'destroy',
    description:
      'Disable one inbox rule of an Exchange Online mailbox without deleting it, so a suspicious forwarding or delete rule stops running. The connector cannot enable a rule again: if it was legitimate, the user turns it back on in Outlook, or an Exchange administrator runs Enable-InboxRule. Returns the rule id, displayName and isEnabled. A read-only rule cannot be changed.',
    input: DisableMailboxRuleInputSchema,
    handler: async (ctx, input: DisableMailboxRuleInput) => {
      const response = await ctx.client
        .patch(ruleUrl(input.mailbox, input.ruleId), { isEnabled: false })
        .catch(withGraphError);
      const { id, displayName, isEnabled } = response.data;
      return { id, displayName, isEnabled };
    },
  },
} satisfies ConnectorSpec['actions'];
