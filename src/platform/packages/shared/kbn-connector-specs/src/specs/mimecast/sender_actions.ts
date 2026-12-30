/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { gatewayPost, mimecastRequest } from './client';
import type {
  ListBlockedSenderPoliciesInput,
  PermitOrBlockSenderInput,
  RemoveManagedSenderInput,
} from './types';
import {
  ListBlockedSenderPoliciesInputSchema,
  PermitOrBlockSenderInputSchema,
  RemoveManagedSenderInputSchema,
} from './types';

interface BlockedSenderPolicies {
  policies?: unknown[];
  meta?: { nextPage?: string };
}

export const senderActions: ConnectorSpec['actions'] = {
  permitOrBlockSender: {
    isTool: false,
    scope: 'write',
    description:
      'Permit or block a sender (address or domain) for a recipient in Mimecast Managed Senders. action permit lets the sender bypass spam checks; block rejects its mail. to (the recipient address) is required. Returns the entry id, sender, to and type.',
    input: PermitOrBlockSenderInputSchema,
    handler: async (ctx, input: PermitOrBlockSenderInput) =>
      gatewayPost(ctx, 'permitOrBlockSender', '/api/managedsender/permit-or-block-sender', {
        sender: input.sender,
        to: input.to,
        action: input.action,
      }),
  },

  removeManagedSender: {
    isTool: false,
    scope: 'destroy',
    description:
      'Remove a sender (address or domain) from the Managed Senders entries of one recipient, to undo permitOrBlockSender. sender and to (the recipient address) are required. Returns sender, to and removed true. Mimecast answers with no body and its API 2.0 has no route that lists Managed Senders, so the removal cannot be read back.',
    input: RemoveManagedSenderInputSchema,
    handler: async (ctx, input: RemoveManagedSenderInput) => {
      await mimecastRequest(ctx, 'removeManagedSender', {
        method: 'post',
        url: `/email/cloud-gateway/v1/managed-senders/recipients/${encodeURIComponent(
          input.to
        )}/bulk-delete`,
        data: { ids: [input.sender] },
      });
      return { sender: input.sender, to: input.to, removed: true };
    },
  },

  listBlockedSenderPolicies: {
    isTool: true,
    scope: 'read',
    description:
      'List the Mimecast Cloud Gateway blocked-sender policies (id, description, option, from and to targets, validity window, enabled). It lists policies only, not the per-recipient permitted or blocked sender entries of Managed Senders: Mimecast API 2.0 has no route that lists those entries. One page per call (pageSize default 25, at most 100): pass nextPage back as pageToken.',
    input: ListBlockedSenderPoliciesInputSchema,
    handler: async (ctx, input: ListBlockedSenderPoliciesInput) => {
      const body = await mimecastRequest<BlockedSenderPolicies>(ctx, 'listBlockedSenderPolicies', {
        method: 'get',
        url: '/policy-management/cloud-gateway/v1/blocked-senders/policies',
        params: { pageSize: input.pageSize, pageToken: input.pageToken },
      });
      return { nextPage: body.meta?.nextPage ?? null, policies: body.policies ?? [] };
    },
  },
};
