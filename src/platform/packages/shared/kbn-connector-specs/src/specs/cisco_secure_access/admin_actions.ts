/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { apiUrl, compact, objectOrEmpty } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  DisconnectVpnUserInput,
  ListDeviceCertificatesInput,
  ListVpnSessionsInput,
  RevokeDeviceTrustInput,
} from './types';
import {
  DisconnectVpnUserInputSchema,
  ListDeviceCertificatesInputSchema,
  ListVpnSessionsInputSchema,
  RevokeDeviceTrustInputSchema,
} from './types';

const VPN_CONNECTIONS_PATH = '/admin/v2/vpn/userConnections';
const ztnaUserPath = (userId: string): string =>
  `/admin/v2/ztna/users/${encodeURIComponent(userId)}`;

export const adminActions: ConnectorSpec['actions'] = {
  disconnectVpnUser: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.disconnectVpnUser,
    input: DisconnectVpnUserInputSchema,
    handler: async (ctx, input: DisconnectVpnUserInput) => {
      const response = await ctx.client.put(apiUrl(ctx, VPN_CONNECTIONS_PATH), {
        action: 'disconnect',
        usernames: input.usernames,
        ...compact({ profileName: input.profileName, region: input.vpnRegion }),
      });
      return { ...objectOrEmpty(response.data), partialFailure: response.status === 207 };
    },
  },

  listVpnSessions: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listVpnSessions,
    input: ListVpnSessionsInputSchema,
    handler: async (ctx, input: ListVpnSessionsInput) => {
      const { data } = await ctx.client.get(apiUrl(ctx, VPN_CONNECTIONS_PATH), {
        params: compact({
          limit: input.limit,
          offset: input.offset,
          // Secure Access takes the emails as one comma-separated value.
          usernames: input.usernames?.join(','),
        }),
      });
      return data;
    },
  },

  revokeDeviceTrust: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.revokeDeviceTrust,
    input: RevokeDeviceTrustInputSchema,
    handler: async (ctx, input: RevokeDeviceTrustInput) => {
      await ctx.client.delete(
        apiUrl(ctx, `${ztnaUserPath(input.userId)}/devices/${encodeURIComponent(input.deviceId)}`)
      );
      return { userId: input.userId, deviceId: input.deviceId, revoked: true };
    },
  },

  listDeviceCertificates: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listDeviceCertificates,
    input: ListDeviceCertificatesInputSchema,
    handler: async (ctx, input: ListDeviceCertificatesInput) => {
      const { data } = await ctx.client.get(
        apiUrl(ctx, `${ztnaUserPath(input.userId)}/deviceCertificates`)
      );
      return data;
    },
  },
};
