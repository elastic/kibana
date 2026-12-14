/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { gatewayPost, paginationMeta, vendorTime } from './client';
import type {
  ListHeldMessagesInput,
  RejectHeldMessageInput,
  ReleaseHeldMessageInput,
} from './types';
import {
  ListHeldMessagesInputSchema,
  RejectHeldMessageInputSchema,
  ReleaseHeldMessageInputSchema,
} from './types';

interface HoldAnswer {
  data?: Array<{ id?: string; release?: boolean; reject?: boolean }>;
}

/**
 * HTTP 200 does not mean success (a non-empty fail[] is thrown by gatewayPost first). The request
 * carries one id, so a single data entry with release (reject) true is a success; with several
 * entries, the entry of the sent id must have it.
 */
const checkHoldResult = (
  action: string,
  flag: 'release' | 'reject',
  secureId: string,
  body: HoldAnswer
): HoldAnswer => {
  const entries = body.data;
  if (!entries?.length) {
    throw new Error(`Mimecast ${action} failed: Mimecast returned no result`);
  }
  const done =
    entries.length === 1
      ? entries[0]?.[flag] === true
      : entries.some((entry) => entry?.id === secureId && entry[flag] === true);
  if (!done) {
    throw new Error(
      `Mimecast ${action} failed: Mimecast did not ${flag} the message (it may be unknown, not held, or already handled)`
    );
  }
  return body;
};

export const heldMessageActions: ConnectorSpec['actions'] = {
  listHeldMessages: {
    isTool: true,
    scope: 'read',
    description:
      'List Mimecast held messages (the gateway hold queue) with hold reason, hold group, policy, sender, recipients, subject and the secure id (id) of each message. admin true lists the whole account; otherwise give mailbox. Optional time window, searchBy and filterBy. One page per call (pageSize default 25, at most 100): pass meta.pagination.next back as pageToken. Cloud Gateway (MX based) accounts only.',
    input: ListHeldMessagesInputSchema,
    handler: async (ctx, input: ListHeldMessagesInput) =>
      gatewayPost(
        ctx,
        'listHeldMessages',
        '/api/gateway/find-held-messages',
        {
          admin: input.admin,
          mailbox: input.mailbox,
          start: vendorTime(input.start),
          end: vendorTime(input.end),
          searchBy: input.searchBy,
          filterBy: input.filterBy,
        },
        paginationMeta(input.pageSize, input.pageToken)
      ),
  },

  releaseHeldMessage: {
    isTool: false,
    scope: 'write',
    description:
      'Release one Mimecast held message to its recipients, by its secure id (id from listHeldMessages). Returns an error when Mimecast does not report the message as released (it may be unknown, not held, or already handled). Cannot be undone. Cloud Gateway (MX based) accounts only.',
    input: ReleaseHeldMessageInputSchema,
    handler: async (ctx, input: ReleaseHeldMessageInput) =>
      checkHoldResult(
        'releaseHeldMessage',
        'release',
        input.secureId,
        await gatewayPost<HoldAnswer>(ctx, 'releaseHeldMessage', '/api/gateway/hold-release', {
          id: input.secureId,
        })
      ),
  },

  rejectHeldMessage: {
    isTool: false,
    scope: 'destroy',
    description:
      'Reject one Mimecast held message so it is not delivered, by its secure id (id from listHeldMessages). Optional reasonType, message (rejection message returned to the sender) and notify (deliver a rejection notification to the sender, default false). Returns an error when Mimecast does not report the message as rejected (it may be unknown, not held, or already handled). Cannot be undone. Cloud Gateway (MX based) accounts only.',
    input: RejectHeldMessageInputSchema,
    handler: async (ctx, input: RejectHeldMessageInput) =>
      checkHoldResult(
        'rejectHeldMessage',
        'reject',
        input.secureId,
        await gatewayPost<HoldAnswer>(ctx, 'rejectHeldMessage', '/api/gateway/hold-reject', {
          ids: [input.secureId],
          reasonType: input.reasonType,
          message: input.message,
          notify: input.notify,
        })
      ),
  },
};
