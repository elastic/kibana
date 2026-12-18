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
import type { ListBlockedSenderPoliciesInput, PermitOrBlockSenderInput } from './types';
import { ListBlockedSenderPoliciesInputSchema, PermitOrBlockSenderInputSchema } from './types';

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
