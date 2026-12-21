/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { API_ORIGIN } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { SiemInput } from './types';
import { SiemInputSchema } from './types';

/** Reads one SIEM window as JSON; threatStatus is sent as one query key per value. */
const readSiem =
  (path: string) =>
  async (ctx: ActionContext, input: SiemInput): Promise<unknown> => {
    const { interval, sinceSeconds, sinceTime, threatType, threatStatus } = input;
    const { data } = await ctx.client.get(`${API_ORIGIN}/v2/siem/${path}`, {
      // The vendor default is syslog; JSON keeps an empty window a 200 with empty arrays.
      params: { format: 'JSON', interval, sinceSeconds, sinceTime, threatType, threatStatus },
      paramsSerializer: { indexes: null },
    });
    return data;
  };

export const siemActions: ConnectorSpec['actions'] = {
  fetchAllEvents: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.fetchAllEvents,
    input: SiemInputSchema,
    handler: readSiem('all'),
  },

  fetchDeliveredMessageEvents: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.fetchDeliveredMessageEvents,
    input: SiemInputSchema,
    handler: readSiem('messages/delivered'),
  },

  fetchBlockedMessageEvents: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.fetchBlockedMessageEvents,
    input: SiemInputSchema,
    handler: readSiem('messages/blocked'),
  },

  fetchPermittedClickEvents: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.fetchPermittedClickEvents,
    input: SiemInputSchema,
    handler: readSiem('clicks/permitted'),
  },

  fetchBlockedClickEvents: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.fetchBlockedClickEvents,
    input: SiemInputSchema,
    handler: readSiem('clicks/blocked'),
  },

  fetchIssues: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.fetchIssues,
    input: SiemInputSchema,
    handler: readSiem('issues'),
  },
};
