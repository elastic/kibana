/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { embedded, pingRequest, stringOrNull, userPath, withoutLinks } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import { readPage } from './list_page';
import type { DeleteMfaDeviceInput, ListMfaDevicesInput } from './types';
import { DeleteMfaDeviceInputSchema, ListMfaDevicesInputSchema } from './types';

type JsonObject = Record<string, unknown>;

const statusOf = (value: unknown): { status: string | null } => ({
  status: value && typeof value === 'object' ? stringOrNull((value as JsonObject).status) : null,
});

/** One MFA device; a block is only ever reported in block.status, never in status. */
const toDevice = (device: JsonObject) => ({
  id: stringOrNull(device.id),
  type: stringOrNull(device.type),
  status: stringOrNull(device.status),
  block: statusOf(device.block),
  lock: statusOf(device.lock),
  nickname: stringOrNull(device.nickname),
  displayName: stringOrNull(device.displayName),
  phone: stringOrNull(device.phone),
  email: stringOrNull(device.email),
  createdAt: stringOrNull(device.createdAt),
  updatedAt: stringOrNull(device.updatedAt),
});

/** Remembered browsers, which PingOne returns only with expand=accessingDevices. */
const accessingDevicesOf = (data: unknown): JsonObject[] => {
  const fromEmbedded = embedded(data, 'accessingDevices');
  if (fromEmbedded.length > 0) return fromEmbedded.map(withoutLinks);
  const top = (data as { accessingDevices?: unknown } | undefined)?.accessingDevices;
  return Array.isArray(top)
    ? top.filter((item): item is JsonObject => !!item && typeof item === 'object').map(withoutLinks)
    : [];
};

export const mfaActions: ConnectorSpec['actions'] = {
  listMfaDevices: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listMfaDevices,
    input: ListMfaDevicesInputSchema,
    handler: async (ctx, input: ListMfaDevicesInput) => {
      const page = await readPage(ctx, {
        action: 'listMfaDevices',
        path: `${userPath(ctx, input.userId)}/devices`,
        params: { expand: 'accessingDevices', limit: input.limit },
        nextLink: input.nextLink,
        notFound: `user ${input.userId}`,
      });
      return {
        userId: input.userId,
        next: page.next,
        count: page.count,
        size: page.size,
        devices: embedded(page.data, 'devices').map(toDevice),
        accessingDevices: accessingDevicesOf(page.data),
      };
    },
  },

  deleteMfaDevice: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteMfaDevice,
    input: DeleteMfaDeviceInputSchema,
    handler: async (ctx, input: DeleteMfaDeviceInput) => {
      // PingOne answers 204 with no body; a repeat delete gets PingOne's answer unchanged.
      await pingRequest(ctx, {
        action: 'deleteMfaDevice',
        method: 'DELETE',
        path: `${userPath(ctx, input.userId)}/devices/${encodeURIComponent(input.deviceId)}`,
        mutating: true,
        notFound: `user ${input.userId} or device ${input.deviceId}`,
      });
      return { userId: input.userId, deviceId: input.deviceId, deleted: true };
    },
  },
};
