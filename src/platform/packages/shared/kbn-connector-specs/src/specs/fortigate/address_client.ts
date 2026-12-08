/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import type { FortigateBody } from './client';
import {
  encodeSegment,
  fgRequest,
  firstResult,
  isDuplicateError,
  isEntryNotFoundError,
  isHttpNotFound,
  requireMemberName,
  requireObjectName,
} from './client';
import { MANAGED_ADDRESS_PREFIX } from './constants';

/** Name of the address object this connector manages for one blocked value. */
export const managedAddressName = (value: string): string => `${MANAGED_ADDRESS_PREFIX}${value}`;

/** FortiOS stores a single host as a space-separated address and mask (live-confirmed). */
export const hostSubnet = (ip: string): string => `${ip} 255.255.255.255`;

const vdomLabel = (vdom?: string): string => vdom ?? 'the default virtual domain';

/** Reads one address object, or undefined when FortiOS answers HTTP 404 (no numeric error). */
export const readAddressObject = async (
  ctx: ActionContext,
  action: string,
  name: string,
  vdom?: string
): Promise<Record<string, unknown> | undefined> => {
  try {
    return firstResult(
      await fgRequest(ctx, {
        action,
        method: 'GET',
        path: `/cmdb/firewall/address/${encodeSegment(name)}`,
        vdom,
      })
    );
  } catch (error) {
    if (isHttpNotFound(error)) return undefined;
    throw error;
  }
};

/**
 * Reads one address group. A missing group is reported by name and virtual domain, never as a
 * bare FortiOS error: the connector never creates the blocklist group or the deny policy.
 */
export const readAddressGroup = async (
  ctx: ActionContext,
  action: string,
  groupName: string,
  vdom?: string
): Promise<{ entry: Record<string, unknown>; body: FortigateBody }> => {
  try {
    const body = await fgRequest(ctx, {
      action,
      method: 'GET',
      path: `/cmdb/firewall/addrgrp/${encodeSegment(groupName)}`,
      vdom,
    });
    const group = firstResult(body);
    if (!group) {
      throw new Error(
        `FortiGate returned no address group named "${groupName}" in ${vdomLabel(vdom)}.`
      );
    }
    return { entry: group, body };
  } catch (error) {
    if (isHttpNotFound(error)) {
      throw new Error(
        `Address group "${groupName}" does not exist in ${vdomLabel(
          vdom
        )}. Create the blocklist group and the deny policy that uses it first: the connector never creates them.`
      );
    }
    throw error;
  }
};

/** The member names of a group, as FortiOS reports them ([{ name, q_origin_key }]). */
export const memberNames = (group: Record<string, unknown> | undefined): string[] => {
  const members = Array.isArray(group?.member) ? (group?.member as unknown[]) : [];
  return members
    .map((member) =>
      member && typeof member === 'object'
        ? (member as { name?: unknown }).name
        : typeof member === 'string'
          ? member
          : undefined
    )
    .filter((name): name is string => typeof name === 'string');
};

/**
 * Adds one member to a group's member collection. One request carries one member and the
 * group's member list is never rewritten, so two changes to the same group cannot overwrite
 * each other (five concurrent adds were proved safe on FortiOS 8.0.2).
 */
export const addGroupMember = async (
  ctx: ActionContext,
  action: string,
  groupName: string,
  member: string,
  vdom?: string
): Promise<'added' | 'already_present'> => {
  const safeMember = requireMemberName(member);
  const safeGroup = requireObjectName(groupName, 'Address group name');
  try {
    await fgRequest(ctx, {
      action,
      method: 'POST',
      path: `/cmdb/firewall/addrgrp/${encodeSegment(safeGroup)}/member`,
      body: { name: safeMember },
      vdom,
    });
    return 'added';
  } catch (error) {
    if (isDuplicateError(error)) return 'already_present';
    if (isEntryNotFoundError(error)) {
      throw new Error(
        `"${safeMember}" is not an existing firewall address object in ${vdomLabel(
          vdom
        )}, so it cannot be added to group "${groupName}". Create the address object first.`
      );
    }
    if (isHttpNotFound(error)) {
      throw new Error(
        `Address group "${groupName}" does not exist in ${vdomLabel(
          vdom
        )}. Create the blocklist group and the deny policy that uses it first: the connector never creates them.`
      );
    }
    throw error;
  }
};

/**
 * Removes one member from a group's member collection. The member name is checked before any
 * address is built: a request without a member name answers HTTP 200 `status: success` and
 * deletes EVERY member of the group, so it must be unconstructable. HTTP 404 means the member
 * was not in the group, which this connector reports as nothing to remove.
 */
export const removeGroupMember = async (
  ctx: ActionContext,
  action: string,
  groupName: string,
  member: string,
  vdom?: string
): Promise<'removed' | 'not_a_member'> => {
  const safeMember = requireMemberName(member);
  const safeGroup = requireObjectName(groupName, 'Address group name');
  try {
    await fgRequest(ctx, {
      action,
      method: 'DELETE',
      path: `/cmdb/firewall/addrgrp/${encodeSegment(safeGroup)}/member/${encodeSegment(
        safeMember
      )}`,
      vdom,
    });
    return 'removed';
  } catch (error) {
    if (isHttpNotFound(error)) return 'not_a_member';
    throw error;
  }
};
