/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import type { JsonObject } from './client';
import { fmcRequest, idSegment, withoutLinks } from './client';
import { DEFAULT_DNS_RESOLUTION, NETWORK_OBJECT_TYPES } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  AddToNetworkGroupInput,
  CreateNetworkObjectInput,
  GetNetworkGroupInput,
  GetNetworkObjectInput,
  RemoveFromNetworkGroupInput,
} from './types';
import {
  AddToNetworkGroupInputSchema,
  CreateNetworkObjectInputSchema,
  GetNetworkGroupInputSchema,
  GetNetworkObjectInputSchema,
  RemoveFromNetworkGroupInputSchema,
  literalType,
} from './types';

interface GroupMember {
  id: string;
  type: string;
  name?: string;
}

interface GroupLiteral {
  type: string;
  value: string;
}

interface NetworkGroup {
  id: string;
  name: string;
  description?: string;
  overridable?: boolean;
  objects: GroupMember[];
  literals: GroupLiteral[];
  /** Which member lists FMC returned, so an emptied list is still sent to clear it. */
  hadObjects: boolean;
  hadLiterals: boolean;
}

const asList = (value: unknown): JsonObject[] =>
  Array.isArray(value)
    ? value.filter((item): item is JsonObject => !!item && typeof item === 'object')
    : [];

const toGroup = (data: unknown, groupId: string): NetworkGroup => {
  const body = withoutLinks(data);
  return {
    id: typeof body.id === 'string' ? body.id : groupId,
    name: typeof body.name === 'string' ? body.name : '',
    description: typeof body.description === 'string' ? body.description : undefined,
    overridable: typeof body.overridable === 'boolean' ? body.overridable : undefined,
    objects: asList(body.objects).map((item) => ({
      id: String(item.id ?? ''),
      type: String(item.type ?? ''),
      ...(typeof item.name === 'string' ? { name: item.name } : {}),
    })),
    literals: asList(body.literals).map((item) => ({
      type: String(item.type ?? ''),
      value: String(item.value ?? ''),
    })),
    hadObjects: Array.isArray(body.objects),
    hadLiterals: Array.isArray(body.literals),
  };
};

const groupPath = (groupId: string) => `/object/networkgroups/${idSegment(groupId)}`;

const readGroup = async (
  ctx: ActionContext,
  action: string,
  groupId: string,
  domainUUID?: string
): Promise<NetworkGroup> =>
  toGroup(
    await fmcRequest(ctx, { action, method: 'GET', path: groupPath(groupId), domainUUID }),
    groupId
  );

/** Writes the whole group back (FMC has no PATCH and no ETag for network groups). */
const writeGroup = async (
  ctx: ActionContext,
  action: string,
  group: NetworkGroup,
  domainUUID?: string
): Promise<NetworkGroup> => {
  const body = {
    id: group.id,
    name: group.name,
    type: 'NetworkGroup',
    ...(group.objects.length > 0 || group.hadObjects
      ? { objects: group.objects.map(({ id, type }) => ({ id, type })) }
      : {}),
    ...(group.literals.length > 0 || group.hadLiterals ? { literals: group.literals } : {}),
    ...(group.description !== undefined ? { description: group.description } : {}),
    ...(group.overridable !== undefined ? { overridable: group.overridable } : {}),
  };
  const data = await fmcRequest(ctx, {
    action,
    method: 'PUT',
    path: groupPath(group.id),
    domainUUID,
    data: body,
  });
  return data && typeof data === 'object' && 'id' in data ? toGroup(data, group.id) : group;
};

const sameId = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * One spelling of a literal for comparing members: an address equals its /32 (IPv4) or /128
 * (IPv6) form, and an IPv6 address is compared in its compressed lower-case form.
 */
const canonicalLiteral = (value: string): string => {
  const [address, ...rest] = value.trim().split('/');
  const prefix = rest.length > 0 ? rest.join('/') : undefined;
  const isV6 = address.includes(':');
  const host =
    isV6 && URL.canParse(`http://[${address}]`)
      ? new URL(`http://[${address}]`).hostname.slice(1, -1)
      : address.toLowerCase();
  return prefix === undefined || Number(prefix) === (isV6 ? 128 : 32) ? host : `${host}/${prefix}`;
};

const sameLiteral = (a: string, b: string) => canonicalLiteral(a) === canonicalLiteral(b);

const groupResult = ({ id, name, objects, literals }: NetworkGroup) => ({
  id,
  name,
  objects,
  literals,
});

export const objectActions: ConnectorSpec['actions'] = {
  getNetworkObject: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getNetworkObject,
    input: GetNetworkObjectInputSchema,
    handler: async (ctx, input: GetNetworkObjectInput) => {
      const { collection } = NETWORK_OBJECT_TYPES[input.objectType];
      const data = await fmcRequest(ctx, {
        action: 'getNetworkObject',
        method: 'GET',
        path: `/object/${collection}/${idSegment(input.objectId)}`,
        domainUUID: input.domainUUID,
      });
      return withoutLinks(data);
    },
  },

  getNetworkGroup: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getNetworkGroup,
    input: GetNetworkGroupInputSchema,
    handler: async (ctx, input: GetNetworkGroupInput) => {
      const group = await readGroup(ctx, 'getNetworkGroup', input.groupId, input.domainUUID);
      return {
        ...groupResult(group),
        description: group.description ?? null,
        overridable: group.overridable ?? null,
      };
    },
  },

  createNetworkObject: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.createNetworkObject,
    input: CreateNetworkObjectInputSchema,
    handler: async (ctx, input: CreateNetworkObjectInput) => {
      const { collection, type } = NETWORK_OBJECT_TYPES[input.objectType];
      const body = {
        type,
        name: input.name,
        value: input.value,
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.objectType === 'fqdn'
          ? { dnsResolution: input.dnsResolution ?? DEFAULT_DNS_RESOLUTION }
          : {}),
        ...(input.overridable !== undefined ? { overridable: input.overridable } : {}),
      };
      const data = await fmcRequest(ctx, {
        action: 'createNetworkObject',
        method: 'POST',
        path: `/object/${collection}`,
        domainUUID: input.domainUUID,
        data: body,
      });
      return withoutLinks(data);
    },
  },

  addToNetworkGroup: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.addToNetworkGroup,
    input: AddToNetworkGroupInputSchema,
    handler: async (ctx, input: AddToNetworkGroupInput) => {
      const action = 'addToNetworkGroup';
      const group = await readGroup(ctx, action, input.groupId, input.domainUUID);
      const { objectId, objectType, literalValue } = input;
      const alreadyMember =
        objectId !== undefined
          ? group.objects.some((member) => sameId(member.id, objectId))
          : group.literals.some((literal) => sameLiteral(literal.value, String(literalValue)));
      if (alreadyMember) {
        return { ...groupResult(group), alreadyMember: true };
      }
      const updated: NetworkGroup =
        objectId !== undefined && objectType !== undefined
          ? { ...group, objects: [...group.objects, { id: objectId, type: objectType }] }
          : {
              ...group,
              literals: [
                ...group.literals,
                {
                  type: literalType(String(literalValue)),
                  value: String(literalValue),
                },
              ],
            };
      const written = await writeGroup(ctx, action, updated, input.domainUUID);
      return { ...groupResult(written), alreadyMember: false };
    },
  },

  removeFromNetworkGroup: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.removeFromNetworkGroup,
    input: RemoveFromNetworkGroupInputSchema,
    handler: async (ctx, input: RemoveFromNetworkGroupInput) => {
      const action = 'removeFromNetworkGroup';
      const group = await readGroup(ctx, action, input.groupId, input.domainUUID);
      const { objectId, literalValue } = input;
      const objects = group.objects.filter(
        (member) => objectId === undefined || !sameId(member.id, objectId)
      );
      const literals = group.literals.filter(
        (literal) => literalValue === undefined || !sameLiteral(literal.value, literalValue)
      );
      if (objects.length === group.objects.length && literals.length === group.literals.length) {
        return { ...groupResult(group), removed: false };
      }
      if (objects.length === 0 && literals.length === 0) {
        throw new Error(
          `${action}: removing ${objectId ?? literalValue} would leave group ${input.groupId} empty; nothing was changed.`
        );
      }
      const written = await writeGroup(
        ctx,
        action,
        { ...group, objects, literals },
        input.domainUUID
      );
      return { ...groupResult(written), removed: true };
    },
  },
};
