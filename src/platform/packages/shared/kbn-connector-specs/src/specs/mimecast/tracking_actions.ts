/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { gatewayPost, vendorTime } from './client';
import type { DecodeUrlInput, GetMessageInfoInput, SearchMessagesInput } from './types';
import {
  DecodeUrlInputSchema,
  GetMessageInfoInputSchema,
  SearchMessagesInputSchema,
} from './types';

export const trackingActions: ConnectorSpec['actions'] = {
  searchMessages: {
    isTool: true,
    scope: 'read',
    description:
      'Search Mimecast message tracking. Give at least one of from, to, subject, senderIP or url; optional start (at most about 30 days ago) and end, route and status filters and a searchReason (audit text). Returns the first page of tracked messages; pass the id of a result to getMessageInfo. Cloud Gateway (MX based) accounts only.',
    input: SearchMessagesInputSchema,
    handler: async (ctx, input: SearchMessagesInput) =>
      gatewayPost(ctx, 'searchMessages', '/api/message-finder/search', {
        advancedTrackAndTraceOptions: {
          from: input.from,
          to: input.to,
          subject: input.subject,
          senderIP: input.senderIP,
          url: input.url,
        },
        start: vendorTime(input.start),
        end: vendorTime(input.end),
        route: input.route,
        status: input.status,
        searchReason: input.searchReason,
      }),
  },

  getMessageInfo: {
    isTool: true,
    scope: 'read',
    description:
      'Get Mimecast tracking detail for one tracked message id (from searchMessages): recipient, delivery and retention information, spam information and attachments with md5, sha256 and verdict. Cloud Gateway (MX based) accounts only.',
    input: GetMessageInfoInputSchema,
    handler: async (ctx, input: GetMessageInfoInput) =>
      gatewayPost(ctx, 'getMessageInfo', '/api/message-finder/get-message-info', {
        id: input.id,
      }),
  },

  decodeUrl: {
    isTool: true,
    scope: 'read',
    description:
      'Decode a Mimecast URL Protection rewritten link (for example https://protect-xx.mimecast.com/...) to its original URL. Returns url and success.',
    input: DecodeUrlInputSchema,
    handler: async (ctx, input: DecodeUrlInput) =>
      gatewayPost(ctx, 'decodeUrl', '/api/ttp/url/decode-url', { url: input.url }),
  },
};
