/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { fgRequest, toEnvelope } from './client';
import { BAN_VOLATILITY_NOTE } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import { BanIpInputSchema, UnbanIpInputSchema } from './quarantine_types';
import type { BanIpInput, UnbanIpInput } from './quarantine_types';

/**
 * The only two quarantine routes this connector knows. `clear_users` always carries an
 * explicit, non-empty address list, and the route that clears every ban is not referenced
 * anywhere in the connector, so a clear-everything request cannot be built.
 */
const ADD_USERS_PATH = '/monitor/user/banned/add_users';
const CLEAR_USERS_PATH = '/monitor/user/banned/clear_users';

export const quarantineActions: ConnectorSpec['actions'] = {
  banIp: {
    isTool: true,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.banIp,
    input: BanIpInputSchema,
    handler: async (ctx, input: BanIpInput) => {
      const response = await fgRequest(ctx, {
        action: 'banIp',
        method: 'POST',
        path: ADD_USERS_PATH,
        body: {
          ip_addresses: input.ipAddresses,
          ...(input.expiry !== undefined ? { expiry: input.expiry } : {}),
        },
        vdom: input.vdom,
      });
      return {
        banned: input.ipAddresses,
        count: input.ipAddresses.length,
        expiry: input.expiry ?? 0,
        note: BAN_VOLATILITY_NOTE,
        ...toEnvelope(response),
      };
    },
  },

  unbanIp: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.unbanIp,
    input: UnbanIpInputSchema,
    handler: async (ctx, input: UnbanIpInput) => {
      const response = await fgRequest(ctx, {
        action: 'unbanIp',
        method: 'POST',
        path: CLEAR_USERS_PATH,
        body: { ip_addresses: input.ipAddresses },
        vdom: input.vdom,
      });
      return {
        requested: input.ipAddresses,
        count: input.ipAddresses.length,
        // FortiOS does not document the fields of a ban entry, so the unit answer is passed
        // through as it came and no per-address outcome is invented. Read the remaining bans
        // back with listBannedIps.
        results: response.results ?? null,
        note: 'Addresses that were not banned are accepted: a ban may also have expired on its own.',
        ...toEnvelope(response),
      };
    },
  },
};
